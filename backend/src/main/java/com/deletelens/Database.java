package com.deletelens;

import static com.deletelens.Catalog.*;

import java.sql.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
class Database {

  record Workspace(
    UUID id,
    String name,
    String mode,
    String host,
    Integer port,
    String db,
    String username
  ) {
    boolean sandbox() {
      return "SANDBOX".equals(mode);
    }

    String schema() {
      return sandbox() ? "w" + id.toString().replace("-", "") : null;
    }
  }

  record Setup(
    String name,
    String mode,
    String host,
    Integer port,
    String db,
    String username,
    String password
  ) {}

  final JdbcTemplate app;

  @SuppressWarnings("unchecked")
  Map<UUID, String> secrets() {
    var request = (
      (org.springframework.web.context.request.ServletRequestAttributes) org.springframework.web.context.request.RequestContextHolder.currentRequestAttributes()
    ).getRequest();
    var session = request.getSession();
    synchronized (session) {
      if (session.getAttribute("targets") == null) session.setAttribute(
        "targets",
        new ConcurrentHashMap<UUID, String>()
      );
      return (Map<UUID, String>) session.getAttribute("targets");
    }
  }

  Database(JdbcTemplate app) {
    this.app = app;
  }

  Workspace get(UUID id) {
    return app.queryForObject(
      "select * from workspaces where id=?",
      (r, i) ->
        new Workspace(
          id,
          r.getString("name"),
          r.getString("mode"),
          r.getString("host"),
          r.getInt("port"),
          r.getString("db"),
          r.getString("username")
        ),
      id
    );
  }

  Connection sandboxConnection() throws SQLException {
    return DriverManager.getConnection(
      "jdbc:postgresql://127.0.0.1:" +
        System.getenv("DL_PG_PORT") +
        "/playground?connectTimeout=5&socketTimeout=15",
      "lens_sandbox",
      System.getenv("DL_SANDBOX_PASSWORD")
    );
  }

  Connection reader(Workspace w, String secret) throws SQLException {
    require(
      w.host() != null &&
        w.host().matches("[a-zA-Z0-9.-]{1,253}") &&
        w.port() != null &&
        w.port() > 0 &&
        w.port() < 65536 &&
        w.db().matches("[a-zA-Z0-9_-]+")
    );
    require(
      !w.port().toString().equals(System.getenv("DL_PG_PORT")) ||
        "1".equals(System.getenv("DL_TEST_LOCAL"))
    );
    boolean local = List.of("localhost", "127.0.0.1").contains(w.host());
    require(
      local ||
        Arrays.asList(
          System.getenv().getOrDefault("DL_ALLOWED_HOSTS", "").split(",")
        ).contains(w.host())
    );
    require(
      secret != null &&
        !secret.isBlank() &&
        w.username() != null &&
        !w.username().isBlank()
    );
    var c = DriverManager.getConnection(
      "jdbc:postgresql://" +
        w.host() +
        ":" +
        w.port() +
        "/" +
        w.db() +
        "?connectTimeout=5&socketTimeout=15&sslmode=" +
        (local ? "prefer" : "verify-full"),
      w.username(),
      secret
    );
    try {
      c.setReadOnly(true);
      c.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
      c.setAutoCommit(false);
      try (var s = c.createStatement()) {
        s.execute("set local search_path=pg_catalog");
        s.execute("set local statement_timeout='10s'");
        var r = s.executeQuery(
          """
          select current_setting('transaction_read_only')='on'
          and current_setting('server_version_num')::int between 180000 and 189999
          and not exists(select from pg_roles p where pg_has_role(p.oid,'SET') and
              (rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication
              or has_database_privilege(p.oid,current_database(),'CREATE')
              or exists(select from pg_namespace n where n.nspname !~ '^pg_' and has_schema_privilege(p.oid,n.oid,'CREATE'))
              or exists(select from pg_class c join pg_namespace n on c.relnamespace=n.oid
              where n.nspname !~ '^pg_' and c.relkind in ('r','p','v','f') and
              (has_table_privilege(p.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
               or has_any_column_privilege(p.oid,c.oid,'INSERT,UPDATE')))))
          """
        );
        r.next();
        require(r.getBoolean(1));
      }
      return c;
    } catch (Exception e) {
      c.close();
      throw e;
    }
  }

