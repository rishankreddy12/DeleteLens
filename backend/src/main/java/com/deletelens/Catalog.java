package com.deletelens;

import java.sql.*;
import java.util.*;
import java.util.stream.*;

class Catalog {

  record Column(
    String name,
    String type,
    boolean required,
    String initial,
    boolean generated
  ) {}

  record FK(
    String id,
    String name,
    String parent,
    String child,
    List<String> from,
    List<String> to,
    String action,
    List<String> setCols,
    boolean deferred,
    boolean complex,
    boolean indexed
  ) {}

  static final List<String> ACTIONS = List.of(
    "CASCADE",
    "SET NULL",
    "SET DEFAULT",
    "NO ACTION",
    "RESTRICT"
  );
  static final Map<String, String> RULES = Map.of(
    "a",
    "NO ACTION",
    "r",
    "RESTRICT",
    "c",
    "CASCADE",
    "n",
    "SET NULL",
    "d",
    "SET DEFAULT"
  );
  static final Set<String> TYPES = Set.of(
    "int2",
    "int4",
    "int8",
    "varchar",
    "text",
    "uuid",
    "bool",
    "numeric",
    "date",
    "timestamp",
    "timestamptz",
    "float4",
    "float8",
    "bpchar"
  );

  record Table(
    String id,
    String schema,
    String name,
    List<Column> columns,
    List<String> pk,
    boolean readable,
    boolean custom,
    boolean checks
  ) {
    String sql() {
      return q(schema) + "." + q(name);
    }

    Column col(String n) {
      return columns
        .stream()
        .filter(c -> c.name.equals(n))
        .findFirst()
        .orElseThrow(IllegalArgumentException::new);
    }

    boolean supported() {
      return (
        readable &&
        columns.stream().allMatch(c -> TYPES.contains(c.type) && !c.generated)
      );
    }

    String cast(String n) {
      return "?::pg_catalog." + q(col(n).type);
    }
  }

  public final Map<String, Table> tables = new LinkedHashMap<>();
  public final List<FK> relationships = new ArrayList<>();
  final Connection db;

  static String q(String n) {
    return "\"" + n.replace("\"", "\"\"") + "\"";
  }

  static String names(List<String> ns) {
    return ns.stream().map(Catalog::q).collect(Collectors.joining(","));
  }

  static String marks(int count) {
    return String.join(",", Collections.nCopies(count, "?"));
  }

  static void require(boolean ok) {
    if (!ok) throw new IllegalArgumentException();
  }

  static List<String> array(ResultSet r, int i) throws SQLException {
    return r.getArray(i) == null
      ? List.of()
      : Arrays.asList((String[]) r.getArray(i).getArray());
  }

  static List<Map<String, String>> query(
    Connection db,
    String sql,
    List<?> args
  ) throws SQLException {
    if (Thread.currentThread().isInterrupted()) throw new SQLTimeoutException();
    try (var ps = db.prepareStatement(sql)) {
      ps.setQueryTimeout(10);
      ps.setFetchSize(128);
      int i = 0;
      for (Object v : args) ps.setString(++i, v == null ? null : v.toString());
      try (var rs = ps.executeQuery()) {
        List<Map<String, String>> out = new ArrayList<>();
        var md = rs.getMetaData();
        long remaining = 16L * 1024 * 1024;
        while (rs.next()) {
          if (
            Thread.currentThread().isInterrupted()
          ) throw new SQLTimeoutException();
          var row = new LinkedHashMap<String, String>();
          for (int j = 1; j <= md.getColumnCount(); j++) row.put(
            md.getColumnLabel(j),
            rs.getString(j)
          );
          for (String v : row.values()) if (v != null) remaining -= v.length();
          if (remaining < 0) throw new SQLDataException(
            "Result size limit exceeded",
            "54000"
          );
          out.add(row);
        }
        return out;
      }
    }
  }

