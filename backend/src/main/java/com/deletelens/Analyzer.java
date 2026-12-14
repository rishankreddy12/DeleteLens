package com.deletelens;

import static com.deletelens.Catalog.*;

import java.sql.*;
import java.util.*;
import java.util.stream.*;

class Analyzer {

  record Request(
    String tableId,
    List<Map<String, String>> keys,
    Map<String, String> overrides,
    String fingerprint
  ) {}

  record Row(Table table, Map<String, String> values) {
    Map<String, String> key() {
      Map<String, String> m = new LinkedHashMap<>();
      table.pk().forEach(k -> m.put(k, values.get(k)));
      return m;
    }

    String id() {
      return (
        table.id() +
        ":" +
        table
          .pk()
          .stream()
          .map(values::get)
          .map(v -> v.length() + "#" + v)
          .collect(Collectors.joining())
      );
    }
  }

  record Link(String source, String target, String constraint, String action) {}

  record Change(Row child, FK fk, String rule) {}

  record Effect(
    String id,
    String table,
    Map<String, String> key,
    String action,
    Map<String, String> changes
  ) {}

  record Report(
    String status,
    boolean databaseModified,
    Map<String, Integer> summary,
    List<Effect> effects,
    Set<Link> edges,
    Set<String> warnings,
    Set<String> blockers,
    boolean analysisTruncated,
    boolean graphTruncated
  ) {}

  final Catalog cat;
  final Map<String, Row> affected = new LinkedHashMap<>();
  final Set<String> deletes = new HashSet<>(),
    roots = new HashSet<>(),
    warnings = new LinkedHashSet<>(),
    blockers = new LinkedHashSet<>();
  final Set<Link> edges = new LinkedHashSet<>();
  final List<Change> checks = new ArrayList<>();
  final Map<String, Map<String, String>> updates = new HashMap<>();
  final long deadline;
  int queries;
  final Map<String, Boolean> defaultChecks = new HashMap<>();
  boolean partial, uncertain;

  Analyzer(Catalog cat, long deadline) {
    this.cat = cat;
    this.deadline = deadline;
  }

  void warn(String msg) {
    uncertain = true;
    warnings.add(msg);
  }

  void gap(String msg) {
    partial = true;
    warnings.add(msg);
  }

  static class Limit extends RuntimeException {}

  void guard() {
    if (
      System.nanoTime() > deadline ||
      Thread.currentThread().isInterrupted() ||
      affected.size() >= 50000 ||
      edges.size() >= 150000
    ) throw new Limit();
  }

  boolean inspect(Table t) {
    if (t == null || !t.supported() || t.pk().isEmpty()) {
      gap(
        "Cannot inspect " +
          (t == null ? "a related table" : t.name()) +
          " • check permissions, RLS, type and primary key"
      );
      return false;
    }
    if (t.custom()) warn(t.name() + " has triggers or rewrite rules");
    return true;
  }

  // A VALUES relation preserves the source row for every matching tuple, even on alternate keys.
  List<Map<String, String>> match(
    Table t,
    List<String> cols,
    List<List<String>> tuples
  ) throws SQLException {
    guard();
    queries++;
    var args = new ArrayList<String>();
    var groups = new ArrayList<String>();
    String casts = cols.stream().map(t::cast).collect(Collectors.joining(","));
    for (var tuple : tuples) {
      groups.add("(" + groups.size() + "," + casts + ")");
      args.addAll(tuple);
    }
    String alias = "_dl_index";
    while (t.columns().stream().map(Column::name).toList().contains(alias))
      alias += "_";
    StringBuilder fields = new StringBuilder("i"),
      on = new StringBuilder("true");
    for (int i = 0; i < cols.size(); i++) {
      fields.append(",v").append(i);
      on.append(" and t.")
        .append(q(cols.get(i)))
        .append("=b.v")
        .append(i);
    }
    // Restrict prediction reads to identities and declared relationship columns.
    Set<String> needed = new LinkedHashSet<>(t.pk());
    for (FK fk : cat.relationships) {
      if (fk.parent().equals(t.id())) needed.addAll(fk.to());
      if (fk.child().equals(t.id())) needed.addAll(fk.from());
    }
    String projection = needed
      .stream()
      .map(n -> "t." + q(n))
      .collect(Collectors.joining(","));
    return query(
      cat.db,
      "select b.i as " +
        alias +
        ", " +
        projection +
        " from only " +
        t.sql() +
        " t join (values " +
        String.join(",", groups) +
        ") b(" +
        fields +
        ") on " +
        on +
        " limit 50001",
      args
    );
  }

