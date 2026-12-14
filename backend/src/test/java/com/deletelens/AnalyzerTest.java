package com.deletelens;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.testcontainers.containers.PostgreSQLContainer;

class AnalyzerTest {

  static PostgreSQLContainer<?> postgres;
  Connection c;
  String schema;

  @BeforeAll
  static void init() {
    if (System.getenv("DL_TEST_LOCAL") == null) {
      postgres = new PostgreSQLContainer<>("postgres:18");
      postgres.start();
    }
  }

  @AfterAll
  static void finish() {
    if (postgres != null) postgres.stop();
  }

  @BeforeEach
  void start() throws Exception {
    c =
      postgres != null
        ? postgres.createConnection("")
        : DriverManager.getConnection(
            "jdbc:postgresql://127.0.0.1:55481/playground",
            "postgres",
            System.getenv("DL_PASSWORD")
          );
    c.setAutoCommit(false);
    schema = "test" + UUID.randomUUID().toString().replace("-", "");
    sql("create schema " + schema + "; set local search_path=" + schema);
  }

  @AfterEach
  void stop() throws Exception {
    if (c != null) {
      c.rollback();
      c.close();
    }
  }

  void sql(String s) throws Exception {
    try (var st = c.createStatement()) {
      st.execute(s);
    }
  }

  Analyzer.Report analyze(
    String table,
    String id,
    String override
  ) throws Exception {
    Catalog cat = new Catalog(c, schema);
    var t = cat.tables
      .values()
      .stream()
      .filter(x -> x.name().equals(table))
      .findFirst()
      .orElseThrow();
    var actions = new HashMap<String, String>();
    if (override != null) cat.relationships
      .stream()
      .filter(f -> f.name().equals("orders_customer_id_fkey"))
      .forEach(f -> actions.put(f.id(), override));
    return new Analyzer(
      cat,
      System.nanoTime() + TimeUnit.SECONDS.toNanos(60)
    ).run(
      new Analyzer.Request(
        t.id(),
        List.of(Map.of("id", id)),
        actions,
        cat.fingerprint()
      )
    );
  }

  @Test
  void commerce() throws Exception {
    ScriptUtils.executeSqlScript(
      c,
      new ClassPathResource("templates/ecommerce.sql")
    );
    var cat = new Catalog(c, schema);
    assertEquals(5, cat.relationships.size());
    for (String id : List.of("101", "102", "103", "999")) {
      var before = snapshot(cat);
      var report = analyze("customers", id, null);
      assertEquals(
        "COMPLETE_WITHIN_SUPPORTED_MODEL",
        report.status(),
        report.toString()
      );
      assertEquals(before, snapshot(cat));
      var point = c.setSavepoint();
      sql("delete from customers where id=" + id);
      for (var effect : report.effects()) {
        String key = effect.table() + effect.key().get("id");
        if (effect.action().equals("UPDATE")) before
          .get(key)
          .putAll(effect.changes());
        else assertNotNull(before.remove(key));
      }
      assertEquals(before, snapshot(cat));
      c.rollback(point);
    }
    assertEquals("BLOCKED", analyze("customers", "101", "RESTRICT").status());
    assertEquals("BLOCKED", analyze("customers", "101", "SET NULL").status());
  }

  Map<String, Map<String, String>> snapshot(Catalog cat) throws Exception {
    var all = new TreeMap<String, Map<String, String>>();
    for (var t : cat.tables.values())
      for (var row : cat.rows(t, 0, 100, ""))
        all.put(t.name() + row.get("id"), row);
    return all;
  }

  @Test
  void compositeAlternateAndDuplicate() throws Exception {
    sql(
      "create table p(id int primary key,a int,b int, unique(b,a)); create table ch(id int primary key,x int,y int,z int references p on delete cascade,foreign key(x,y) references p(b,a) on delete cascade); insert into p values(1,3,4),(2,3,5);insert into ch values(10,4,3,1),(11,5,3,2)"
    );
    var r = analyze("p", "1", null);
    assertEquals(2, r.effects().size());
    assertEquals(2, r.edges().size());
    assertEquals("10", r.effects().getLast().key().get("id"));
  }

  @Test
  void cycle() throws Exception {
    sql(
      "create table tree(id int primary key,parent int references tree on delete cascade);insert into tree select i,case when i=1 then 11 else i-1 end from generate_series(1,11)i"
    );
    var r = analyze("tree", "1", null);
    assertEquals(11, r.effects().size());
    assertEquals(11, r.edges().size());
  }

  @Test
  void blocker() throws Exception {
    sql(
      "create table p(id int primary key);create table ch(id int primary key,x int references p on delete restrict);insert into p values(1);insert into ch values(1,1)"
    );
    assertEquals("BLOCKED", analyze("p", "1", null).status());
    assertThrows(SQLException.class, () -> sql("delete from p"));
  }

  @Test
  void defaultsAndRls() throws Exception {
    sql(
      "create table p(id int primary key);create table ch(id int primary key,x int default 2 references p on delete set default);insert into p values(1),(2);insert into ch values(1,1)"
    );
    assertEquals(
      "2",
      analyze("p", "1", null).effects().getLast().changes().get("x")
    );
    sql("alter table ch alter column x set default 3");
    assertEquals("BLOCKED", analyze("p", "1", null).status());
    sql("alter table ch enable row level security");
    assertEquals("PARTIAL", analyze("p", "1", null).status());
  }

