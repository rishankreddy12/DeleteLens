# DeleteLens

DeleteLens visualizes relational database dependencies and previews how deleting a record could affect the rest of a database. Select a row and follow the animated red arrows to see which records would be deleted, updated or block the operation.

[DeleteLens on Vercel](https://deletelens.vercel.app) · [Cloud deployment and verification](docs/CLOUD.md) · [Implementation plan](docs/IMPLEMENTATION_PLAN.md)

## Database types on the website

Sign in and choose **New workspace → Database type**. The website creates each new workspace on the selected engine. If an engine is unavailable, creation is blocked. Existing compatibility workspaces keep their original PostgreSQL data and are marked **Compatibility**.

| Engine | Storage | Verification in the SQL editor |
| --- | --- | --- |
| PostgreSQL | Isolated PostgreSQL schema | Default workspace type |
| MySQL | Dedicated MySQL server with versioned InnoDB tables | **Engine version** runs `SELECT VERSION();` |
| SQLite | Native SQLite database file in private object storage | **Engine version** runs `SELECT sqlite_version();` |

DeleteLens accepts a restricted SQL subset. MySQL and SQLite execute supported operations directly, including previews on disposable copies. Account ownership, schema metadata, shared structure snapshots and simulation history remain in PostgreSQL. See [deployment settings](docs/CLOUD.md) for required credentials and limits. The Windows edition and external read-only connections still use PostgreSQL.

## Features

- Explore tables and foreign keys in an interactive schema diagram.
- Preview cascading deletions without changing records and compare alternative foreign key rules.
- Edit tables, relationships and records, or run supported SQL in the workspace editor.
- Review impact reports for supported `UPDATE`, `DELETE` and `TRUNCATE` statements.
- Share a schema by code so another user can import an independent copy with empty tables.

## Cloud application

The cloud build runs the React UI and Node API on Vercel. It requires managed PostgreSQL for workspaces and reports. A successful web build alone does not verify database connectivity. Follow the cloud verification checklist before using real data.

The Windows installation below is independent. Its data and credentials stay on this machine.

## Windows installation

DeleteLens runs on this Windows computer for one authenticated owner. It previews foreign-key effects in PostgreSQL 18, stores private report history and supports isolated sandbox editing. There is no connected deletion endpoint.

## Open the application

1. If the app is stopped, run **Start DeleteLens.cmd**. Leave the console running. After startup open [DeleteLens](http://127.0.0.1:18079). Use the numeric address shown here.
2. Run **Owner password.cmd** from this folder under the Windows account that set up the installation. The owner window closes after 60 seconds. Select Reveal password to view or copy it privately. Clear the clipboard after use.
3. Sign in as **owner**. The first launch has no workspaces or sample records.
4. Choose **New workspace**. To browse an existing database, supply a dedicated read-only PostgreSQL 18 login on localhost or 127.0.0.1. Check the exact port and database name. For an isolated schema, select **Sandbox**. Define tables with primary keys, create relationships from the child table and insert your own data.
5. Select rows and use **Preview deletion**. Inspect individual dependency paths, change virtual rules, save a scenario or export JSON. A saved report describes a snapshot. Rerun before relying on it.

Use **Sign out** when finished. Only one active owner session is supported. Sessions expire after 15 minutes without requests. Five failed login attempts trigger a one-minute cooldown. Sign-out forgets connected database credentials. Use **Settings** to lock a connection earlier.

## Installation and operation

The installed build uses PostgreSQL 18 at the standard Windows location, Java 21 and Windows PowerShell. Source builds also need Node 24 and Maven. Run `./scripts/build.ps1` to rebuild after source changes with the application stopped. The launcher builds automatically if the packaged JAR is missing. It starts the local database when needed. Ctrl+C stops the foreground web server.

The owner database uses loopback port 55480. Its files and Windows-protected credentials are in `%LOCALAPPDATA%\DeleteLens\Owner`. Keep this directory private and outside source control. The previous prototype and verification cluster are separate and stopped. Neither supplies data to the owner installation.

Use **Backup DeleteLens.cmd** while the owner database is running. See [backup and recovery](docs/OPERATIONS.md) before relying on a backup.

## Engineering references

- [Security and access](docs/SECURITY.md) · [Verification](docs/TESTING.md) · [Remaining risks](docs/ROADMAP.md)
- [Architecture](docs/ARCHITECTURE.md) · [Database design](docs/DATABASE_DESIGN.md) · [Algorithm](docs/ALGORITHM.md) · [HTTP API](docs/API.md)
- [Research](docs/RESEARCH.md) · [Original specification](docs/DeleteLens_Project_Specification.md) · [Initial plan](docs/IMPLEMENTATION_PLAN.md) · [Concept diagrams](https://www.figma.com/board/ndvdtBORrl3rxwlAgL0YFR)

The specification, plan and conceptual diagrams are historical design references. The authenticated native Windows deployment described here supersedes their demo, unauthenticated and Docker launch instructions.
