# DeleteLens on Vercel

The [production app](https://deletelens.vercel.app) uses the [DeleteLens project](https://vercel.com/rishankreddytpr-2241/deletelens). The cloud app has its own storage. No local owner account, Windows service or tunnel is involved.

## Access boundary

Use Vercel Standard Protection for generated deployment and preview URLs. The production domain allows public registration. DeleteLens checks the account session and workspace ownership on the server. Keep older releases that lack account authentication off the production domain. Before rolling back across the account migration, restore Vercel protection for all deployments.

New passwords must contain 5–20 Unicode code points. Existing longer passphrases still work at login. Passwords use scrypt with an independent salt per account. Session cookies expire after 12 hours. Sign out to revoke the current session.

## Email verification and recovery

DeleteLens sends signup and password reset codes through Gmail SMTP over TLS on port 465. Use a dedicated sender account with [2-Step Verification and a Google App Password](https://support.google.com/accounts/answer/185833). Configure these server-only Production variables in Vercel before deploying the release.

| Variable | Value |
| --- | --- |
| `GMAIL_USER` | Full Gmail or Google Workspace sender address |
| `GMAIL_APP_PASSWORD` | A dedicated 16-character [app password](https://myaccount.google.com/apppasswords). Spaces between groups are optional. Never use your Google login password. |
| `DL_OTP_SECRET` | An independent random 32-byte key encoded as 64 hexadecimal characters |

Keep secrets out of Git and client bundles. Redeploy after configuring the variables. Missing configuration prevents new registrations and password resets. Existing users can still log in. Monitor Gmail sending limits and delivery failures.

Test signup and Forgot password with an inbox you control. A successful code request acknowledges the request before the account lookup. It does not guarantee delivery. Check Gmail and Vercel logs for failures. Do not log codes, request bodies or email addresses. Rotating `DL_OTP_SECRET` invalidates outstanding codes.

Codes expire after ten minutes, allow five attempts and work once for the requested email and purpose. Resending replaces the previous code. A successful password reset ends all sessions and requires a new login. See [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

## Rate limits

Cloud API requests share PostgreSQL counters across function instances. Each minute allows 480 reads and 90 writes per client IP and 360 reads and 60 writes per authenticated account. Authentication has additional limits. Code requests allow one per minute and four per 15 minutes per address, and 15 per 15 minutes per IP. Throttled requests return HTTP 429 and a Retry-After header. The local Windows server uses separate, process-wide read and write counters for its single owner.

Workspaces created before the migration have no account and stay inaccessible until imported. Open [the one-time import page](https://deletelens.vercel.app/?claim=1), create an account or log in, confirm the destination email and enter the code from the private local file `.local/DeleteLens-claim.txt`. Do not commit or share this file. The account that imports these workspaces also receives access to configured read-only sources. Other users can create isolated workspaces. Each account can create up to 50 workspaces.

## Sharing database structures

On Workspaces, select **Share** on a card, review the warning and generate a code. Copy the code before closing the dialog. It allows any signed-in user to import an independent snapshot for 24 hours. Only one code is active per workspace. Replace or revoke it from the same dialog. Revocation stops future imports and leaves existing copies intact.

Select **Import database** in the bottom-right corner and paste a code. Choose a name or use the suggested name. The new workspace contains empty tables with supported column types, nullability, primary and unique keys, and foreign key relationships. Review literal defaults before sharing because they may contain sensitive values. External source defaults are omitted. The import does not copy records, credentials, workspace history, triggers, custom check constraints or general-purpose indexes. The server checks workspace ownership before issuing codes and stores only their digests with the structure snapshot.

## Storage

1. Open [Storage](https://vercel.com/rishankreddytpr-2241/deletelens/stores) and create a dedicated managed PostgreSQL database. The production database deletelens-production uses Neon Free in Singapore, matching the sin1 function region. Check the plan's retention and capacity before relying on it.
2. Connect it only to Production. Keep the default server variable DATABASE_URL or POSTGRES_URL. The role needs permission to create schemas in this dedicated database. Never use the database being analyzed as application storage.
3. Redeploy production after changing variables. The first authenticated GET /api/workspaces creates dl_private and its metadata tables under a transaction lock. An empty array is valid. HTTP 503 requires investigation. Check that the variables are present on that deployment, then check connectivity, TLS and role privileges. Never paste a connection URL into an issue or log.
4. For optional external analysis add a sensitive Production variable named DL_READER_SALES or similar with a distinct TLS PostgreSQL URL. Use a dedicated role with schema USAGE and SELECT only on intended tables, with no ownership, write or elevated role privileges. Redeploy and select SALES in the connection dialog. The cloud UI cannot use a PC's loopback database.

## Release checks

- Build from frontend with Node 24, npm ci and npm run build:cloud. Publish dist-cloud with the api and cloud sources through the protected Vercel project. The Windows build uses npm run build and dist.
- Run npm test and node --test cloud-tests/access.test.mjs. The preview integration suite additionally requires NODE_ENV=test and the isolated 127.0.0.1 port 55481 playground database. Never point tests at cloud storage.
- Verify anonymous requests to / serve the app, /api/session reports authenticated false, and /api/workspaces returns 401. Sign in and confirm the list shows only that account's workspaces. Test signup, session expiry, import and isolation using the disposable database suite.
- In an isolated sandbox create a parent and child linked by CASCADE. Insert one row each. Preview the parent and expect two deletes. Compare against RESTRICT and expect a blocker. Reopen history after refreshing and verify both actual rows remain. Keep sensitive records out of smoke checks.
- Confirm managed backup retention and test a restore into a separate database before storing irreplaceable information. Reports may contain row identifiers. Restore the entire database to keep metadata and sandbox schemas consistent. For a code regression roll back to a known compatible protected deployment, then repeat access and persistence checks.

## Limits

The cloud implementation uses a Vercel Function with a 90-second limit and bounded analysis. A terminated invocation may leave a report interrupted. Retry with a smaller selection. Treat partial or uncertain results as incomplete. Preview does not execute deletes on connected databases. Local Windows backups do not include cloud data.

## Sandbox data entry

Open a sandbox. Choose **Create table** to define columns with a type, keys, constraints and an optional literal default. For an existing table, **Add records** handles both single rows and bulk entry.

Paste tab-separated cells from a spreadsheet into the first destination cell. Omit header rows. The paste begins at the selected cell and grows the grid downwards. Use one line per record with no embedded tabs or line breaks. A blank cell uses the column default, and \N inserts SQL NULL. Completely empty rows are ignored. Use SQL for literal empty strings.

**SQL editor** runs the whole script with Ctrl+Enter or Command+Enter. Templates append to the editor, so clear completed writes before running another query. The supported subset includes CREATE TABLE with a primary key and optional foreign keys, multi-row INSERT INTO ... VALUES and SELECT with an optional equality filter, one sort column and a limit. Identifiers without double quotes fold to lowercase. Put text values in single quotes and double any embedded apostrophes. Schema-qualified names, expressions and joins are unsupported. Unquoted references resolve to a unique case-insensitive match. Use double quotes for exact case. The server reconstructs statements from recognized operations and validates columns against the current sandbox.

Each batch commits together or rolls back on a statement error. The limits are 20 statements, 500 inserted rows, 64,000 SQL characters, 512 KiB per request and 100 rows per SELECT (50 by default). These tools are available in the Vercel sandbox. Connected workspaces stay read-only.

## Preview SQL changes

In the sandbox SQL editor, run a single UPDATE with literal assignments, DELETE FROM, or TRUNCATE TABLE with optional CASCADE. UPDATE and DELETE support an optional WHERE column = literal. Without WHERE they target every row. The editor opens Impact automatically. Red arrows trace the target, changed foreign-key relationships and blockers. Select a table for before and after values. Edit query returns to the original SQL.

These statements only run on temporary copies inside a savepoint. The preview reads the linked component at a consistent snapshot, recreates its keys and referential actions, compares the results by stable row identifiers and discards the copies. Limits include 50 linked tables, 5,000 total rows across those tables, 16 MB of combined snapshot data and up to 50 example changes per table. The SQL preview is a session view, separate from saved deletion simulation history. Re-run it after changing the schema or records.

## Changing an existing schema

On the Records or Schema tab of a Vercel sandbox select **Edit structure**. Choose the table, choose one change and select **Review change**. DeleteLens tests the change inside a PostgreSQL transaction and rolls the review back. Editing a field clears that review. Only **Apply change** saves the operation. The editor validates the current schema fingerprint again during the save. A conflicting edit requires a new review after syncing.

Use the editor to rename tables and columns, add or remove columns, change types, defaults and nullability, replace a primary key, modify foreign key actions, remove a relationship or remove a table. Use **Add relationship** for a new foreign key. Select the referencing table when changing rules. A typed name is required for removals, primary key replacement and type conversion. Conversions can lose precision. Removal permanently discards the selected data. There is no automatic cascading removal of other tables. Review and apply can briefly lock a table while PostgreSQL validates it.

Use **Sync schema** in the sidebar to fetch the latest PostgreSQL catalog and see changes since the current view loaded. Sync refreshes table definitions and relationship metadata. It does not copy data or migrate an external database into a sandbox. Connected sources stay read-only. Re-run impact previews after changes.

## Native workspace engines

New workspaces use their selected engine. Existing PostgreSQL and compatibility workspaces keep their data and routing. A structure imported with a share code retains its source mode, without the source rows.

- SQLite requires Node 24 and a private Vercel Blob store connected to Production. The SDK reads the project storage credentials. Each saved revision is a SQLite database file under `sqlite/`. Working files live in a per-request temporary directory. The maximum file size is 8 MiB.
- MySQL requires a dedicated writable MySQL 8 server and database. Set the sensitive Production variable `DL_MYSQL_URL` to `mysql://USER:PASSWORD@HOST:3306/DATABASE` with URL-encoded credentials. Use a dedicated account on an empty database with SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX and REFERENCES privileges confined to that database. Use a trusted server certificate matching the host. Production connections verify TLS. If the provider uses a private certificate authority, set DL_MYSQL_CA_PEM in Production to the full PEM CA certificate or bundle from the provider console, including the BEGIN CERTIFICATE and END CERTIFICATE lines. Never supply a private key. Redeploy after connecting storage. Keep the same database and store across deployments.
- The workspace selector checks server configuration. Create a workspace and run **SQL editor → Engine version → Run SQL** to verify connectivity. MySQL and SQLite never fall back to PostgreSQL. Unsupported SQL is rejected. Live connections to arbitrary user-supplied servers and file uploads are outside this workflow.
- Native workspaces support 50 tables, 100 relationships and 100 columns per table. SQL impact previews support 5,000 records and 16 MB across the workspace. Each write builds a new generation and switches the workspace pointer after success. Plan capacity for multiple copies. MySQL physical names are generated per version. Both engines use a private row token to track primary-key changes. Keep direct access to engine storage restricted to the application.
- Account and workspace ownership, schema metadata, shared structures and reports stay in PostgreSQL. Back up metadata and native storage together. Replaced and deleted generations enter `dl_private.native_gc` for cleanup after commit. Failed cleanup retries on later retirements. Monitor that queue and reconcile orphaned files or tables after interrupted requests before removing anything.
- Native integration tests in `cloud-tests/native.test.mjs` require an isolated PostgreSQL playground on loopback port 55481, a disposable MySQL instance on loopback port 55306, `NODE_ENV=test`, `DL_MYSQL_URL` for that test server, and `DL_TEST_SQLITE_DIR` pointing at a private temporary directory. Never target a production database.
