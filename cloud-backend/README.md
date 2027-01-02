# DeleteLens cloud service

This is the Spring Boot 3.5 service for the existing cloud API. The Windows owner service in [backend](../backend) has different access rules and must stay local. The service targets existing DeleteLens cloud storage. Never provision a replacement production database during cutover.

## Execution path

1. [Vercel routing](../frontend/vercel.json) serves static React files and proxies same-origin `/api/*` directly to Spring. The edge overwrites `X-DL-Gateway` and the IP marker. The secret is available only on production deployments. Preview deployments can check `/api/health` but cannot open production sessions. There is no Vercel Function or runtime Node.js dependency.
2. [ApiController](src/main/java/com/deletelens/cloud/ApiController.java) checks the gateway secret and original browser origin, enforces request limits, resolves ownership, routes workspaces and schedules previews. Its history and cancellation operations use the existing PostgreSQL state machine.
3. [Accounts](src/main/java/com/deletelens/cloud/Accounts.java) handles scrypt, 12-hour sessions, signup, Gmail verification, password recovery, legacy ownership, throttling and account removal. Preserve the existing OTP secret and cookie domain. [GmailDelivery](src/main/java/com/deletelens/cloud/GmailDelivery.java) sends MIME mail directly through authenticated Gmail SMTP or the Gmail HTTPS API.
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

For the SMTP signup and recovery suite, run `powershell.exe -NoProfile -File cloud-backend/tests/verify.ps1 -Smtp`. This starts a TLS-only mail fixture with a one-day loopback certificate trusted only by the test JVM. Run it separately from the container tests. The default local run uses a mock Gmail HTTPS API.

The [integration runner](tests/verify.ps1) starts disposable databases and a real Spring server, then sends the existing preview and native suites through HTTP. The additional tests cover session compatibility, reset and code replay, gateway authentication, sharing, account isolation and legacy workspace data. Test credentials are random and local. These tests use a local SQLite directory and a loopback mail fixture on port 18190. They do not send real mail or contact the private Blob store. The [bootstrap SQL](src/main/resources/bootstrap.sql) is for a new empty test database only. The JAR performs no automatic production DDL migration.

## Uppcoder Spark candidate

The release uses Java 21 on Linux. The build and tests use Node locally. Keep Render and the existing Vercel release available until all hosted checks pass.

