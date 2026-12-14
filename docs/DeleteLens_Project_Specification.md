# DeleteLens

## A Graph-Based Relational Database Impact Analysis and Referential Integrity Simulation Platform

**Project specification and implementation blueprint**  
**Domain:** Database engineering · Developer tools · Data integrity  
**Difficulty:** Medium–Hard  
**Recommended stack:** React + TypeScript, Spring Boot, PostgreSQL, JDBC  
**Scope:** Software-only; no AI/ML or paid API required  
**Status:** Proposed design, not an implemented or validated product  
**Research checked:** December 13, 2026

> **Core question:** Before I delete a record, exactly which other records will be deleted, changed, or prevent the operation from succeeding?

> **Viewing the graphs:** This file includes Mermaid diagrams that render on GitHub and in Mermaid-enabled Markdown viewers (for example, VS Code with a Mermaid preview extension). In a plain text editor, the Mermaid source remains readable. The UI wireframes are illustrative, not functioning application screens.

## Contents

1. [Research and existing solutions](#1-research-and-existing-solutions)
2. [Detailed problem statement](#2-detailed-problem-statement)
3. [Product concept](#3-product-concept)
4. [Workspace management](#4-workspace-management)
5. [Table and relationship creation](#5-table-and-relationship-creation)
6. [Example database schema](#6-example-database-schema)
7. [Initial data insertion](#7-initial-data-insertion)
8. [Main workspace interface](#8-main-workspace-interface)
9. [Deletion simulation workflow](#9-deletion-simulation-workflow)
10. [Record-level impact graph](#10-record-level-impact-graph)
11. [What-if simulator](#11-what-if-simulator)
12. [Automatic relationship discovery](#12-automatic-relationship-discovery)
13. [Internal graph representation](#13-internal-graph-representation)
14. [Core algorithm](#14-core-algorithm)
15. [Complex database scenarios](#15-complex-database-scenarios)
16. [Application data model](#16-application-data-model)
17. [System architecture and tech stack](#17-system-architecture-and-tech-stack)
18. [REST API design](#18-rest-api-design)
19. [Database safety and accuracy](#19-database-safety-and-accuracy)
20. [Repository structure](#20-repository-structure)
21. [Development roadmap](#21-development-roadmap)
22. [Testing and evaluation](#22-testing-and-evaluation)
23. [Future scope](#23-future-scope)
24. [Project assessment](#24-project-assessment)
25. [References](#25-references)

---

## 1. Research and existing solutions

Relational databases already enforce referential integrity; DeleteLens is not intended to replace that functionality. Its contribution is making potential consequences visible before a destructive operation is executed.

| Existing tool | Existing functionality | Proposed DeleteLens differentiation |
| --- | --- | --- |
| [DBeaver](https://dbeaver.io/) | General database administration and relationship diagrams | Dedicated row-level deletion exploration and simulation reports |
| [pgAdmin](https://www.pgadmin.org/) | PostgreSQL administration, schema inspection and query execution | Interactive dependency paths and record-level impact analysis |
| [Schemity](https://schemity.com/doc/impact-analysis/) | Schema migration impact analysis, including data-loss and dependency checks | Focus on selected data rows and their referential actions, rather than schema migrations |
| [pg-dry-run](https://github.com/polycore/pg-dry-run) | Read-only previews of PostgreSQL writes, including reachable foreign keys, cascade counts and restrictions | Visual workspaces, record-level graphs, isolated database design playground, and advanced composite-key analysis |

The earlier discussion also mentioned KELK as a local relational simulator. Its exact project source was not independently confirmed during this document's preparation, so it is not used as evidence for novelty.

### Novelty assessment

The fundamental idea is **not entirely new**. In particular, `pg-dry-run` is a direct overlap. Its published README reports a warning when a composite foreign key is skipped rather than claiming a complete count. See [the repository documentation](https://github.com/polycore/pg-dry-run).

DeleteLens should differentiate through the combination of:

- A graphical workspace-based product with connected databases and isolated sandboxes.
- Record-level dependency visualization with explanations for every affected row.
- Automatic database relationship discovery, including advanced composite-key support.
- Direct and indirect delete/update counts, blockers, and unsupported-feature warnings.
- What-if comparison of alternative referential actions without altering a live schema.
- Saved analyses, reproducible test scenarios, and verification against PostgreSQL itself.

This is a proposed differentiation, not a claim that no other tool supports these features. The core analysis engine should be independently implemented and evaluated rather than merely wrapping an existing product.

## 2. Detailed problem statement

### Background

Relational database systems use primary keys, foreign keys and constraints to maintain consistency among tables. Modern systems may contain dozens or hundreds of interconnected relations. Deleting a single parent record can trigger cascading deletions, nullify references, apply default values, or fail because another record still references it.

### Simulated real-world scenario

A developer working on an e-commerce platform intends to remove one customer:

```sql
DELETE FROM customers WHERE id = 101;
```

The customer's orders, line items, payments and addresses may also be removed through foreign-key actions. Support tickets might remain but lose their customer reference. Another table could prevent the entire operation. The developer knows the original target but not the full transitive consequences.

The business risk is accidental data loss, loss of historical records, unexpected updates, failed transactions, service disruption and time spent manually investigating database dependencies.

### Formal problem statement

Develop a workspace-based relational database impact analysis platform that automatically discovers database schemas, foreign-key relationships and referential actions, and simulates the direct and indirect consequences of selected record deletions without modifying the original database.

The system shall identify affected records across interconnected tables, distinguish deletions from updates and constraint violations, visualize dependency paths, and produce detailed impact reports that help users evaluate destructive operations before execution.

The platform shall support existing PostgreSQL databases and isolated sandbox workspaces where users can create tables, define relationships, populate records and experiment with alternative deletion strategies.

### Objectives and scope

- Automatically extract metadata from arbitrary PostgreSQL tables, without hardcoded domain entities.
- Model relationships using directed graphs.
- Preview selected single-row and multi-row deletions using read-only queries.
- Deduplicate records reached through multiple paths and terminate safely on cycles.
- Distinguish predicted effects from effects that are blocked or cannot be modeled confidently.
- Offer a workspace interface for exploring schema and records, creating sandbox datasets and saving reports.
- Validate predicted results against real PostgreSQL behavior in controlled disposable databases.

**Non-goals for the MVP:** executing deletions on production databases, supporting every SQL dialect, emulating arbitrary trigger code, inferring undeclared relationships, or accepting unrestricted SQL from untrusted users.

## 3. Product concept

DeleteLens combines a database explorer, relationship editor, and deletion-impact simulator. A user can connect an existing database or build an experimental database from scratch.

```mermaid
flowchart TD
    A[DeleteLens dashboard] --> B[Connected workspace]
    A --> C[Sandbox workspace]
    B --> D[Read existing PostgreSQL schema and rows]
    C --> E[Create tables, keys and sample data]
    D --> F[Metadata and relationship discovery]
    E --> F
    F --> G[Select records to analyze]
    G --> H[Read-only impact analysis engine]
    H --> I[Predicted deletions]
    H --> J[Predicted updates]
    H --> K[Constraint blockers and warnings]
    I --> L[Interactive impact report]
    J --> L
    K --> L
```

## 4. Workspace management

Each workspace represents one database analysis environment and contains its target connection or sandbox reference, schema metadata, graph layout, saved simulations, analysis history and access permissions.

### Dashboard wireframe

```text
+----------------------------------------------------------------+
| DeleteLens                                      Settings | User |
+----------------------------------------------------------------+
| My workspaces                                 [+ New workspace]|
|                                                                |
| E-commerce Database   CONNECTED    PostgreSQL    12 tables      |
| College Management    SANDBOX                     8 tables      |
| Banking System        CONNECTED    PostgreSQL    16 tables      |
| FK Playground         SANDBOX                     5 tables      |
+----------------------------------------------------------------+
```

### Mode A — Connect an existing database

The user selects **Connect database**, supplies connection details, tests connectivity, and creates a workspace.

| Connection field | Example |
| --- | --- |
| Workspace name | E-commerce Database |
| Database engine | PostgreSQL |
| Host | localhost |
| Port | 5432 |
| Database name | ecommerce |
| Username | deletelens_reader |
| Password | Enter securely; never log or expose |
| Connection security | TLS for remote connections; read-only role |

`localhost` means the machine or container running the backend, not necessarily the user's browser. A local deployment or properly configured Docker network is recommended initially.

DeleteLens discovers accessible schemas, tables, columns, types, nullability, keys, foreign-key actions, defaults, and relevant triggers and constraints. Records remain in the original database and are fetched on demand. When another application inserts a record, the workspace can see the new data on refresh, subject to permissions.

Connected workspaces do not allow creating tables, inserting records, modifying constraints or executing deletes. They are strictly read-only.

### Mode B — Create a sandbox workspace

The backend provisions a dedicated schema in a separate sandbox PostgreSQL database, preferably with isolated database roles. Stronger isolation for untrusted multi-user deployment can be achieved with a database or container per workspace.

```mermaid
flowchart LR
    DB[(deletelens_sandbox)] --> A[workspace_a81f]
    DB --> B[workspace_b27c]
    A --> A1[customers]
    A --> A2[orders]
    A --> A3[payments]
    B --> B1[students]
    B --> B2[courses]
    B --> B3[registrations]
```

Workspace creation should provision access rules and a generated schema identifier; it must not use an unvalidated user-supplied schema name in SQL. A schema alone is not a security boundary unless permissions are enforced.

| Population method | Description | Priority |
| --- | --- | --- |
| Visual table editor | Create columns, types, primary keys, constraints | MVP |
| Sample templates | Load predefined SQL schemas and data | MVP |
| Manual row editor | Insert typed data with FK selectors | MVP |
| CSV import | Map values to existing columns; validate and batch insert | Later |
| SQL import | Import controlled DDL and INSERT statements in isolation | Later |

Actual PostgreSQL tables should be used instead of inventing a JSON-only relational database. This allows PostgreSQL to enforce data types, keys and constraints.

## 5. Table and relationship creation

### Visual table editor

In a sandbox, a user selects **Create table** and enters:

| Column | Type | Primary key | Nullable |
| --- | --- | --- | --- |
| id | INTEGER | Yes | No |
| name | VARCHAR(100) | No | No |
| email | VARCHAR(150) | No | No |

The backend validates the identifiers, types and constraints, generates SQL, and executes it under the workspace's isolated role:

```sql
CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL
);
```

### Visual relationship editor

The user can select the child table and columns, referenced parent table and columns, ON DELETE action, ON UPDATE action and constraint timing. Example:

| Field | Value |
| --- | --- |
| Child table | orders |
| Child FK column | customer_id |
| Parent table | customers |
| Referenced column | id |
| ON DELETE | CASCADE |
| ON UPDATE | NO ACTION (default) |

```sql
ALTER TABLE orders
ADD CONSTRAINT fk_customer
FOREIGN KEY (customer_id)
REFERENCES customers(id)
ON DELETE CASCADE;
```

This creates an actual PostgreSQL constraint, not just a visual connection. The UI refreshes its graph from the catalog only after the database confirms success. When a constraint is added to populated tables, PostgreSQL generally validates the existing data unless a special unvalidated-constraint workflow is used.

### Five PostgreSQL deletion actions

| Action | Effect |
| --- | --- |
| CASCADE | Delete rows that reference the deleted parent. |
| SET NULL | Set all or specified referencing columns to NULL, subject to constraints. |
| SET DEFAULT | Assign defaults to referencing columns; resulting references must remain valid. |
| RESTRICT | Reject the operation if the restriction is violated; the action is not deferrable. |
| NO ACTION | Reject if a reference violates the FK when its check occurs; the check may be deferred if configured. This is the default action. |

`SET NULL` can fail against `NOT NULL`, and `SET DEFAULT` can fail if a default references a nonexistent parent. See [PostgreSQL constraints](https://www.postgresql.org/docs/18/ddl-constraints.html) and [CREATE TABLE](https://www.postgresql.org/docs/18/sql-createtable.html).

## 6. Example database schema

The e-commerce example uses six tables and five foreign-key constraints. An arrow in the propagation graph points from a referenced parent to a referencing child; it does not represent the syntactic direction of the FK declaration.

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : "customer_id - CASCADE"
    CUSTOMERS ||--o{ ADDRESSES : "customer_id - CASCADE"
    CUSTOMERS o|--o{ SUPPORT_TICKETS : "customer_id - SET NULL"
    ORDERS ||--o{ ORDER_ITEMS : "order_id - CASCADE"
    ORDERS ||--o{ PAYMENTS : "order_id - CASCADE"
    CUSTOMERS {
        int id PK
        varchar name
        varchar email
    }
    ORDERS {
        int id PK
        int customer_id FK
        decimal total
    }
    ORDER_ITEMS {
        int id PK
        int order_id FK
        varchar product
    }
    PAYMENTS {
        int id PK
        int order_id FK
        decimal amount
    }
    ADDRESSES {
        int id PK
        int customer_id FK
        varchar city
    }
    SUPPORT_TICKETS {
        int id PK
        int customer_id FK "nullable"
        text message
    }
```

### Complete schema SQL

Run the following only in a disposable database or the intended sandbox schema. The example deliberately cascades through payments to demonstrate the algorithm; real financial or audit records often need retention or anonymization instead.

```sql
CREATE TABLE customers (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL
);

CREATE TABLE orders (
    id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    total DECIMAL(10,2),
    FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE CASCADE
);

CREATE TABLE order_items (
    id INT PRIMARY KEY,
    order_id INT NOT NULL,
    product VARCHAR(100),
    FOREIGN KEY (order_id)
        REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE payments (
    id INT PRIMARY KEY,
    order_id INT NOT NULL,
    amount DECIMAL(10,2),
    FOREIGN KEY (order_id)
        REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE addresses (
    id INT PRIMARY KEY,
    customer_id INT NOT NULL,
    city VARCHAR(100),
    FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE CASCADE
);

CREATE TABLE support_tickets (
    id INT PRIMARY KEY,
    customer_id INT,
    message TEXT,
    FOREIGN KEY (customer_id)
        REFERENCES customers(id) ON DELETE SET NULL
);
```

For larger datasets, consider indexes on referencing columns; PostgreSQL does not automatically create indexes on the child FK columns merely because a foreign key exists.

```sql
CREATE INDEX ON orders(customer_id);
CREATE INDEX ON order_items(order_id);
CREATE INDEX ON payments(order_id);
CREATE INDEX ON addresses(customer_id);
CREATE INDEX ON support_tickets(customer_id);
```

## 7. Initial data insertion

### Manual insertion

The table explorer displays a spreadsheet-like grid. The sandbox user clicks **Insert row** and enters values. Foreign-key fields can use a searchable, paginated lookup of existing referenced key values.

Example: inserting order 201 for customer 101.

```text
Insert record: orders
-----------------------------------
Order ID (PK):           201
Customer ID (FK):        101 - Rahul  [v]
Total:                   2500.00
                         [Insert]
```

The server performs a parameterized insert, and PostgreSQL validates the reference. A dropdown is a usability aid, not a substitute for database constraints.

```sql
INSERT INTO orders (id, customer_id, total)
VALUES (201, 101, 2500.00);
```

### Complete seed dataset

The sample template should run the schema and these inserts as one controlled transaction in a fresh sandbox. These are fictional sample records.

```sql
INSERT INTO customers VALUES
(101, 'Rahul', 'rahul@example.com'),
(102, 'Anjali', 'anjali@example.com'),
(103, 'Vikram', 'vikram@example.com');

INSERT INTO orders VALUES
(201, 101, 2500),
(202, 101, 1500),
(203, 102, 3000),
(204, 103, 1000);

INSERT INTO order_items VALUES
(301, 201, 'Keyboard'),
(302, 201, 'Mouse'),
(303, 202, 'Headphones'),
(304, 203, 'Monitor'),
(305, 204, 'Charger');

INSERT INTO payments VALUES
(401, 201, 2500),
(402, 202, 1500),
(403, 203, 3000),
(404, 204, 1000);

INSERT INTO addresses VALUES
(501, 101, 'Hyderabad'),
(502, 102, 'Delhi'),
(503, 103, 'Mumbai');

INSERT INTO support_tickets VALUES
(601, 101, 'Delivery delayed'),
(602, 101, 'Refund requested'),
(603, 102, 'Payment issue');
```

| Table | Seed rows |
| --- | ---: |
| customers | 3 |
| orders | 4 |
| order_items | 5 |
| payments | 4 |
| addresses | 3 |
| support_tickets | 3 |
| **Total** | **22** |

### Insertion dependencies

```mermaid
flowchart TD
    C[1. Customers] --> O[2. Orders]
    C --> A[2. Addresses]
    C --> S[2. Support tickets]
    O --> I[3. Order items]
    O --> P[3. Payments]
```

Generally, referenced records must exist before referencing rows are inserted. For acyclic table dependencies, topological sorting gives a valid insertion order. Cycles may need nullable references followed by updates, or correctly declared and deferred constraints within a transaction. A generic importer must not silently disable constraints.

## 8. Main workspace interface

```text
+---------------------------------------------------------------------+
| E-commerce Database                                    SANDBOX      |
+---------------------------------------------------------------------+
| Explorer | ER Diagram | SQL Preview | Simulations | History        |
+---------------------+-----------------------------------------------+
| TABLES (6)          | customers                         [Refresh]  |
|                     |                                               |
| > customers         | [x]  101   Rahul   rahul@example.com           |
|   orders            | [ ]  102   Anjali  anjali@example.com          |
|   order_items       | [ ]  103   Vikram  vikram@example.com          |
|   payments          |                                               |
|   addresses         | 1 record selected                             |
|   support_tickets   | [Analyze deletion]                            |
+---------------------+-----------------------------------------------+
| 6 tables | 5 foreign keys | 22 records (sample dataset)             |
+---------------------------------------------------------------------+
```

### Main screens and requirements

| Screen | Responsibilities |
| --- | --- |
| Workspace dashboard | Create, list, open and manage workspaces |
| Connection editor | Test connections and show scope/permission warnings |
| Schema explorer | List schemas, tables, columns, keys and row counts on demand |
| Table editor | Sandbox-only table/constraint creation |
| Record explorer | Paginated browsing, filters, selected rows and sandbox inserts |
| ER diagram | Automatically generated schema graph; inspect FK details |
| Simulation input | Select one/multiple rows or construct a structured filter |
| Impact report | Counts, affected records, paths, blockers, limitations and snapshot time |
| What-if comparison | Virtual overrides of deletion rules; no live schema modifications |
| History | Saved report summaries and reproducible scenario configurations |

An arbitrary SQL editor is not required for the MVP. A generated SQL preview and structured filters are safer to implement.

## 9. Deletion simulation workflow

Consider the intention `DELETE FROM customers WHERE id = 101;`. The connected-database engine must not execute it.

```mermaid
sequenceDiagram
    actor U as Developer
    participant UI as React UI
    participant API as Spring Boot API
    participant DB as PostgreSQL read-only transaction
    U->>UI: Select customer 101 and Analyze deletion
    UI->>API: POST simulation request
    API->>DB: Begin consistent read-only snapshot
    API->>DB: Read schema, constraints and target rows
    DB-->>API: Customer 101 and incoming foreign keys
    loop Cascade frontier, batched by relationship
        API->>DB: SELECT matching child records
        DB-->>API: Child rows and key values
    end
    API->>API: Deduplicate, evaluate rules, reconcile and flag uncertainty
    API->>DB: End read-only transaction
    API-->>UI: Impact report, records and dependency edges
    UI-->>U: Visualize predicted effects and warnings
```

### Step 1 — Find the root record

```sql
SELECT * FROM customers WHERE id = 101;
```

Returns customer 101, Rahul. Mark it as a direct deletion.

### Step 2 — Find incoming foreign keys

| Referencing table | FK | Rule |
| --- | --- | --- |
| orders | customer_id | CASCADE |
| addresses | customer_id | CASCADE |
| support_tickets | customer_id | SET NULL |

### Step 3 — Find direct child records

```sql
SELECT * FROM orders WHERE customer_id = 101;
SELECT * FROM addresses WHERE customer_id = 101;
SELECT * FROM support_tickets WHERE customer_id = 101;
```

Orders 201 and 202 plus address 501 are marked for deletion. Support tickets 601 and 602 are marked for modification: `customer_id` changes from 101 to NULL.

### Step 4 — Traverse indirect dependencies

```sql
SELECT * FROM order_items WHERE order_id IN (201, 202);
SELECT * FROM payments WHERE order_id IN (201, 202);
```

Order items 301, 302 and 303 and payments 401 and 402 are marked for cascading deletion.

### Step 5 — Generate the impact report

| Table | Effect | Affected record IDs | Count |
| --- | --- | --- | ---: |
| customers | Direct DELETE | 101 | 1 |
| orders | CASCADE DELETE | 201, 202 | 2 |
| order_items | CASCADE DELETE | 301, 302, 303 | 3 |
| payments | CASCADE DELETE | 401, 402 | 2 |
| addresses | CASCADE DELETE | 501 | 1 |
| support_tickets | SET NULL UPDATE | 601, 602 | 2 |

```mermaid
flowchart LR
    A[22 initial rows] --> B[9 predicted deletions]
    A --> C[13 predicted remaining rows]
    C --> D[2 updated rows]
    C --> E[11 unchanged rows]
    classDef removed fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    classDef updated fill:#fef3c7,stroke:#b45309,color:#78350f
    class B removed
    class D updated
```

**Summary:** 1 direct deletion + 8 cascading deletions = **9 deletions**; 2 updates; 11 distinct affected records; 6 affected tables; 13 rows remaining if committed. No modeled FK blockers exist in this simple fixture. The actual database remains unchanged after the preview.

## 10. Record-level impact graph

An ER diagram explains table relationships. The impact graph explains the particular rows involved in a requested operation.

```mermaid
flowchart TD
    C[Customer 101] -->|CASCADE| O1[Order 201]
    C -->|CASCADE| O2[Order 202]
    C -->|CASCADE| A[Address 501]
    C -.->|SET NULL| S1[Ticket 601]
    C -.->|SET NULL| S2[Ticket 602]
    O1 -->|CASCADE| I1[Item 301]
    O1 -->|CASCADE| I2[Item 302]
    O1 -->|CASCADE| P1[Payment 401]
    O2 -->|CASCADE| I3[Item 303]
    O2 -->|CASCADE| P2[Payment 402]
    classDef del fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    classDef upd fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef root fill:#b91c1c,stroke:#7f1d1d,color:#ffffff
    class C root
    class O1,O2,A,I1,I2,I3,P1,P2 del
    class S1,S2 upd
```

**Legend:** red = predicted deletion; yellow = predicted update; solid arrows = cascade; dashed arrows = SET NULL.

Selecting Payment 401 should show why it is affected:

```mermaid
flowchart LR
    A[customers.id = 101] -->|orders.customer_id = 101| B[orders.id = 201]
    B -->|payments.order_id = 201| C[payments.id = 401]
```

The report UI should support graph zoom/pan, filtering by operation type, expandable grouped table nodes for large graphs, and a details panel with constraint name, row identity, original values where permitted, predicted changes and dependency paths. The displayed graph can be capped for performance, but any cap must be clearly distinguished from a complete analysis.

## 11. What-if simulator

A user can choose an alternative foreign-key action to study a potential schema design without modifying the connected database.

For the example, change the **virtual** `orders.customer_id` rule while keeping other relationships unchanged.

| Customer | Rule | Committed deletes | Committed updates | Result in this fixture |
| --- | --- | ---: | ---: | --- |
| 101 | CASCADE | 9 | 2 | No modeled blockers |
| 102 | CASCADE | 5 | 1 | No modeled blockers |
| 103 | CASCADE | 5 | 0 | No modeled blockers |
| 101 | RESTRICT | 0 | 0 | Orders block deletion |
| 101 | NO ACTION | 0 | 0 | Referencing orders remain at constraint check |
| 101 | SET NULL | 0 | 0 | `orders.customer_id` is NOT NULL |
| 101 | SET DEFAULT | 0 | 0 | No explicit default; implicit NULL violates NOT NULL |

The zero effects for blocked cases refer to the net effects of the failed statement, not a claim that PostgreSQL performs no intermediate work. A failed transaction can roll back transactional effects; external side effects are a separate concern.

```mermaid
flowchart TD
    A[Select target and hypothetical FK rule] --> B{FK action}
    B -->|CASCADE| C[Traverse dependent rows]
    B -->|SET NULL or DEFAULT| D[Model updates and validate resulting values]
    B -->|RESTRICT or NO ACTION| E[Evaluate blockers and constraint timing]
    C --> F[Compare against baseline]
    D --> F
    E --> F
    F --> G[Report predicted changes, blockers and uncertainties]
```

A sandbox may separately allow the user to apply an actual FK change through an explicit schema-edit workflow. That is distinct from a virtual rule override.

## 12. Automatic relationship discovery

The backend must discover arbitrary database structures at runtime instead of hardcoding customers, orders, payments or any other domain tables.

### PostgreSQL catalogs

| Catalog | Information |
| --- | --- |
| `pg_class` | Relations, including tables |
| `pg_namespace` | Schema names |
| `pg_attribute` | Columns and nullability |
| `pg_constraint` | Primary, unique, check and foreign-key constraints |
| `pg_trigger` | Triggers and their configuration |
| `pg_index` | Index metadata |
| `pg_attrdef` | Column default expressions |

### Method 1 — JDBC metadata (MVP)

```java
DatabaseMetaData metadata = connection.getMetaData();

try (ResultSet rs = metadata.getExportedKeys(
        null, "public", "customers")) {
    while (rs.next()) {
        String parentSchema = rs.getString("PKTABLE_SCHEM");
        String parentTable = rs.getString("PKTABLE_NAME");
        String parentColumn = rs.getString("PKCOLUMN_NAME");
        String childSchema = rs.getString("FKTABLE_SCHEM");
        String childTable = rs.getString("FKTABLE_NAME");
        String childColumn = rs.getString("FKCOLUMN_NAME");
        String constraintName = rs.getString("FK_NAME");
        short keySequence = rs.getShort("KEY_SEQ");
        short deleteRule = rs.getShort("DELETE_RULE");
        short updateRule = rs.getShort("UPDATE_RULE");
        short deferrability = rs.getShort("DEFERRABILITY");
        // Group rows by constraint identity; order columns by KEY_SEQ.
        // Map JDBC importedKey* constants to internal action enums.
    }
}
```

`getExportedKeys()` follows the direction needed for deletion analysis: it discovers foreign keys in other tables that reference the supplied table. `getImportedKeys()` discovers foreign keys declared by the supplied table.

### Method 2 — PostgreSQL catalogs (advanced)

A basic inspection query:

```sql
SELECT
    conname AS constraint_name,
    conrelid::regclass AS child_table,
    confrelid::regclass AS parent_table,
    pg_get_constraintdef(oid) AS definition,
    confdeltype AS delete_rule
FROM pg_constraint
WHERE contype = 'f';
```

A column-pair-aware query that also preserves composite-key ordering:

```sql
SELECT
    c.oid AS constraint_id,
    c.conname AS constraint_name,
    pn.nspname AS parent_schema,
    p.relname AS parent_table,
    cn.nspname AS child_schema,
    ch.relname AS child_table,
    k.position AS key_position,
    pa.attname AS parent_column,
    ca.attname AS child_column,
    c.confdeltype AS delete_rule,
    c.confupdtype AS update_rule,
    c.confmatchtype AS match_type,
    c.condeferrable,
    c.condeferred,
    c.convalidated,
    pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_class ch ON ch.oid = c.conrelid
JOIN pg_namespace cn ON cn.oid = ch.relnamespace
JOIN pg_class p ON p.oid = c.confrelid
JOIN pg_namespace pn ON pn.oid = p.relnamespace
CROSS JOIN LATERAL unnest(c.conkey, c.confkey)
    WITH ORDINALITY AS k(child_attnum, parent_attnum, position)
JOIN pg_attribute ca ON ca.attrelid = ch.oid
    AND ca.attnum = k.child_attnum
JOIN pg_attribute pa ON pa.attrelid = p.oid
    AND pa.attnum = k.parent_attnum
WHERE c.contype = 'f'
ORDER BY c.oid, k.position;
```

For advanced support, also inspect the version-dependent catalog fields describing column-subset SET NULL/DEFAULT actions, partitioned constraints, enforcement and validation status. Treat unsupported constraint features as explicit warnings.

| `confdeltype` | Meaning |
| --- | --- |
| `c` | CASCADE |
| `n` | SET NULL |
| `d` | SET DEFAULT |
| `r` | RESTRICT |
| `a` | NO ACTION |

See [PostgreSQL pg_constraint](https://www.postgresql.org/docs/18/catalog-pg-constraint.html) for catalog definitions. Pin the supported PostgreSQL versions and test the extractor against them.

## 13. Internal graph representation

DeleteLens uses two graphs with different semantics.

| Schema-level graph | Record-level graph |
| --- | --- |
| Nodes = tables | Nodes = individual rows |
| Edges = declared foreign-key constraints | Edges = actual matching references discovered during simulation |
| Built from metadata | Built from data and selected targets |
| Used for ER visualization and traversal planning | Used for impact explanations and deduplication |

```mermaid
flowchart TD
    C[customers] -->|CASCADE| O[orders]
    C -->|CASCADE| A[addresses]
    C -->|SET NULL| S[support_tickets]
    O -->|CASCADE| I[order_items]
    O -->|CASCADE| P[payments]
```

### Suggested Java structures

```java
public enum DeleteAction {
    CASCADE, SET_NULL, SET_DEFAULT, RESTRICT, NO_ACTION
}
```

```java
public record TableId(String schema, String table) {}

public record ForeignKeyEdge(
    String constraintId,
    String constraintName,
    TableId parentTable,
    List<String> parentColumns,
    TableId childTable,
    List<String> childColumns,
    DeleteAction deleteAction,
    DeleteAction updateAction,
    boolean deferrable,
    boolean initiallyDeferred
) {}

public record RowIdentity(
    TableId table,
    List<Object> primaryKeyValues
) {}
```

Use canonical typed key values, immutable lists, and stable equality/hashing for row identity. Foreign keys can reference unique keys that are not the primary key, so the projected parent row must include the appropriate referenced key values in addition to its row identity.

```java
Map<TableId, List<ForeignKeyEdge>> graph = new HashMap<>();
Set<RowIdentity> scheduledDeletes = new HashSet<>();
```

Schema-qualified identities are essential. Do not assume that table names are globally unique. Keep constraint identities to distinguish multiple relationships between the same pair of tables.

## 14. Core algorithm

### Breadth-first cascade exploration

BFS is a natural first implementation because the UI can group dependencies by depth. DFS also works for simple cascade discovery, provided the same deduplication and constraint semantics are respected.

```mermaid
flowchart TD
    A[Resolve target rows and initialize queue] --> B{Queue empty?}
    B -->|No| C[Dequeue parent row or batch]
    C --> D[Find incoming FK edges]
    D --> E[Query matching child rows]
    E --> F{Referential action}
    F -->|CASCADE| G[Schedule unseen rows for deletion]
    F -->|SET NULL / DEFAULT| H[Record proposed updates]
    F -->|RESTRICT / NO ACTION| I[Record potential blockers]
    G --> J[Record dependency paths]
    H --> J
    I --> J
    J --> B
    B -->|Yes| K[Reconcile effects and evaluate supported constraints]
    K --> L{Unknown, limited or unsupported effects?}
    L -->|Yes| M[Mark partial or uncertain]
    L -->|No| N[Report modeled outcome and blockers]
    M --> O[Generate report]
    N --> O
```

### Initial algorithm pseudocode

```text
simulateDeletion(targetRows):
    queue = queue(targetRows)
    deleted = set(targetRows)
    proposedUpdates = map()
    potentialBlockers = list()
    dependencyEdges = set()

    while queue not empty:
        parent = queue.pop()
        for relationship in graph.incomingForeignKeys(parent.table):
            children = findMatchingRows(relationship, parent)

            for child in children:
                dependencyEdges.add(parent, child, relationship)

                switch relationship.deleteAction:
                    CASCADE:
                        if child.identity not in deleted:
                            deleted.add(child.identity)
                            queue.push(child)
                    SET_NULL:
                        registerNullUpdate(proposedUpdates, child, relationship)
                    SET_DEFAULT:
                        registerDefaultUpdate(proposedUpdates, child, relationship)
                    RESTRICT, NO_ACTION:
                        registerPotentialBlocker(potentialBlockers, child, relationship)

    reconcileDeletesAndUpdates()
    validateSupportedConstraints()
    resolveBlockersWithinSupportedModel()
    reportUnsupportedOrUnobservableEffects()
    return impactReport
```

This is intentionally a starting algorithm, not a complete PostgreSQL emulator. Interacting constraints, updates of referenced keys, constraint timing, trigger side effects and overlapping actions require more sophisticated state modeling. In particular, an eventual scheduled deletion must not automatically be assumed to resolve every RESTRICT violation; timing and execution semantics matter. Use `UNCERTAIN` when the engine cannot model the result reliably.

### Batched matching and query strategy

For simple foreign keys, batch key values instead of querying per row:

```sql
SELECT id, order_id
FROM public.order_items
WHERE order_id IN (201, 202);
```

For composite foreign keys, match key tuples using parameterized predicates or a join to a typed `VALUES` relation. Preserve SQL NULL semantics, including MATCH SIMPLE and MATCH FULL. Do not compare string-concatenated keys.

Only project columns required for identity, matching, constraints and user-authorized explanations. Avoid unbounded result sets and N+1 database query patterns. Use timeouts and configurable analysis budgets; if traversal is stopped before completion, report lower bounds and incomplete coverage instead of exact totals.

### Deduplication and cycles

```mermaid
flowchart TD
    A[A:101] --> B[B:201]
    A --> C[C:301]
    B --> D[D:401]
    C --> D
    classDef shared fill:#fef3c7,stroke:#b45309,color:#78350f
    class D shared
```

D:401 is reachable through two paths but must be counted only once. Preserve both graph edges so the report can explain the two paths. Mark a row as visited when scheduling it, not after repeatedly processing it. For a cyclic schema, use visited row identities, not visited table names.

### Complexity

Let `V` be the number of reachable affected records and `E` the number of discovered record-level dependency edges. Once matching relationships are materialized:

| Operation | Complexity |
| --- | --- |
| BFS/DFS traversal | O(V + E) |
| Visited identity set | O(V) |
| Full record dependency graph | O(V + E) |

Database query costs are additional and can dominate total runtime. They depend on indexes, selectivity, query batching, table sizes, connection latency and constraint complexity. The simple complexity bound does not describe all advanced constraint-reconciliation algorithms.

## 15. Complex database scenarios

| Scenario | Expected handling |
| --- | --- |
| Multiple cascade paths | Deduplicate rows; retain distinct edges |
| Circular foreign keys | Terminate cascade discovery and evaluate timing; warn on unsupported interactions |
| Self-referencing hierarchy | Traverse each row, even when all belong to the same table |
| Composite primary keys | Use full typed key tuples as identity |
| Composite foreign keys | Match corresponding columns in declared order |
| Foreign key to a unique non-PK key | Use the referenced key values for child lookup |
| SET NULL on NOT NULL columns | Detect a violation within supported cases |
| SET DEFAULT | Validate default and resulting references; do not execute volatile expressions in live preview |
| RESTRICT / NO ACTION | Respect differing timing and deferrability |
| Multiple selected rows | Resolve overlapping roots and effects |
| No primary key | Support a proven stable non-null unique identity or explicitly mark unsupported |
| Triggers and rewrite rules | Detect and warn; do not claim arbitrary code effects are modeled |
| Row-level security or insufficient privileges | Mark coverage incomplete or uncertain |
| Partitioned tables | Defer full support until row and constraint identity is handled correctly |
| Concurrent writes and schema changes | Use a snapshot; timestamp reports and re-analyze when needed |

### Self-referencing hierarchy

```sql
CREATE TABLE employees (
    id INT PRIMARY KEY,
    name VARCHAR(100),
    manager_id INT REFERENCES employees(id)
        ON DELETE CASCADE
);
```

```mermaid
flowchart TD
    A[CEO - ID 1] --> B[Manager A - ID 2]
    A --> C[Manager B - ID 3]
    B --> D[Employee - ID 4]
    B --> E[Employee - ID 5]
    C --> F[Employee - ID 6]
    classDef removed fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    class A,B,C,D,E,F removed
```

Deleting the CEO in this example affects six rows even though the schema graph contains only one table with a self-loop. A visited-table set would miss most of the effects.

## 16. Application data model

Separate application-owned metadata from target database data. Never create static JPA entities for arbitrary user tables.

```mermaid
flowchart TD
    BE[DeleteLens backend] --> MDB[(Application metadata DB)]
    BE --> SDB[(Isolated sandbox database)]
    BE --> EDB[(External PostgreSQL database)]
    MDB --> M1[Users and workspaces]
    MDB --> M2[Connections and snapshots]
    MDB --> M3[Simulations and audit logs]
    SDB --> S1[User-created schemas and records]
    EDB --> E1[Existing application tables - read only]
```

| Table | Important columns |
| --- | --- |
| users | id, name, email, password_hash |
| workspaces | id, owner_id, name, mode, created_at |
| workspace_members | workspace_id, user_id, role |
| database_connections | id, workspace_id, host, port, database_name, username, secret_reference |
| schema_snapshots | id, workspace_id, metadata_json, created_at |
| simulations | id, workspace_id, target_table, target_filter, status, created_at |
| simulation_results | id, simulation_id, delete_count, update_count, result_json |
| saved_scenarios | id, workspace_id, name, configuration_json |
| audit_logs | id, workspace_id, user_id, action, timestamp |

```mermaid
erDiagram
    USERS ||--o{ WORKSPACES : owns
    USERS ||--o{ WORKSPACE_MEMBERS : belongs_to
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : grants
    WORKSPACES ||--o| DATABASE_CONNECTIONS : configures
    WORKSPACES ||--o{ SCHEMA_SNAPSHOTS : captures
    WORKSPACES ||--o{ SIMULATIONS : runs
    SIMULATIONS ||--o| SIMULATION_RESULTS : produces
    WORKSPACES ||--o{ SAVED_SCENARIOS : stores
    WORKSPACES ||--o{ AUDIT_LOGS : records
```

Use JSONB for flexible schema snapshots and impact results. Prefer aggregate counts and authorized row identifiers over retaining full target records. Apply access controls and retention policies to saved reports and filters, which themselves can contain sensitive information. Store secrets in a secure credential store or encrypted with separately managed keys; never return passwords to the frontend.

## 17. System architecture and tech stack

A modular monolith is recommended for the first version. Independent microservices are unnecessary for a student MVP.

```mermaid
flowchart TD
    U[Developer / DBA / Student] --> UI[React + TypeScript frontend]
    UI -->|REST JSON| API
    subgraph BACKEND[Spring Boot modular monolith]
        API[REST controllers] --> AUTH[Authentication and authorization]
        AUTH --> WS[Workspace service]
        WS --> CM[Connection manager]
        WS --> SB[Sandbox service]
        WS --> ME[Metadata extractor]
        WS --> RE[Record explorer]
        WS --> SIM[Impact analysis engine]
        ME --> SIM
        SIM --> TR[Graph traversal and batched query builder]
        SIM --> CE[Constraint evaluator and uncertainty classifier]
        SIM --> REP[Report and scenario service]
    end
    CM -->|Least-privilege JDBC| EXT[(External PostgreSQL)]
    SB -->|Isolated write role| SAND[(Sandbox PostgreSQL)]
    ME --> CM
    RE --> CM
    TR --> CM
    REP -->|JPA| META[(Application metadata DB)]
    WS --> META
    AUTH --> META
```

| Component | Recommended technology |
| --- | --- |
| Frontend | React + TypeScript |
| UI | Tailwind CSS and shadcn/ui |
| Interactive graphs | React Flow (@xyflow/react) |
| Backend | Spring Boot |
| Dynamic metadata and target queries | JDBC, DatabaseMetaData, PreparedStatement, JdbcTemplate |
| Application-owned ORM | Spring Data JPA |
| Database | PostgreSQL |
| Connection pooling | HikariCP, with bounded lifecycle per workspace |
| Authentication | Spring Security (when multi-user support is added) |
| Testing | JUnit, Testcontainers, PostgreSQL fixtures |
| Deployment | Docker Compose; local-first |

JPA works well for DeleteLens's own `users`, `workspaces`, and `simulations` tables. JDBC is necessary for flexible schemas whose columns and relations are unknown until runtime. Keep one target connection pinned throughout a consistent simulation transaction.

## 18. REST API design

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/workspaces` | Create a workspace |
| GET | `/api/workspaces` | List authorized workspaces |
| POST | `/api/workspaces/{id}/connection/test` | Test connection |
| GET | `/api/workspaces/{id}/tables` | Discover schemas and tables |
| GET | `/api/workspaces/{id}/relationships` | Retrieve foreign keys |
| GET | `/api/workspaces/{id}/tables/{tableId}/rows` | Paginated row browsing |
| POST | `/api/workspaces/{id}/tables` | Create sandbox table |
| POST | `/api/workspaces/{id}/relationships` | Create sandbox foreign key |
| POST | `/api/workspaces/{id}/tables/{tableId}/rows` | Insert sandbox record |
| POST | `/api/workspaces/{id}/simulations` | Analyze deletion |
| GET | `/api/workspaces/{id}/simulations` | List analysis history |
| GET | `/api/simulations/{id}` | Retrieve authorized report |
| POST | `/api/workspaces/{id}/scenarios` | Save what-if scenario |

### Example simulation request

```json
{
  "schema": "public",
  "table": "customers",
  "operation": "DELETE",
  "filter": {
    "column": "id",
    "operator": "EQ",
    "value": 101
  }
}
```

Start with structured filters and a controlled list of operators. Validate identifiers against metadata, correctly quote them, bind values through prepared statements, and authorize the workspace on every API request.

### Example simulation response

```json
{
  "simulationId": 1001,
  "status": "COMPLETE_WITHIN_SUPPORTED_MODEL",
  "databaseModified": false,
  "summary": {
    "directDeletes": 1,
    "cascadeDeletes": 8,
    "totalDeletes": 9,
    "updatedRows": 2,
    "affectedTables": 6,
    "blockingConstraints": 0
  },
  "affectedTables": [
    {"table": "customers", "action": "DELETE", "rows": [101]},
    {"table": "orders", "action": "DELETE", "rows": [201, 202]},
    {"table": "order_items", "action": "DELETE", "rows": [301, 302, 303]},
    {"table": "payments", "action": "DELETE", "rows": [401, 402]},
    {"table": "addresses", "action": "DELETE", "rows": [501]},
    {
      "table": "support_tickets",
      "action": "UPDATE",
      "rows": [601, 602],
      "column": "customer_id",
      "newValue": null
    }
  ],
  "warnings": []
}
```

The actual API should include schema-qualified row identities, constraint identifiers, graph edges, snapshot timestamp, model version, completion status, and pagination/truncation metadata. The response above is a simplified illustration for the sample fixture, not a live API response.

## 19. Database safety and accuracy

### Read-only external access

Use a dedicated account with narrowly scoped SELECT and schema USAGE privileges. It should not own target tables or be able to switch to a write-capable role. The database administrator must establish the authorized analysis scope.

Run each static analysis using a consistent read-only transaction:

```sql
BEGIN TRANSACTION
ISOLATION LEVEL REPEATABLE READ
READ ONLY;

-- Read metadata and target records.
-- Read dependent rows using safe, generated SELECT queries.

COMMIT;
```

The repeatable-read snapshot makes data queries consistent within the analysis; it does not freeze the database indefinitely or guarantee that a later deletion has the same outcome. Detect schema changes and re-analyze when appropriate.

Security requirements:

- Validate and quote table and column identifiers; bind all data values.
- Restrict target objects to supported base tables and audited query patterns.
- Do not invoke arbitrary functions, volatile defaults or untrusted SQL during live previews.
- Apply database-level least privilege, TLS for remote connections, query timeouts, row limits, connection limits and cancellation.
- Enforce workspace isolation and authorization on every request.
- Protect saved connection secrets and redact logs; do not store full target records unnecessarily.
- For hosted deployment, prevent server-side request forgery through user-supplied hosts, restrict network destinations and protect internal infrastructure. Prefer local-first deployment for the MVP.
- Do not accept arbitrary SQL imports from untrusted users into a shared sandbox server. Use allowlisted structured operations or a disposable, isolated environment with resource limits.

### Why not simply DELETE and ROLLBACK?

A tempting alternative is:

```sql
BEGIN;
DELETE FROM customers WHERE id = 101;
ROLLBACK;
```

This executes the deletion, potentially acquiring locks and running triggers. Transactional effects are normally reversed by rollback, but nontransactional effects (such as sequence changes or external calls initiated by triggers) need not be undone. Similarly, `EXPLAIN ANALYZE DELETE` executes the underlying statement. Neither is appropriate as the default production preview technique.

### Two separate modes of analysis

| Static live preview | Isolated sandbox verification |
| --- | --- |
| Generates read-only queries | Executes the proposed change against disposable test data |
| Models supported referential actions | Observes PostgreSQL's actual effects |
| Does not execute the DELETE | Can use a copied or synthetic fixture with before/after snapshots |
| Default connected workspace behavior | Controlled testing and verification feature |

```mermaid
flowchart TD
    A[Requested operation] --> B{Workspace mode}
    B -->|Connected| C[Static read-only prediction]
    B -->|Sandbox| C
    B -->|Disposable verification fixture| D[Execute operation in isolated database]
    C --> E[Predicted report]
    D --> F[Observed database outcome]
    E --> G[Compare predictions against observed outcomes]
    F --> G
```

Sandbox verification must be isolated from external systems, use trusted schema/trigger code or disable external connectivity, and never point at the original database. A clone containing production data also introduces privacy and security requirements; synthetic data is preferred initially.

### Accuracy limitations and report status

Static FK analysis cannot guarantee exact results for every PostgreSQL database. Triggers can suppress or alter operations, row-level security can hide records from an analysis account while internal integrity checks still access them, and future database changes can invalidate a report. Application-level references without declared constraints are not automatically discoverable.

| Status | Meaning |
| --- | --- |
| COMPLETE_WITHIN_SUPPORTED_MODEL | All relevant supported relationships inspected; no known coverage gap |
| BLOCKED | A supported, definite constraint violation prevents completion |
| PARTIAL | Permission, query, timeout or traversal limit prevented complete coverage |
| UNCERTAIN | Unsupported or interacting database behavior may affect the result |
| STALE | The report may no longer match the target database |

For blocked or uncertain operations, distinguish **potentially affected rows** from **net effects if successfully committed**. Do not display a green "safe to delete" message as a guarantee. Do not silently skip an unsupported constraint or treat invisible rows as nonexistent.

## 20. Repository structure

```text
DeleteLens/
├── backend/
│   ├── src/main/java/com/deletelens/
│   │   ├── auth/
│   │   ├── workspace/
│   │   ├── connection/
│   │   ├── sandbox/
│   │   ├── metadata/
│   │   ├── explorer/
│   │   ├── graph/
│   │   ├── simulation/
│   │   │   ├── DeletionAnalyzer.java
│   │   │   ├── DependencyResolver.java
│   │   │   ├── ConstraintEvaluator.java
│   │   │   ├── CascadeTraversal.java
│   │   │   ├── ImpactReport.java
│   │   │   └── RowIdentity.java
│   │   ├── scenario/
│   │   ├── audit/
│   │   └── config/
│   ├── src/test/
│   └── pom.xml
├── frontend/
│   ├── src/
│   │   ├── pages/
│   │   │   ├── Dashboard/
│   │   │   ├── Workspace/
│   │   │   ├── TableExplorer/
│   │   │   ├── SchemaGraph/
│   │   │   ├── Simulation/
│   │   │   └── History/
│   │   ├── components/
│   │   ├── services/
│   │   ├── hooks/
│   │   └── types/
│   └── package.json
├── database/
│   ├── migrations/
│   ├── templates/
│   │   ├── ecommerce.sql
│   │   ├── college.sql
│   │   └── employee.sql
│   └── test-fixtures/
├── docker-compose.yml
└── README.md
```

## 21. Development roadmap

Build the analysis engine before investing in a polished UI, authentication or elaborate workspace administration. The timeline below is illustrative part-time student effort, not a commitment or estimate for production completeness.

```mermaid
flowchart LR
    A[Week 1: Cascade engine] --> B[Week 2: Basic FK actions]
    B --> C[Week 3: Frontend]
    C --> D[Week 4: Sandbox workspaces]
    D --> E[Weeks 5-6+: Advanced cases and evaluation]
```

### Phase 1 — Core analysis engine (week 1)

- [ ] Create the sample PostgreSQL schema and seed data.
- [ ] Connect using JDBC and a read-only account.
- [ ] Extract primary keys and exported foreign keys.
- [ ] Construct the adjacency-list graph.
- [ ] Implement BFS for simple CASCADE relationships.
- [ ] Deduplicate affected rows and preserve dependency paths.
- [ ] Verify the customer 101 example.

### Phase 2 — Basic referential actions (week 2)

- [ ] Implement supported SET NULL updates and NOT NULL checks.
- [ ] Implement simple literal SET DEFAULT handling; warn for unsupported defaults.
- [ ] Analyze basic RESTRICT and NO ACTION cases.
- [ ] Support bulk selection and no-match queries.
- [ ] Test self-referencing tables and duplicate paths.
- [ ] Generate JSON impact reports with explicit limitations.

### Phase 3 — Frontend (week 3)

- [ ] Workspace dashboard and database connection form.
- [ ] Table and paginated record explorer.
- [ ] React Flow schema graph.
- [ ] Record selection and deletion-preview API integration.
- [ ] Impact report with record-level graph and detail panel.

### Phase 4 — Sandbox workspaces (week 4)

- [ ] Provision isolated workspace schemas and permissions.
- [ ] Visual table editor and relationship editor.
- [ ] Manual record insertion with FK lookup.
- [ ] Load sample database templates.
- [ ] Save simulation history and configurations.

### Phase 5 — Advanced engineering (weeks 5–6+, potentially longer)

- [ ] Support composite primary and foreign keys.
- [ ] Evaluate interacting and cyclic constraints conservatively.
- [ ] Implement virtual referential-action comparisons.
- [ ] Batch dependency queries; implement timeouts and limits.
- [ ] Validate against actual PostgreSQL results in disposable fixtures.
- [ ] Document the supported model, limitations and performance measurements.

The initial release can stop after phases 1–3 with connected read-only workspaces and a predefined local fixture. Sandbox schema editing is a useful extension, but the impact engine is the core product.

## 22. Testing and evaluation

Prove the analyzer's correctness through differential testing: create controlled PostgreSQL fixtures, compute a static prediction, execute the real operation in a disposable equivalent fixture, and compare the outcomes.

```mermaid
flowchart TD
    A[Generate controlled schema and seed data] --> B[Static impact engine]
    A --> C[Independent disposable PostgreSQL fixture]
    B --> D[Predicted changes and blockers]
    C --> E[Capture before-state]
    E --> F[Execute deletion and check transaction outcome]
    F --> G[Capture after-state]
    G --> H[Compute observed row-level diff]
    D --> I[Compare predicted versus observed]
    H --> I
    I --> J[Report correctness and performance metrics]
```

### Test matrix

| Test | Expected result |
| --- | --- |
| Delete isolated row | One direct deletion |
| Single-level cascade | Exact matching child deletions |
| Ten-level cascade | Every reachable row counted once |
| Multiple cascade paths | Shared child counted once; all paths shown |
| Self-referencing hierarchy | Correct termination and row counts |
| Circular FK schema | No infinite loop; correct outcome or explicit uncertainty |
| RESTRICT violation | Predict definite blocker in supported case |
| NO ACTION timing | Distinguish supported immediate/deferred cases |
| Nullable SET NULL | Correct surviving row updates |
| Non-nullable SET NULL | Predict failure |
| SET DEFAULT to valid / invalid parent | Predict supported outcome or warn |
| Composite FK | Match full key tuples, not individual components |
| FK referencing UNIQUE rather than PK | Use the correct referenced columns |
| Bulk selection | Deduplicate overlapping roots and descendants |
| No target matches | Zero affected records within visible scope |
| Restricted SELECT / RLS | Incomplete or uncertain coverage warning |
| Custom trigger | Warning or isolated verification |
| Query timeout | Partial report; no false completeness |
| Changed data after preview | Staleness/re-analysis workflow |
| Cross-workspace access attempt | Authorization failure |

### Evaluation metrics

- Exact row-set agreement for supported cases (deletion and update identities).
- Correct predicted update values and blocker classification.
- False-negative blocker count — prioritize avoiding false reassurance.
- Accuracy and coverage reported separately; exclude unsupported cases only with transparent accounting.
- Analysis latency, number of SQL queries, peak memory and result-graph size.
- Correctness under large fan-out, long chains, overlapping paths and cyclic structures.
- Verify the connected source database is unchanged after analysis.

Use JUnit and Testcontainers for repeatable integration tests. Compare row identities and values rather than only aggregate counts; equal counts can hide incorrect predictions.

## 23. Future scope

| Feature | Purpose |
| --- | --- |
| UPDATE impact analyzer | Analyze changes to referenced keys and ON UPDATE actions |
| Schema migration simulator | Analyze ALTER TABLE and DROP dependencies |
| Soft-delete analyzer | Model explicitly configured application-level relationships |
| Advanced what-if scenarios | Compare multiple referential rules and constraint designs |
| Safe deletion planner | Suggest controlled operation ordering, subject to validation |
| CLI | Analyze selected operations from the terminal |
| CI/CD integration | Flag risky database changes against controlled test data |
| IDE extension | Display database impact previews in a developer's editor |
| Multi-database support | Add dialect-specific engines only after PostgreSQL is robust |

## 24. Project assessment

| Dimension | Subjective score (out of 10) |
| --- | ---: |
| Real-world usefulness | 9 |
| Backend engineering depth | 9.5 |
| DSA application | 8.5 |
| Novelty of basic concept | 6 |
| Student-level feasibility | 8 |
| Major-project potential | 9 |

These scores are qualitative judgments, not measured industry benchmarks. The basic approach has existing competition, and production-grade correctness is substantially more demanding than the MVP.

### Recommended first deliverable

A plain Java/JDBC program that connects to the sample PostgreSQL database and accepts a table, key column and value:

```text
Table: customers
Column: id
Value: 101
```

Expected report for the provided fixture:

```text
Direct deletions:       1
Cascading deletions:    8
Predicted deletions:    9
Record updates:         2
Modeled blockers:       0
Affected records:      11
Database modified:     No
```

After it works for multiple schemas without hardcoded table names, integrate it into Spring Boot, build the React interface, then add the workspace and sandbox features.

**Success criteria for the MVP:** dynamic schema extraction, correct results for simple supported cascade structures, read-only external access, explicit uncertainty for unsupported behavior, a useful visualization, and reproducible integration tests.

## 25. References

### Existing tools and differentiation

1. [pg-dry-run — GitHub repository and README](https://github.com/polycore/pg-dry-run) — direct overlap with read-only write previews; documented composite-key limitation.
2. [Schemity — Impact Analysis](https://schemity.com/doc/impact-analysis/) — existing schema-migration impact analysis.
3. [DBeaver](https://dbeaver.io/) — general database management.
4. [pgAdmin](https://www.pgadmin.org/) — PostgreSQL administration.

### Technical documentation

5. [PostgreSQL 18 — Constraints](https://www.postgresql.org/docs/18/ddl-constraints.html) — keys, referential actions and null semantics.
6. [PostgreSQL 18 — CREATE TABLE](https://www.postgresql.org/docs/18/sql-createtable.html) — constraint timing and referential-action definitions.
7. [PostgreSQL 18 — pg_constraint](https://www.postgresql.org/docs/18/catalog-pg-constraint.html) — metadata representation.
8. [PostgreSQL 18 — SET TRANSACTION](https://www.postgresql.org/docs/18/sql-set-transaction.html) — read-only transaction modes.
9. [PostgreSQL 18 — Transaction Isolation](https://www.postgresql.org/docs/18/transaction-iso.html) — repeatable-read semantics.
10. [PostgreSQL 18 — EXPLAIN](https://www.postgresql.org/docs/18/sql-explain.html) — execution behavior of ANALYZE.
11. [PostgreSQL 18 — Row Security Policies](https://www.postgresql.org/docs/18/ddl-rowsecurity.html) — visibility restrictions and integrity checks.
12. [Java — DatabaseMetaData](https://docs.oracle.com/en/java/javase/21/docs/api/java.sql/java/sql/DatabaseMetaData.html) — exported keys, imported keys and key-sequence metadata.
13. [React Flow documentation](https://reactflow.dev/) — interactive application graphs.
14. [Mermaid documentation](https://mermaid.js.org/) — diagrams embedded in this document.

---

**Design decisions and limitations:** This document proposes a PostgreSQL-first, locally deployed, modular-monolith architecture with read-only connected workspaces and write-enabled isolated sandbox workspaces. The graphs and wireframes illustrate the intended product, rather than implementing it. Sample SQL, algorithms and API structures are a development blueprint; they have not been executed or integration-tested as part of document preparation. The Mermaid source is included inline; rendering depends on the Markdown viewer. This is not a guarantee of unique invention or production-grade database safety.