  void traverse(Request req) throws SQLException {
    Table t = cat.table(req.tableId());
    if (!inspect(t)) return;
    var tuples = new ArrayList<List<String>>();
    for (var key : req.keys()) {
      require(
        key.size() == t.pk().size() &&
          key.keySet().containsAll(t.pk()) &&
          key.values().stream().noneMatch(Objects::isNull)
      );
      tuples.add(t.pk().stream().map(key::get).toList());
    }
    Map<Table, List<Row>> level = new LinkedHashMap<>();
    for (var v : match(t, t.pk(), tuples)) {
      v.remove(v.keySet().iterator().next());
      Row r = new Row(t, v);
      if (roots.add(r.id())) {
        deletes.add(r.id());
        affected.put(r.id(), r);
        level.computeIfAbsent(t, k -> new ArrayList<>()).add(r);
      }
    }
    for (int depth = 0; !level.isEmpty(); depth++) {
      if (depth >= 100) throw new Limit();
      Map<Table, List<Row>> next = new LinkedHashMap<>();
      for (FK fk : cat.relationships) {
        Table parent = cat.tables.get(fk.parent());
        var source = level.get(parent);
        if (source == null) continue;
        Table child = cat.tables.get(fk.child());
        if (!inspect(child)) continue;
        if (!fk.indexed()) warnings.add("No supporting index • " + fk.name());
        if (fk.complex()) warn("Unsupported constraint options • " + fk.name());
        String action = req.overrides().getOrDefault(fk.id(), fk.action());
        for (int i = 0; i < fk.from().size(); i++) if (
          !child
            .col(fk.from().get(i))
            .type()
            .equals(parent.col(fk.to().get(i)).type())
        ) warn("Mixed key types • " + fk.name());
        for (int i = 0; i < source.size(); i += 500) {
          var batch = source.subList(i, Math.min(source.size(), i + 500));
          var values = batch
            .stream()
            .map(row -> fk.to().stream().map(row.values::get).toList())
            .toList();
          for (var v : match(child, fk.from(), values)) {
            guard();
            Row origin = batch.get(
              Integer.parseInt(v.remove(v.keySet().iterator().next()))
            );
            Row row = new Row(child, v);
            affected.putIfAbsent(row.id(), row);
            edges.add(new Link(origin.id(), row.id(), fk.name(), action));
            if (action.equals("CASCADE")) {
              if (deletes.add(row.id())) next
                .computeIfAbsent(child, k -> new ArrayList<>())
                .add(row);
            } else checks.add(new Change(row, fk, action));
          }
        }
      }
      level = next;
    }
  }

