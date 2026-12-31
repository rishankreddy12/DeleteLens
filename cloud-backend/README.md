# DeleteLens cloud service

This is the Spring Boot 3.5 service for the existing cloud API. The Windows owner service in [backend](../backend) has different access rules and must stay local. The service targets existing DeleteLens cloud storage. Never provision a replacement production database during cutover.

## Execution path

1. [Vercel](../frontend/api/index.js) checks the original project, origin, request headers and body size. With DL_API_BACKEND set to spring, [the gateway](../frontend/cloud/spring.mjs) forwards only the relevant headers, session cookie and request. Requests keep their original /api paths. Failed writes are never replayed against another backend.
2. [ApiController](src/main/java/com/deletelens/cloud/ApiController.java) checks the gateway secret and original browser origin, enforces request limits, resolves ownership, routes workspaces and schedules previews. Its history and cancellation operations use the existing PostgreSQL state machine.
3. [Accounts](src/main/java/com/deletelens/cloud/Accounts.java) handles scrypt, 12-hour sessions, signup, Gmail verification, password recovery, legacy ownership, throttling and account removal. Preserve the existing OTP secret and cookie domain. Both versions can verify the other's passwords.
4. [Db](src/main/java/com/deletelens/cloud/Db.java) owns pooled PostgreSQL JDBC connections, transaction isolation, the reader-role check, parameter binding and conversion of JSON and array results. [NativeStorage](src/main/java/com/deletelens/cloud/NativeStorage.java) manages MySQL JDBC sessions and SQLite files in private Blob storage. It keeps the original revision names. An edited native database replaces the active pointer only after staging succeeds.
5. [WorkspaceEngine](src/main/java/com/deletelens/cloud/WorkspaceEngine.java) loads [shared domain operations](engine/operations.mjs) in a request-local GraalJS context. The existing JavaScript worksheet parser, schema operations, graph traversal, sharing and preview logic run in the JVM. [The bridge](engine/bridge.mjs) maps their database calls to the Java adapters. There is no Node process in the container. This is a mixed-language implementation. The browser's guest analyzer still runs locally.
6. [Maven](pom.xml) invokes [the bundle step](build-engine.mjs) using the frontend's locked dependencies and packages the resulting engine alongside Java classes. The container receives the JAR only.

## Build and verify

Run in PowerShell from the repository root with Java 21, Maven, Node 24 and Docker Desktop. Install frontend dependencies with `npm.cmd --prefix frontend ci` on a fresh checkout. The integration script expects local postgres:16-alpine and mysql:8.4 images and free loopback ports 55481, 55306 and 18189.

```powershell
mvn.cmd -B -ntp -f cloud-backend/pom.xml clean package
powershell.exe -NoProfile -File cloud-backend/tests/verify.ps1
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build:cloud
docker build -t deletelens-cloud:local cloud-backend
```

The [integration runner](tests/verify.ps1) starts disposable databases and a real Spring server, then sends the existing preview and native suites through HTTP. The additional tests cover session compatibility, reset and code replay, gateway forwarding, sharing, account isolation and cross-version data access. Test credentials are random and local. These tests use a local SQLite directory and seeded OTP proofs. They do not send real mail or contact the private Blob store. The [bootstrap SQL](src/main/resources/bootstrap.sql) is for a new empty test database only. The JAR performs no automatic production DDL migration.

## Render Free deployment

The [Render image](Render.Dockerfile) builds the rules and JAR directly from the repository root. It runs as a non-root user and caps the Java heap at 270 MiB. Password hashing uses one slot at a time to preserve the existing scrypt parameters within the free memory limit. The browser keeps the same origin, routes, cookies and React components.

