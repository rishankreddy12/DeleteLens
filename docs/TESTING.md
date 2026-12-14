# Windows release verification

## Reproduce

1. Run `./scripts/test.ps1` for the PostgreSQL 18 differential suite and Vitest. The verification cluster is separate from the owner installation.
2. With the app stopped, run `./scripts/build.ps1`. Start the resulting package with `./scripts/start.ps1 -Testing` in a separate console.
3. Run `./scripts/test.ps1 -Browser` with Google Chrome installed. The tests retrieve only the verification password, connect on 18089 and create isolated data.
4. Run `./scripts/backup.ps1 -Testing` and `./scripts/restore-check.ps1 -Testing` for an isolated physical recovery drill.

## Results

| Check | Observed outcome |
|---|---|
| JUnit on PostgreSQL 18 | 9 passed, 0 failed |
| Vitest | 3 passed, 0 failed |
| Headless Chrome on the authenticated package | 3 passed, 0 failed |
| Owner sign-in smoke check | Authenticated workspace request returned 200 and an empty list. After logout the same request returned 401. |
| Binding checks | Only 127.0.0.1 on ports 18079 and 55480 |
| Physical backup restore drill | Manifest verified. New PostgreSQL copy returned two test workspaces, two reports and two sandbox schemas. |
| Frontend dependency audit | Clean installation reported zero known vulnerabilities |
| Packaging | Three migrations and owner sign-in included. Sample SQL and demo launcher absent. |

Backend tests include real rollback-only fixture deletes, exact before/after diffs, composite and alternate keys, duplicate paths, cycles, blockers, defaults, RLS, triggers, reader grants, partial coverage and up to 50,000 records. Browser tests create a new schema and keys, insert records, check a cascade against a virtual restriction, inspect graph pagination, reject mismatched workspace IDs, exercise the visual editor, verify anonymous rejection, CSRF enforcement and sign-out.

Testing did not connect to the owner's external databases. No production workspace was created. The PostgreSQL performance test is a synthetic capacity check. It does not establish latency or memory guarantees on arbitrary data.