  Workspace create(Setup req, boolean test) throws SQLException {
    var w = new Workspace(
      UUID.randomUUID(),
      req.name(),
      req.mode(),
      req.host(),
      req.port(),
      req.db(),
      req.username()
    );
    require(
      test ||
        (w.name() != null && !w.name().isBlank() && w.name().length() <= 100)
    );
    if (w.sandbox()) {
      require(!test);
      try (
        var c = sandboxConnection();
        var s = c.prepareStatement("select public.provision_workspace(?)")
      ) {
        s.setObject(1, w.id());
        s.execute();
      }
    } else {
      require("CONNECTED".equals(w.mode()));
      try (var c = reader(w, req.password())) {
        new Catalog(c, null);
      }
      if (test) return w;
    }
    app.update(
      "insert into workspaces(id,name,mode,host,port,db,username) values(?,?,?,?,?,?,?)",
      w.id(),
      w.name(),
      w.mode(),
      w.host(),
      w.port(),
      w.db(),
      w.username()
    );
    if (!w.sandbox()) secrets().put(w.id(), req.password());
    return w;
  }

  interface Work<T> {
    T apply(Catalog cat) throws SQLException;
  }

  <T> T use(UUID id, boolean write, Work<T> work) throws SQLException {
    return use(id, write, secrets().get(id), work);
  }

  <T> T use(
    UUID id,
    boolean write,
    String secret,
    Work<T> work
  ) throws SQLException {
    var w = get(id);
    require(!write || w.sandbox());
    try (var c = w.sandbox() ? sandboxConnection() : reader(w, secret)) {
      if (w.sandbox()) {
        c.setReadOnly(!write);
        c.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        c.setAutoCommit(false);
        try (var s = c.createStatement()) {
          s.execute("set local role " + w.schema());
          s.execute("set local search_path=pg_catalog," + w.schema());
          s.execute("set local statement_timeout='10s'");
        }
      }
      var result = work.apply(new Catalog(c, w.schema()));
      c.commit();
      return result;
    }
  }

  record Field(
    String name,
    String type,
    boolean required,
    boolean pk,
    boolean unique,
    String initial
  ) {}

  record Definition(String name, List<Field> columns) {}

  record Relation(
    String child,
    String parent,
    List<String> from,
    List<String> to,
    String action,
    String onUpdate,
    boolean deferred
  ) {}

  static String ident(String n) {
    require(n.matches("[A-Za-z_][A-Za-z0-9_]{0,62}"));
    return q(n);
  }

  static void createTable(
    Catalog cat,
    String schema,
    Definition d
  ) throws SQLException {
    List<String> defs = new ArrayList<>(),
      pk = new ArrayList<>();
    require(!d.columns.isEmpty() && d.columns.size() <= 100);
    for (var f : d.columns) {
      require(
        Set.of(
          "integer",
          "bigint",
          "text",
          "numeric",
          "boolean",
          "date",
          "uuid",
          "timestamp",
          "varchar(100)"
        ).contains(f.type)
      );
      String value = "";
      if (f.initial != null && !f.initial.isEmpty()) {
        require(f.initial.matches("[a-zA-Z0-9_. -]{1,100}"));
        value = " default '" + f.initial + "'";
      }
      defs.add(
        ident(f.name) +
          " " +
          f.type +
          value +
          (f.required ? " not null" : "") +
          (f.unique ? " unique" : "")
      );
      if (f.pk) pk.add(f.name);
    }
    require(!pk.isEmpty());
    defs.add("primary key(" + names(pk) + ")");
    try (var s = cat.db.createStatement()) {
      s.execute(
        "create table " +
          schema +
          "." +
          ident(d.name) +
          " (" +
          String.join(",", defs) +
          ")"
      );
    }
  }

  static void relate(Catalog cat, Relation r) throws SQLException {
    var child = cat.table(r.child);
    var parent = cat.table(r.parent);
    require(
      r.from.size() == r.to.size() &&
        !r.from.isEmpty() &&
        ACTIONS.contains(r.action) &&
        ACTIONS.contains(r.onUpdate)
    );
    r.from.forEach(child::col);
    r.to.forEach(parent::col);
    try (var s = cat.db.createStatement()) {
      s.execute(
        "alter table " +
          child.sql() +
          " add foreign key (" +
          names(r.from) +
          ") references " +
          parent.sql() +
          " (" +
          names(r.to) +
          ") on delete " +
          r.action +
          " on update " +
          r.onUpdate +
          (r.deferred ? " deferrable initially deferred" : "")
      );
    }
  }

  static void insert(
    Catalog cat,
    String id,
    Map<String, String> values
  ) throws SQLException {
    var t = cat.table(id);
    require(t.supported() && !values.isEmpty());
    var ns = List.copyOf(values.keySet());
    try (
      var s = cat.db.prepareStatement(
        "insert into " +
          t.sql() +
          " (" +
          names(ns) +
          ") values (" +
          String.join(",", ns.stream().map(t::cast).toList()) +
          ")"
      )
    ) {
      for (int i = 0; i < ns.size(); i++) s.setString(
        i + 1,
        values.get(ns.get(i))
      );
      s.executeUpdate();
    }
  }
}