Use the existing [Render service](https://dashboard.render.com/web/srv-dcqjlehksfps739d61og) in Singapore. Automatic deployment is off. The [blueprint](../render.yaml) describes the service for reference. Applying it separately could create a duplicate. The original Windows and Cloud Run configurations are independent.

| Setting | Where it belongs | Purpose |
| --- | --- | --- |
| DATABASE_URL | Render | Use the pooled Neon URL for the existing production database with its original user, password and database name. |
| DL_MYSQL_URL and DL_MYSQL_CA_PEM | Render | Reuse the existing MySQL URL and provider CA. Hostname verification remains enabled. |
| BLOB_READ_WRITE_TOKEN | Render | Use the same private store containing the SQLite revisions. |
| DL_GATEWAY_KEY | Render and Vercel Production | Generate a shared random key of at least 32 bytes. Keep it out of browser bundles and logs. |
| DL_OTP_DELIVERY | Render | The image defaults to vercel. Render Free blocks SMTP. Spring uses the private HTTPS relay to request or verify an email code. Spring consumes the verified nonce inside the database transaction. |
| GMAIL_USER, GMAIL_APP_PASSWORD and DL_OTP_SECRET | Vercel Production | Retain the existing mail account and proof secret. |
| DL_SPRING_ORIGIN | Vercel Production | Use the exact HTTPS onrender.com service origin without a trailing slash. |
| DL_API_BACKEND | Vercel Production | Leave unset until verification. Setting it to spring and deploying activates the new API. |

Run these checks from the repository root after packaging the JAR.

```powershell
docker build -f cloud-backend/Render.Dockerfile -t deletelens-spring:render .
powershell.exe -NoProfile -File cloud-backend/tests/verify.ps1 -Render
powershell.exe -NoProfile -File cloud-backend/tests/verify.ps1 -Relay
```

The first suite runs the Linux image with a 512 MiB cap. The second exercises email issuance, verification and replay rejection through the original Vercel handler on loopback with a mock mailbox. Neither suite needs production credentials.

The public /healthz path checks process liveness. An awaiting_configuration response means the API refuses database requests. The protected /readyz path checks the metadata tables. Engine flags indicate configuration only. Verify a real connection to each provider, an existing workspace, a non-mutating preview, and real email delivery before switching traffic. Confirm recoverable backups first. Preserve the last working deployment for rollback. Render Free may sleep after 15 minutes of inactivity and a cold start can exceed the browser timeout. Never automatically replay a timed-out write.

### Render Free wake-up

The Vercel gateway starts a health check on demand. A cookie-free session request still uses the shared PostgreSQL read limit, then returns the guest session while the check runs in the background. Each Vercel instance shares one pending check and remembers successful readiness for 60 seconds. There is no scheduled ping.

Only the public GET / on Render is retried. It shares the liveness handler with /healthz. An HTML response is never accepted as a healthy instance. Spring Boot is the primary backend. If the probe is still pending after 1.2 seconds, the existing Vercel Node handler serves that request with its normal authentication, rate limits and ownership checks. Both runtimes use the same sessions and databases. Production standby skips schema bootstrap. The probe can continue for up to 100 seconds in the background. The next request after readiness goes to Spring. Server-Timing identifies the guest, standby or spring path.

The gateway decides before dispatch and never replays a request after sending it to Spring, including after a timeout, disconnect or application error. A configuration error fails closed. Cloud requests have a 95-second client timeout covering the readiness decision and the 85-second upstream timeout. No account payloads or query results are shared between requests.

The Render image builds a Java class archive without production credentials. GraalJS initializes on the first operation that uses workspace rules. Verify changes with `node --test cloud-backend/tests/gateway.test.mjs` and the isolated container tests above. To measure a real cold start, leave the service idle for at least 15 minutes and request /api/workspaces without a cookie through Vercel. Expect a JSON 401 after startup. A cookie-free /api/session alone tests the guest path only.

## Alternative Cloud Run release sequence

1. Use a dedicated [Google Cloud project](https://console.cloud.google.com/projectcreate) with [billing](https://console.cloud.google.com/billing/projects) and [Google Cloud CLI](https://docs.cloud.google.com/sdk/docs/install-sdk) authentication. Enable Cloud Run, Cloud Build, Artifact Registry and Secret Manager. Use a dedicated runtime service account with access only to the required secret versions. The deployment identity also needs permission to deploy from source and attach the runtime account.
2. Prepare a verified backup or recovery point for PostgreSQL, MySQL and the specific private SQLite revisions referenced by native_state. Keep a consistent inventory across all three stores. Do not restore only the metadata pointer if its backing revision is gone. Do not expose credentials, OTPs or user records in logs.
3. In [Secret Manager](https://console.cloud.google.com/security/secret-manager) provision the existing DATABASE_URL, GMAIL_USER, GMAIL_APP_PASSWORD, DL_OTP_SECRET, DL_MYSQL_URL, DL_MYSQL_CA_PEM and BLOB_READ_WRITE_TOKEN. Copy any configured DL_READER_* entries. Use the same stores and original credentials for continuity. Use a new random DL_GATEWAY_KEY of at least 32 bytes, shared only between the gateway and service. Keep all values server-side. Missing keys may need to be supplied through the provider consoles. The Vercel project lists secret names but sensitive values may be inaccessible.
4. Run [deploy.ps1](deploy.ps1) with the target project, runtime identity and a PowerShell hashtable of secret names mapped to numeric versions. Review [Cloud Run pricing](https://cloud.google.com/run/pricing) first. The script uses Singapore, a 2 GiB memory limit and instance-based billing for background preview and mail work. It verifies the upload list, stages the Cloud Run service and leaves Vercel unchanged. The service is network reachable. The API checks a gateway key and a normal application session. The public health endpoint checks process liveness only.
5. Before routing production, test an isolated staging deployment and copy of the data with the same engine types. Verify TLS hostnames, the provider CA and MySQL version, private Blob read/write/delete on disposable revisions, OTP delivery, session continuity, ownership denial, interrupted jobs, graph pagination, read-only external sources and rollback. Compare row counts, existing history, schema fingerprints, share codes and version pointers. Keep real user data private. Monitor latency, memory, error rates and connection budgets.
6. For cutover, deploy the verified Spring service with production secret versions. Check the production inventory read-only and wait for running previews to finish. Set DL_SPRING_ORIGIN to the HTTPS run.app origin without a trailing slash, store DL_GATEWAY_KEY as a sensitive value, set DL_API_BACKEND=spring in Vercel Production and deploy the same verified frontend revision. Verify login, browsing and a non-mutating preview from the original URL. Test writes only in a dedicated test workspace.
7. If verification fails, restore the previous Vercel deployment or unset DL_API_BACKEND and redeploy. Do not replay ambiguous writes. Check revision pointers and active jobs before resuming edits. Routing rollback does not undo data changes.
