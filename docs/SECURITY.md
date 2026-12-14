# Security boundary

This build is restricted to a single Windows profile and a single application owner. The server accepts IPv4 loopback requests with a matching numeric host and port. Cross-site browser requests are rejected. There is no network deployment, remote database access, public registration or account sharing.

## Sign-in

Windows DPAPI protects randomly generated application and PostgreSQL credentials under the installing Windows account. The owner password window requires this same account. Spring Security checks the application password against a bcrypt hash. The session cookie is HttpOnly and SameSite Strict. Requests that change state require a CSRF token. Successful authentication rotates the session ID. Inactivity timeout is 15 minutes. A new session supersedes the previous one. The owner can sign out or forget a particular connection password.

The server uses HTTP on 127.0.0.1. HTTP cookies are scoped to the host, not the port. Only run trusted software and local services under this Windows profile. There is no protection from a compromised Windows account, local administrator, malware or a hostile local HTTP service. Do not tunnel, bind publicly or run behind a proxy. DPAPI protects saved credentials, not PostgreSQL data files, exports, process memory or backups. Use Windows device encryption and protect the Windows session. Changing or losing the Windows profile can make DPAPI files unusable.

## PostgreSQL

The initialization script uses the cluster administrator to provision restricted roles and exits the administrative context before Java starts. The web process gets application, migration and sandbox credentials. The runtime metadata role has limited grants. An append-only audit table records creation, renaming and report lifecycle events. Administrators retain control of the database and the audit trail. The sandbox login has no direct role creation privilege. A narrowly scoped database function creates generated workspace roles and schemas. The backend switches to the appropriate role within each transaction.

Connected workspaces require PostgreSQL 18, schema USAGE and SELECT on every relevant table. A login with write or administrative privileges is rejected. Inspect inherited permissions, extension behavior, row security policies and visibility before connecting. Run only against trusted local targets. A preview opens a read-only repeatable-read snapshot and uses key and relationship columns. Table browsing can display all readable columns. External passwords reside in the current HTTP session. An already running request can keep its credential until it finishes.

## Prediction scope

Only declared references are discoverable. Triggers, custom rules, deferred interactions, unsupported column types, partitioning, row-level security and restricted visibility can prevent a complete answer. Reports store key values and modeled changes, which can contain private data. History and backups have no automatic expiration. An unchanged schema cannot prove stored data remains current.