  @Test
  void connectedReader() throws Exception {
    String role = "reader" + schema,
      secret = UUID.randomUUID().toString();
    sql(
      "create role " +
        role +
        " login password '" +
        secret +
        "'; grant usage on schema " +
        schema +
        " to " +
        role
    );
    if (postgres == null) sql(
      "grant connect on database playground to " + role
    );
    ScriptUtils.executeSqlScript(
      c,
      new ClassPathResource("templates/ecommerce.sql")
    );
    sql("grant select on all tables in schema " + schema + " to " + role);
    c.commit();
    try {
      var w = new Database.Workspace(
        UUID.randomUUID(),
        "test",
        "CONNECTED",
        "127.0.0.1",
        postgres == null ? 55481 : postgres.getMappedPort(5432),
        postgres == null ? "playground" : postgres.getDatabaseName(),
        role
      );
      var database = new Database(null);
      try (var reader = database.reader(w, secret)) {
        Catalog cat = new Catalog(reader, null);
        var t = cat.tables
          .values()
          .stream()
          .filter(
            x -> x.schema().equals(schema) && x.name().equals("customers")
          )
          .findFirst()
          .orElseThrow();
        var req = new Analyzer.Request(
          t.id(),
          List.of(Map.of("id", "101"), Map.of("id", "102")),
          Map.of(),
          cat.fingerprint()
        );
        var r = new Analyzer(
          cat,
          System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        ).run(req);
        assertEquals("COMPLETE_WITHIN_SUPPORTED_MODEL", r.status());
        assertEquals(14, r.summary().get("totalDeletes"));
        assertEquals(3, r.summary().get("updatedRows"));
        assertTrue(reader.isReadOnly());
        assertEquals(
          0,
          Catalog.query(
            reader,
            "select * from information_schema.referential_constraints where constraint_schema=?",
            List.of(schema)
          ).size()
        );
      }
      sql("grant insert on " + schema + ".customers to " + role);
      c.commit();
      assertThrows(IllegalArgumentException.class, () ->
        database.reader(w, secret)
      );
    } finally {
      c.rollback();
      if (postgres == null) sql(
        "revoke connect on database playground from " + role
      );
      sql("drop schema " + schema + " cascade;drop role " + role);
      c.commit();
    }
  }

  @Test
  void coverageAndLimits() throws Exception {
    sql(
      "create table p(id int primary key);create table ch(id int primary key,x int references p deferrable initially deferred);insert into p values(1);insert into ch values(1,1)"
    );
    assertEquals("UNCERTAIN", analyze("p", "1", null).status());
    Catalog cat = new Catalog(c, schema);
    var t = cat.tables
      .values()
      .stream()
      .filter(x -> x.name().equals("p"))
      .findFirst()
      .orElseThrow();
    var req = new Analyzer.Request(
      t.id(),
      List.of(Map.of("id", "1")),
      Map.of(),
      cat.fingerprint()
    );
    assertEquals("PARTIAL", new Analyzer(cat, 0).run(req).status());
    sql(
      "create function " +
        schema +
        ".nothing() returns trigger language plpgsql as 'begin return old; end';create trigger custom before delete on p for each row execute function " +
        schema +
        ".nothing()"
    );
    assertTrue(
      analyze("p", "1", null)
        .warnings()
        .stream()
        .anyMatch(msg -> msg.contains("triggers"))
    );
  }

  @Test
  void compositeRootPartialNull() throws Exception {
    sql(
      "create table p(tenant int,id int,primary key(tenant,id));create table ch(id int primary key,tenant int not null,x int,foreign key(tenant,x) references p on delete set null(x));insert into p values(1,1),(2,1);insert into ch values(10,1,1),(20,2,1)"
    );
    var cat = new Catalog(c, schema);
    var t = cat.tables
      .values()
      .stream()
      .filter(x -> x.name().equals("p"))
      .findFirst()
      .orElseThrow();
    var req = new Analyzer.Request(
      t.id(),
      List.of(Map.of("id", "1", "tenant", "2")),
      Map.of(),
      cat.fingerprint()
    );
    var r = new Analyzer(
      cat,
      System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    ).run(req);
    assertEquals("COMPLETE_WITHIN_SUPPORTED_MODEL", r.status());
    assertEquals("20", r.effects().getLast().key().get("id"));
    assertEquals(Set.of("x"), r.effects().getLast().changes().keySet());
    assertNull(r.effects().getLast().changes().get("x"));
  }

  @Test
  void fanout() throws Exception {
    sql(
      "create table p(id int primary key);create table ch(id int primary key,x int references p on delete cascade);insert into p values(1)"
    );
    for (int size : List.of(1000, 10000, 50000)) {
      sql(
        "truncate ch;insert into ch select i,1 from generate_series(1," +
          (size - 1) +
          ")i"
      );
      long start = System.nanoTime();
      var r = analyze("p", "1", null);
      System.out.println(
        size + " records in " + (System.nanoTime() - start) / 1000000 + " ms"
      );
      assertEquals(size, r.effects().size());
    }
  }
}
