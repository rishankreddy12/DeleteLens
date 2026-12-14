# Deletion analysis

1. Open a read-only repeatable-read transaction. Discover relationships from pg_constraint and resolve each conkey and confkey pair against pg_attribute in ordinal order. Build a parent-to-child traversal model.
2. Resolve selected typed primary keys through a VALUES join. Schedule the root records once. Root membership has priority if a selected row is also a descendant.
3. For every current parent relation, join batches of up to 500 tuples with each child relation. A source index preserves the exact parent. Use the actual referenced key columns even if the foreign key targets a separate UNIQUE constraint.
4. Add an edge for each match. Enqueue CASCADE children once by relation and length-prefixed typed key values. Defer other effects until cascade discovery has finished.
5. Reconcile checks against surviving rows. Apply modeled SET NULL and literal SET DEFAULT changes, including column subsets. Check NOT NULL and validate default references against surviving parents. Flag ambiguous timing, other affected keys and complex constraints.
6. Return potential effects, blockers and warnings. PARTIAL takes priority over UNCERTAIN, then BLOCKED and COMPLETE_WITHIN_SUPPORTED_MODEL. Unresolved operations do not promise a committed result. A definite blocker means zero changes commit.
7. A virtual comparison runs again with an in-memory action map on the same snapshot. No target DDL is issued.

## Limits

500 selected keys, 50,000 affected rows, 150,000 edges, 100 traversal levels, a 60-second traversal budget and a 10-second statement timeout. The time budget is checked between batches and records. An in-flight query can run until its timeout. The graph draws at most 300 nodes and 1,000 links at once. Group by table or use the JSON export to inspect larger reports.

Traversal after graph construction is linear in vertices plus edges. Each level also scans relationship metadata. SQL work depends on indexes and selectivity. The UI bounds path enumeration to avoid exponential branching and uses the stored edges as the authoritative record.