1. Confirm a hard zero-cost limit and idle policy in [Spark billing](https://portal.uppcoder.com/pricing). Check the daily CPU and monthly transfer limits, including what happens at exhaustion. [Terms sections 6.12 and 16.5](https://portal.uppcoder.com/terms) allow charges or suspension and removal of inactive free apps. Stop if free operation is uncertain.
2. Run the Maven build above from a clean, committed backend, then run these commands from the repository root. The local Linux test uses one CPU, a 1 GiB memory limit and [the release JVM options](uppcoder/jvm.options). It checks an existing session, three engines and a 301-row simulation across a restart. The CPU measurement includes creating workspaces. Measure again on the actual provider.

```powershell
docker build -t deletelens-spring:spark cloud-backend
if ($LASTEXITCODE) { throw 'Image build failed' }
$digest = docker run --rm --network none --entrypoint sha256sum deletelens-spring:spark /app/service.jar
if ($LASTEXITCODE) { throw 'Image verification failed' }
& ./cloud-backend/tests/verify.ps1 -Spark -Browser
if ($LASTEXITCODE) { throw 'Verification failed' }
& ./cloud-backend/package-uppcoder.ps1 -VerifiedSha256 ($digest -split ' ')[0]
```

3. Extract the resulting ZIP from `cloud-backend/target` into a private application directory outside the public web root. Use a non-root account with temporary storage and `sha256sum`. Set the assigned port in `PORT` or `APP_PORT` (default 8080). Launch via `sh start.sh`. Never set `DL_INTEGRATION_TEST` or `DL_TEST_SQLITE_DIR` on the host.
4. Before launch, configure the credentials in the table below in private server settings. For staging, use separate test stores, independent OTP and gateway keys, a dedicated Vercel preview origin and a real authorized Gmail sender. Only initialize an empty disposable PostgreSQL database with bootstrap SQL. Set the following additional variables from independently verified deployment records.

| Setting | Value |
| --- | --- |
| DL_DEPLOYMENT | `staging` during evaluation. Use `production` only for the approved switch. |
| DL_ORIGIN | Exact HTTPS frontend origin without a trailing slash. The public DeleteLens origin is rejected in staging. |
| DL_POSTGRES_TARGET | Expected pooled host, port and database, such as `test.example.org:5432/playground`. |
| DL_MYSQL_TARGET | Expected MySQL host, port and database, such as `mysql.example.org:3306/playground`. |
| DL_BLOB_STORE_ID | Expected private Blob store ID, excluding the token and hostname. |

5. Check process health at `/healthz` and database availability on demand at `/api/health`. Create test workspaces for each engine and save simulation history. Query `/readyz?deep=true` directly from a trusted operator client with the secret `X-DL-Gateway` header. Missing authorization returns 403. Require 200, `verified` and all three flags true. An empty staging database will fail. This samples PostgreSQL metadata and schema presence, checks a MySQL connection and reads one SQLite header or checks store access. Verify every workspace and native revision separately.
6. Route only an isolated preview to the candidate HTTPS host. Preserve the original proxy header transforms. Use a preview-only key. Check OTP delivery and redemption, access controls, deep links, SQL, sharing, previews, history, cancellation and recovery from 503s. Leave it idle overnight with no keep-alive. Compare process uptime, latency, CPU, transfer and Neon reconnection after idle.
7. Before switching, test restoring backups in isolation. Drain writes and jobs. Compare private inventories of account and workspace counts, schema fingerprints, rows, native revisions and history. Keep the same production domain, proof key, database targets and session cookies. Check the inventory again after switching. On failure stop affected writes, restore the previous Vercel route and test Render and mail. Preserve newer valid writes.

## Render Free deployment

The [Render image](Render.Dockerfile) builds the rules and JAR directly from the repository root. It runs as a non-root user and caps the Java heap at 270 MiB. Password hashing uses one slot at a time to preserve the existing scrypt parameters within the free memory limit. The browser keeps the same origin, routes, cookies and React components.

Use the existing [Render service](https://dashboard.render.com/web/srv-dcqjlehksfps739d61og) in Singapore. Automatic deployment is off. The [blueprint](../render.yaml) describes the service for reference. Applying it separately could create a duplicate. The original Windows and Cloud Run configurations are independent.

| Setting | Where it belongs | Purpose |
| --- | --- | --- |
| DATABASE_URL | Render | Use the pooled Neon URL for the existing production database with its original user, password and database name. |
| DL_MYSQL_URL and DL_MYSQL_CA_PEM | Render | Reuse the existing MySQL URL and provider CA. Hostname verification remains enabled. |
| BLOB_READ_WRITE_TOKEN | Render | Use the same private store containing the SQLite revisions. |
| DL_GATEWAY_KEY | Render and Vercel Production | Generate a shared random key of at least 32 bytes. Keep it out of browser bundles and logs. |
| GMAIL_USER, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN | Render | The Gmail sender and a Google Desktop client authorized with the gmail.send scope. |
| DL_OTP_SECRET | Render | Keep the original proof key if available. Otherwise generate an independent random secret of at least 32 bytes and allow outstanding codes to expire before switching. |

### Direct Gmail SMTP for Uppcoder

Use managed private settings for the Spring service when available. Keep the new credentials out of the frontend, deployment template and Git Credentials field.

| Variable | Value |
| --- | --- |
| `DL_MAIL_TRANSPORT` | `smtp` |
| `GMAIL_USER` | Full sender address |
| `GMAIL_APP_PASSWORD` | A dedicated [Google app password](https://myaccount.google.com/apppasswords) for this deployment. Spaces between groups are accepted. Keep the existing sender credential active for rollback. |
| `GMAIL_SMTP_PORT` | Optional. Default `465` uses implicit TLS. Set `587` only if the host allows that port and Gmail STARTTLS is available. |
| `DL_OTP_SECRET` | Independent code proof key. See the deployment table for cutover. |

No OAuth client, Gmail API enablement or Google Cloud billing setup is needed for this transport. Google requires [two-step verification and an eligible account](https://support.google.com/accounts/answer/185833). A dedicated sender mailbox limits exposure because app passwords have broader access than send-only OAuth. Never use an account password. Do not put credentials in Git, a ZIP, a command line or a support message.

Before putting credentials on a host, verify the [Gmail SMTP endpoint](https://developers.google.com/workspace/gmail/imap/imap-smtp) is reachable from that host. With OpenSSL, use `openssl s_client -connect smtp.gmail.com:465 -servername smtp.gmail.com -verify_hostname smtp.gmail.com -verify_return_error -brief </dev/null`. For port 587 add `-starttls smtp` and change the port. Check the certificate result, then test signup and reset using an authorized mailbox in staging. Never retry a possibly delivered message through a different transport. The application invalidates rejected codes.

#### Private terminal setup when no managed secret field is available

Use this only after confirming the provider's billing limits, SMTP connectivity, and a private persistent home directory outside the repository and public web root. The server user and anyone with equivalent access can read the stored file. Prefer managed secrets when available.

1. In the staging stack, open the Spring Boot component's **Terminal**. Use the same non-root user and home directory that will run the service. Change to the directory where the verified release ZIP was extracted.
2. Run `sha256sum -c SHA256SUMS`. Compare the release ZIP's hash with the separately recorded release hash before trusting the package.
3. Run `bash configure-mail.sh staging`. Enter the sender address. Paste the 16-character app password only at the hidden prompt. Do not include it in a command. If the terminal is shared or records input, stop and use a managed secret.
4. Once the other staging settings are ready, launch with `DL_DEPLOYMENT=staging` and `sh start.sh`. Confirm real signup and reset delivery. A preconfigured `GMAIL_APP_PASSWORD` takes precedence over the file. A conflicting sender or an unsafe file stops startup.

The helper stores the address and password as plaintext in `~/.deletelens/staging.smtp` with owner-only permissions (directory 700, file 600). The launcher reads data without executing it. Re-run the helper to rotate the credential and restart the service. Production requires a separate setup with `production` in place of `staging`. A replacement container may require re-entry. Never put the file into the release archive.

### Optional Gmail API transport

The existing HTTPS configuration remains available with `DL_MAIL_TRANSPORT=gmail-api` (default). Use this on hosts that block outbound SMTP. Only this transport needs the following OAuth setup.

1. Enable [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) in a DeleteLens project. Configure the [OAuth audience](https://console.cloud.google.com/auth/audience) for the sender. External apps in Testing receive [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration) for this scope. Arrange production status before long-term use.
2. Create a [Desktop app client](https://console.cloud.google.com/auth/clients). Save the downloaded file outside the repository as `Downloads/deletelens-gmail.json`.
3. Run the following on Windows with the intended Gmail sender. Sign in and approve the send-only scope yourself. The helper checks state, uses PKCE and a loopback callback, and stores the resulting settings encrypted with Windows DPAPI under `%LOCALAPPDATA%\DeleteLens\gmail.dpapi`. It never uploads settings to Render.

```powershell
./cloud-backend/authorize-gmail.ps1 -Sender 'your-sender@gmail.com'
```

4. Transfer the four mail settings and the proof secret into the [existing Render service](https://dashboard.render.com/web/srv-dcqjlehksfps739d61og/env) using secure environment settings. Do not put them in git, a frontend variable, or a chat. The Render build refuses to start against production storage with missing mail settings. Rotate revoked tokens by repeating consent. [Render Free blocks SMTP ports](https://render.com/docs/free).

### Release checks

```powershell
docker build -f cloud-backend/Render.Dockerfile -t deletelens-spring:render .
powershell.exe -NoProfile -File cloud-backend/tests/verify.ps1 -Render -Browser
```

The Linux suite caps memory at 512 MiB and uses disposable PostgreSQL, MySQL and SQLite databases. Run the non-container suite as well for the loopback Gmail protocol tests. The optional worksheet test requires a compiled cloud frontend and Chrome.

1. Preserve the current Vercel and Render deployment IDs and confirm recovery points for all data stores. No database import, schema reset or password rotation is part of the switch. Keep the existing database URLs, blob store, gateway key, cookie domain and origin. Leave the previous Vercel environment intact for rollback until verification is complete.
2. Deploy the tested commit on Render first. Check process liveness at `/healthz`, database availability at `/api/health` and authenticated metadata at `/readyz`. Test delivery to an authorized mailbox, including receipt and verification, before changing the Vercel alias. Verify existing workspaces and a read-only preview on each engine.
3. Deploy the static frontend with the production gateway secret. Check `/api/session`, signed-out rejection, login, cookie persistence, deep links, history, OTP and an existing workspace through the public domain. Restore both previous revisions if a check fails. Retire obsolete Vercel credentials once rollback is no longer required.

### Sleeping instances

[The browser transport](../frontend/src/cloudTransport.ts) shares a readiness check on demand. It handles startup HTML, gateway failures and temporary network loss, backs off to eight seconds, and stops waiting after five minutes. A successful read establishes recent readiness. A write after inactivity waits for a health check before sending. An interrupted write is never replayed. Session errors, rate limits and validation responses remain visible. There is no background keep-alive or scheduled database query. The health handler coalesces probes across tabs and returns only a status. A prolonged outage still reaches the existing retry UI.
