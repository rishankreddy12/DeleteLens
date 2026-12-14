# DeleteLens implementation plan

## Release objective

A developer can select one or more PostgreSQL records, understand all modeled dependencies, compare alternate delete rules and reproduce the experiment in a sandbox. Keep the connected target read-only. Release the sandbox and comparisons together with the analyzer.

The original estimate was 12 weeks for a solo part-time developer. The milestones below describe acceptance criteria. Actual test evidence belongs in [Testing](TESTING.md).

| Milestone | Implementation | Exit criterion |
|---|---|---|
| 1. Foundation | Git, Java 21, React, PostgreSQL 18, Flyway and Docker Compose. Preserve the original specification. | Local services start and load the 22-row example. |
| 2. Discovery | Enumerate ordinary relations and typed columns, map ordered key pairs, check visibility and detect unsupported behavior. | Five incoming relationships discovered under a reader login. |
| 3. Traversal | Resolve typed roots in batches, traverse incoming edges, deduplicate by relation and primary key, retain provenance. | Nine deletions in the customer 101 case. |
| 4. Actions | Reconcile NULL and literal defaults, restrictions, immediate checks and overlapping effects. | Two ticket updates and blocked variants tested. |
| 5. Advanced keys | Handle cycles, alternate unique targets, composite keys and partial SET NULL. | Differential fixtures prove row identity and values. |
| 6. Workspace | Implement connection checks, search, table browsing, pagination, multiple selections and background analysis. | A selected record can be analyzed without writing to its source. |
| 7. Visualization | Render schema and record graphs with ELK and React Flow. Provide filter, grouping, row list and path inspection. | Payment 401 shows the route through order 201. |
| 8. Sandbox | Generate workspace roles and schemas. Load commerce, college or employee templates. | Roles isolate writes and sample data persists. |
| 9. Editor | Define columns and keys, add reference pairs and insert records using lookup assistance. | An empty workspace becomes an analyzable schema. |
| 10. Comparisons | Keep the original and alternate model on one snapshot, store history and export JSON. | RESTRICT blocks customer 101 without DDL. |
| 11. Verification | Compare exact row diffs on rollback-only fixtures. Measure fan-out. Verify restrictions, limits and data visibility. | Supported cases agree, incomplete cases have explicit status. |
| 12. Packaging | Bundle the client into the Java application, supply local and Compose launch paths, document operations. | Repeat fresh installation and browser flows before release. |

## Engineering decisions

Use a single application process. Keep connection and sandbox controls separate from the graph engine. Use JDBC for target operations and parameterized application metadata queries. Report payloads are versioned JSONB snapshots. Use a trusted local owner boundary and same-origin browser requests. Never accept arbitrary SQL. Keep source credentials in memory. Give virtual scenarios no write capability.

## Review gates

Before changing coverage, add a PostgreSQL fixture that reproduces the intended behavior, assert exact changed values and edges, and cover an adverse case. Before widening access beyond localhost, design authentication, per-user authorization, encrypted secret handling, network policy, audit retention and stronger sandbox isolation. Release evidence and open items are tracked separately in [the roadmap](ROADMAP.md).