  Catalog(Connection db, String schema) throws SQLException {
    this.db = db;
    String scope =
      schema == null
        ? "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'"
        : "n.nspname='" + schema + "'";
    try (
      var s = db.createStatement();
      var r = s.executeQuery(
        """
        select c.oid,n.nspname,c.relname,
        array(select attname::text from pg_constraint k,unnest(k.conkey) with ordinality u(num,pos)
            join pg_attribute a on a.attnum=u.num where k.conrelid=c.oid and k.contype='p' and a.attrelid=c.oid order by pos),
        has_table_privilege(c.oid,'SELECT') and has_schema_privilege(n.oid,'USAGE')
          and not c.relrowsecurity and c.relkind='r' and not c.relispartition and not c.relhassubclass and not exists(select from pg_inherits where inhrelid=c.oid),
        exists(select from pg_trigger where tgrelid=c.oid and not tgisinternal and tgenabled<>'D') or c.relhasrules,
        exists(select from pg_constraint where conrelid=c.oid and contype in ('c','x','u')) or exists(select from pg_index where indrelid=c.oid and (indexprs is not null or indpred is not null or (indisunique and not indisprimary))),
        a.attname,case when t.typnamespace=11 then t.typname else 'unsupported' end,a.attnotnull,
        pg_get_expr(d.adbin,d.adrelid),a.attgenerated<>''
        from pg_class c join pg_namespace n on c.relnamespace=n.oid
        join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
        join pg_type t on t.oid=a.atttypid
        left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relkind in ('r','p','f') and
        """ +
          scope +
          " order by n.nspname,c.relname,a.attnum"
      )
    ) {
      while (r.next()) {
        String id = r.getString(1);
        if (!tables.containsKey(id)) tables.put(
          id,
          new Table(
            id,
            r.getString(2),
            r.getString(3),
            new ArrayList<>(),
            array(r, 4),
            r.getBoolean(5),
            r.getBoolean(6),
            r.getBoolean(7)
          )
        );
        tables
          .get(id)
          .columns.add(
            new Column(
              r.getString(8),
              r.getString(9),
              r.getBoolean(10),
              r.getString(11),
              r.getBoolean(12)
            )
          );
      }
    }
    try (
      var s = db.createStatement();
      var r = s.executeQuery(
        """
        select k.oid,k.conname,k.confrelid,k.conrelid,
        array(select attname::text from unnest(k.conkey) with ordinality u(num,pos) join pg_attribute a on a.attnum=num and a.attrelid=k.conrelid order by pos),
        array(select attname::text from unnest(k.confkey) with ordinality u(num,pos) join pg_attribute a on a.attnum=num and a.attrelid=k.confrelid order by pos),
        confdeltype,
        array(select attname::text from unnest(k.confdelsetcols) num join pg_attribute a on a.attnum=num and a.attrelid=k.conrelid),
        condeferrable,confmatchtype<>'s' or not convalidated or not conenforced or conperiod or
        exists(select from pg_trigger where tgconstraint=k.oid and tgenabled not in ('O','A')),
        exists(select from pg_index where indrelid=k.conrelid and indisvalid and indpred is null
            and indkey[0:cardinality(k.conkey)-1] @> k.conkey)
        from pg_constraint k where contype='f' order by k.oid
        """
      )
    ) {
      while (r.next())
        if (
          tables.containsKey(r.getString(3)) ||
          tables.containsKey(r.getString(4))
        ) relationships.add(
          new FK(
            r.getString(1),
            r.getString(2),
            r.getString(3),
            r.getString(4),
            array(r, 5),
            array(r, 6),
            RULES.get(r.getString(7)),
            array(r, 8),
            r.getBoolean(9),
            r.getBoolean(10),
            r.getBoolean(11)
          )
        );
    }
  }

  Table table(String id) {
    var t = tables.get(id);
    require(t != null);
    return t;
  }

  String fingerprint() {
    return UUID.nameUUIDFromBytes(
      (tables.toString() + relationships).getBytes(
        java.nio.charset.StandardCharsets.UTF_8
      )
    ).toString();
  }

  public String getFingerprint() {
    return fingerprint();
  }

  List<Map<String, String>> rows(
    Table t,
    int offset,
    int limit,
    String filter
  ) throws SQLException {
    require(t.supported() && offset >= 0 && limit > 0 && limit <= 100);
    String where = filter.isBlank()
      ? ""
      : " where " +
        t.columns
          .stream()
          .map(c -> q(c.name) + "::text ilike ?")
          .collect(Collectors.joining(" or "));
    return query(
      db,
      "select * from only " +
        t.sql() +
        where +
        (t.pk.isEmpty() ? "" : " order by " + names(t.pk)) +
        " limit " +
        limit +
        " offset " +
        offset,
      filter.isBlank()
        ? List.of()
        : Collections.nCopies(t.columns.size(), "%" + filter + "%")
    );
  }
}
