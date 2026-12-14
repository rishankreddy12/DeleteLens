# HTTP API

Authenticate at [the local owner sign-in](http://127.0.0.1:18079/login.html). API endpoints require the current owner session. For authenticated POST requests fetch /session/token and send the token field in X-CSRF-TOKEN. The application does this automatically.

All endpoints use the /api prefix. For POST bodies use application/json. Workspace IDs are UUIDs. Table and relationship IDs are strings returned by the schema endpoint. Values in the row explorer are textual PostgreSQL values or JSON null, preserving large integer identifiers.

| Method and resource | Purpose |
|---|---|
| GET /workspaces | List local workspaces and lock state |
| POST /workspaces | Create from mode SANDBOX and a name for an empty workspace or mode CONNECTED and connection fields |
| POST /connections/test | Verify reader login using host, port, db, username, password and CONNECTED mode |
| POST /workspaces/{id}/settings | Rename a workspace with a name field |
| POST /workspaces/{id}/lock | Forget the current reader password |
| POST /workspaces/{id}/unlock | Supply password after a restart |
| GET /workspaces/{id}/schema | Fetch tables, mappings and fingerprint |
| POST /workspaces/{id}/schema/refresh | Re-read the catalog |
| GET /workspaces/{id}/tables/{tid}/rows | Query offset, limit (1–100) and filter |
| POST /workspaces/{id}/tables | Create named columns with type, pk, required, unique and initial |
| POST /workspaces/{id}/relationships | Map child and parent IDs, from and to arrays, action, onUpdate and deferred |
| POST /workspaces/{id}/tables/{tid}/rows | Insert a column-value object in a sandbox |
| POST /workspaces/{id}/simulations or /comparisons | Queue a preview, returning an id |
| GET /workspaces/{id}/simulations | Latest 100 reports and scenarios |
| GET /simulations/{job}?workspace={id} | RUNNING, DONE, STALE, CANCELLED, INTERRUPTED or FAILED result, or saved scenario |
| GET /simulations/{job}/graph?workspace={id} | Page edges and effects separately using the same offset and limit. Select variant baseline or alternative |
| POST /simulations/{job}/cancel?workspace={id} | Interrupt a running job |
| POST /workspaces/{id}/scenarios | Store a name and request |

Example request with illustrative catalog IDs. Replace IDs and fingerprint with the values from the current schema. Use an empty overrides object for a plain preview.

```json
{"operation":"DELETE","tableId":"16391","keys":[{"id":"101"}],"fingerprint":"current-fingerprint","overrides":{"16429":"RESTRICT"}}
```

A completed comparison includes baseline and alternative reports. The state describes job execution and each report status describes prediction confidence. If baseline analysis is interrupted, an alternative may be absent. Refresh the schema before resubmitting stale requests.
