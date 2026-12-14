# Research notes

## Existing tools

[pg-dry-run](https://github.com/polycore/pg-dry-run) already previews PostgreSQL writes and reachable cascades. Its README describes skipping composite foreign keys with a warning and a configurable traversal limit. [Schemity](https://schemity.com/doc/impact-analysis/) focuses on migrations, including data loss and lock costs. [DBeaver](https://dbeaver.io/) and [pgAdmin](https://www.pgadmin.org/) provide broader administration environments.

DeleteLens combines a selected-record graph, ordered composite keys, a visual sandbox and virtual rule comparisons. This is a product positioning hypothesis. No exclusivity claim or competitive performance ranking is implied.

## Research translated into implementation

- PostgreSQL hides foreign keys from SELECT-only accounts in [information_schema.referential_constraints](https://www.postgresql.org/docs/18/infoschema-referential-constraints.html). The reader test reproduces the omission. Resolve the incoming relationships from [pg_constraint](https://www.postgresql.org/docs/18/catalog-pg-constraint.html) and map attribute numbers by ordinal position.
- The [constraint documentation](https://www.postgresql.org/docs/18/ddl-constraints.html) describes immediate restrictions, deferred checks, alternate targets and column-specific SET NULL. Preserve these distinctions and flag unsupported timing. PostgreSQL does not create the child-side lookup index automatically.
- [Row security](https://www.postgresql.org/docs/18/ddl-rowsecurity.html) can conceal rows even though internal integrity enforcement sees them. Skip affected tables and mark coverage partial.
- [Transaction modes](https://www.postgresql.org/docs/18/sql-set-transaction.html) and [repeatable read](https://www.postgresql.org/docs/18/transaction-iso.html) support a stable read snapshot. Recheck before relying on any historical result.
- [React Flow performance guidance](https://reactflow.dev/learn/advanced-use/performance) motivates grouped nodes, limited visible graphs and on-demand expansion.
- [Testcontainers PostgreSQL](https://java.testcontainers.org/modules/databases/postgres/) provides a fresh engine for verification. A separate local Windows test path works when Docker is unavailable.

