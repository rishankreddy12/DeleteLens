# Architecture

[Editable FigJam board](https://www.figma.com/board/ndvdtBORrl3rxwlAgL0YFR) · [Seven local diagrams](DIAGRAMS.md)

The compiled React application and Spring MVC endpoints share an origin. The packaged Spring server hosts all authentication, static files and API requests on the same loopback origin. TanStack Query manages remote reads, Zustand holds notifications and React state tracks active workspace, selection and comparison. The explorer uses a native table. ELK computes a directed layout on demand. React Flow handles inspection, zoom, pan and minimaps.

## Runtime boundaries

| Layer | Responsibilities |
|---|---|
| LocalAccess | Loopback and origin checks, request limits and sign-in throttling |
| SecurityConfig | Authenticated single-owner session, CSRF, session rotation and security headers |
| DeleteLens | HTTP controller, workspace-scoped history, two concurrent virtual-thread jobs per workspace |
| Database | Workspace creation, reader verification, isolated role provisioning and structured editor operations |
| Catalog | Catalog-to-model mapping, identifier validation, typed parameters and browsing |
| Analyzer | Batch traversal, dependency evidence, update reconciliation and coverage assessment |
| Application PostgreSQL | Flyway migrations, metadata and JSONB report snapshots through JdbcTemplate and HikariCP |

Each analysis pins an independent target connection. A comparison uses two analyzer instances over one catalog and transaction. A RUNNING history entry precedes each analysis. The final payload is written through a restricted transition function. Restart recovery marks unfinished previews INTERRUPTED. No distributed transaction spans sandbox provisioning and metadata registration. A failure after provisioning can leave an orphan schema for administrator review.

The application serves one trusted local operator. Workspace UUIDs provide routing and query scoping. Spring Security authenticates the single Windows installation owner.
