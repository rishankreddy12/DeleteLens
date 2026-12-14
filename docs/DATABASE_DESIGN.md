# Database design

## Metadata database

Flyway creates workspaces, history and audit_events in deletelens. The workspaces table holds a UUID, display name, mode, endpoint, reader username and creation timestamp. A history row belongs to one workspace and has a UUID, kind, creation time and JSONB body. The workspace and creation time form the history index.

REPORT bodies contain a timestamp, model version, schema fingerprint, selection, virtual overrides, effects, edges, warnings and blockers. SCENARIO bodies hold the name and replay request. This denormalized representation keeps each report immutable. The diagram shows logical records inside JSON rather than additional physical tables. Connection passwords stay in the authenticated HTTP session. A restart requires unlocking external workspaces.

## Sandbox database

The playground database hosts one schema per sandbox. The identifier uses a w prefix and the workspace UUID without hyphens. A same-named NOLOGIN role owns each schema. Operations set the transaction-local role before reading or writing. Provisioning and editor operations run separately from analysis. Only structured editor operations are exposed. A restricted function provisions generated workspace roles.

All user-created schemas start empty. SQL fixtures are included only in test resources.

## Connected PostgreSQL

PostgreSQL 18 relation and constraint OIDs identify catalog objects inside a workspace. Rows use their full ordered primary key. A refreshed fingerprint detects known schema drift. A historical report cannot be assumed current after data changes or database recreation.
