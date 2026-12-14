# Windows release boundaries

This is a single-owner application for one trusted Windows workstation. The owner instance starts empty, requires authentication and accepts local PostgreSQL 18 targets only. The previous sample cluster is not used.

## Operational review

- Validate the target's actual grants, visibility and unsupported constraints before relying on previews. Never interpret an analysis as permission to delete.
- Keep verified backups outside the original disk in encrypted storage. Retain the Windows profile necessary to decrypt DPAPI files. See [operations](OPERATIONS.md).
- Review history size, backup retention and disk capacity. No automatic record purging is enabled.
- Full reports currently load into the browser. The API can page graph results, but the client still downloads the whole report for local inspection. Benchmark typical datasets before raising limits.
- A crash during sandbox creation can leave an unregistered schema. Interrupted simulations are recorded, and a fresh preview is required.
- Neither the browser suite nor npm audit establishes independent security certification. A third-party security review, assistive-technology audit and sustained workload tests have not been completed.

## Outside the selected target

Public access, multi-user sharing, SSO, remote targets, cloud deployment and TLS termination are outside this Windows-only release. The service uses loopback HTTP and must not be exposed by a tunnel or proxy. There is no connected deletion endpoint.

