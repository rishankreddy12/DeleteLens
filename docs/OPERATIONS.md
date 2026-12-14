# Operations and recovery

## Ports and paths

| Purpose | Web | PostgreSQL | Windows LocalAppData folder |
|---|---:|---:|---|
| Owner | 18079 | 55480 | DeleteLens/Owner |
| Verification | 18089 | 55481 | DeleteLens/Verification |
| Restore drill | None | 55482 | A new restore-check directory inside the selected profile |

All listeners are loopback only. Do not place scripts, secrets or production data in a shared web directory. Capture terminal errors when reporting a problem and redact credentials and data.

## Back up

Run **Backup DeleteLens.cmd** with the database running. This uses a PostgreSQL physical base backup, includes streamed WAL and verifies SHA-256 manifest checksums with pg_verifybackup. It copies the profile's DPAPI files after verification. Only folders marked VERIFIED qualify for a drill. Backups include metadata and sandbox records. They exclude connected source databases. Protect the backup directory and maintain a separate encrypted backup of the Windows profile and verified backup set. Local copies alone cannot survive disk loss.

## Verify restoration

Run `./scripts/restore-check.ps1` from PowerShell. It verifies the latest marked backup and makes a fresh recovery copy on port 55482. It checks that the application and sandbox roles can read the restored catalogs and then stops the temporary server. It leaves the check copy for inspection. No active cluster is replaced. Periodically review free space and remove obsolete copies only after verifying a newer backup.

## Recovery

Stop the web server and the dedicated owner database before any replacement. Preserve the entire current Owner directory separately. Verify the selected backup again and perform the isolated restore drill. With the same Windows identity and PostgreSQL 18, restore the verified data folder and its matching five DPAPI files into a fresh private Owner directory. Never combine keys from different backups. Restart with the Windows launcher, check the expected workspaces and reports, and re-enter connected credentials. If validation fails, stop the instances and return to the preserved directory. Loss of the Windows DPAPI profile requires separate administrator-led recovery.

To stop just the dedicated owner database after shutting down the app, use the following PowerShell command.

```powershell
& 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' -D "$env:LOCALAPPDATA\DeleteLens\Owner\data" -m smart -w stop
```