  void reconcile() throws SQLException {
    var modified = new HashMap<String, Set<String>>();
    for (Change ch : checks)
      if (ch.rule.startsWith("SET")) modified
        .computeIfAbsent(ch.child.id(), x -> new HashSet<>())
        .addAll(ch.fk.from());
    for (Change change : checks) {
      guard();
      var row = change.child;
      var fk = change.fk;
      var rule = change.rule;
      String id = row.id(),
        reason = fk.name() + " • " + row.table.name() + " " + row.key();
      if (deletes.contains(id)) {
        if (!rule.equals("NO ACTION")) warn(
          "Interacting delete and " + rule + " • " + reason
        );
        continue;
      }
      if (rule.equals("NO ACTION") || rule.equals("RESTRICT")) {
        boolean overlap = !Collections.disjoint(
          fk.from(),
          modified.getOrDefault(id, Set.of())
        );
        if (overlap || fk.complex() || fk.deferred()) warn(
          "Check timing • " + reason
        );
        else blockers.add(reason);
        continue;
      }
      if (row.table.checks()) warn("Additional update constraints • " + reason);
      var edits = updates.computeIfAbsent(id, k -> new LinkedHashMap<>());
      var cols =
        fk.setCols().isEmpty() || !rule.equals(fk.action())
          ? fk.from()
          : fk.setCols();
      for (String n : cols) {
        Column col = row.table.col(n);
        if (
          row.table.pk().contains(n) ||
          cat.relationships
            .stream()
            .anyMatch(
              x ->
                (x.parent().equals(row.table.id()) && x.to().contains(n)) ||
                (x.child().equals(row.table.id()) &&
                  !x.equals(fk) &&
                  x.from().contains(n))
            )
        ) warn("Update may affect another key • " + reason);
        String value = null;
        if (rule.equals("SET DEFAULT") && col.initial() != null) {
          String expr = col.initial();
          if (expr.matches("-?[0-9]+(\\.[0-9]+)?|true|false")) value = expr;
          else if (
            expr.matches("'[^']*'(::(text|character varying|uuid))?")
          ) value = expr.substring(1, expr.lastIndexOf("'"));
          else {
            warn("Unevaluated default • " + reason);
            continue;
          }
        }
        if (value == null && col.required()) blockers.add(
          "NOT NULL • " + reason + "." + n
        );
        if (edits.containsKey(n) && !Objects.equals(value, edits.get(n))) warn(
          "Conflicting changes • " + reason
        );
        edits.put(n, value);
      }
      if (rule.equals("SET DEFAULT")) {
        var vals = fk
          .from()
          .stream()
          .map(n -> edits.getOrDefault(n, row.values.get(n)))
          .toList();
        if (!vals.contains(null)) {
          Table p = cat.table(fk.parent());
          String cache =
            fk.id() +
            ":" +
            vals
              .stream()
              .map(v -> v.length() + "#" + v)
              .collect(Collectors.joining());
          if (!defaultChecks.containsKey(cache)) {
            var found = match(p, fk.to(), List.of(vals));
            defaultChecks.put(
              cache,
              !found.isEmpty() &&
                !deletes.contains(new Row(p, found.getFirst()).id())
            );
          }
          if (!defaultChecks.get(cache)) blockers.add(
            "Invalid default • " + reason
          );
        }
      }
    }
  }

  Report run(Request req) throws SQLException {
    try {
      traverse(req);
      reconcile();
    } catch (Limit e) {
      gap("Traversal, time or size limit reached");
    } catch (SQLException e) {
      gap("Read interrupted or unavailable • SQLSTATE " + e.getSQLState());
    }
    String status = partial
      ? "PARTIAL"
      : uncertain
        ? "UNCERTAIN"
        : !blockers.isEmpty()
          ? "BLOCKED"
          : "COMPLETE_WITHIN_SUPPORTED_MODEL";
    List<Effect> out = new ArrayList<>();
    Set<String> tables = new HashSet<>();
    int changed = 0;
    for (var row : affected.values()) {
      String id = row.id();
      var edits = updates.getOrDefault(id, Map.of());
      boolean update = edits
        .entrySet()
        .stream()
        .anyMatch(
          e -> !Objects.equals(e.getValue(), row.values.get(e.getKey()))
        );
      String action = roots.contains(id)
        ? "ROOT"
        : deletes.contains(id)
          ? "DELETE"
          : update
            ? "UPDATE"
            : "CHECK";
      if (update) changed++;
      if (!action.equals("CHECK")) tables.add(row.table.id());
      out.add(new Effect(id, row.table.name(), row.key(), action, edits));
    }
    var summary = Map.of(
      "directDeletes",
      roots.size(),
      "cascadeDeletes",
      deletes.size() - roots.size(),
      "totalDeletes",
      deletes.size(),
      "updatedRows",
      changed,
      "affectedTables",
      tables.size(),
      "blockingConstraints",
      blockers
        .stream()
        .map(b -> b.substring(0, b.lastIndexOf(" • ")))
        .collect(Collectors.toSet())
        .size(),
      "queries",
      queries
    );
    return new Report(
      status,
      false,
      summary,
      out,
      edges,
      warnings,
      blockers,
      partial,
      out.size() > 300
    );
  }
}
