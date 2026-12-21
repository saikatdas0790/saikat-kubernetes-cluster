# RustFS Declarations

Console and S3 exposure are independent. A Console hostname change updates the
browser origin and named-provider callback in [helmrelease.yaml](helmrelease.yaml)
and the Google client's exact authorized callback before rollout. Preserve the
S3 route and storage declarations until their own migration is approved.

Follow the [native OIDC contract](https://docs.rustfs.com/en/security-compliance/oidc).
Authentication does not grant authorization: retain the IAM policy and Console
Service routing in [google-authorization.yaml](google-authorization.yaml).
Validate real login and administrator reads before retiring the old route,
listener and callback. Update the [self-hosted directory link](../../../apps/my-website/src/routes/self-hosted/+page.svelte) only after that verification.

Set the lifetime of new Console OIDC sessions with
[`RUSTFS_CONSOLE_OIDC_SESSION_DURATION`](https://github.com/rustfs/rustfs/blob/1.0.6/docs/operations/oidc-console-integration.md)
in seconds (maximum seven days). `RUSTFS_CONSOLE_AUTH_TIMEOUT` only controls
individual HTTP requests. After rollout, sign in again to receive credentials
with the new lifetime.

S3 signatures bind the hostname and request path. Add a TLS alias without Host
rewrites, path rewrites, redirects, or browser-auth proxies. Verify native signed
object reads and a fresh [AWS CLI presigned GET](https://docs.aws.amazon.com/cli/latest/reference/s3/presign.html)
before retiring an old public hostname; confirm no external clients or unexpired
presigned URLs still depend on it. Keep presigned URLs out of logs. In-cluster
backups and Loki continue using Kubernetes Service DNS, not the public Gateway.

## Upgrade gate: uniform erasure layout

[RustFS 1.1.0](https://github.com/rustfs/rustfs/releases/tag/1.1.0) rejects
storage pools whose drives-per-erasure-set counts differ, including the
on-disk format. It also persists a cluster erasure-policy lock at
`.rustfs.sys/config/erasure-ec-lock.json`; stripe width and STANDARD/RRS parity
are immutable afterwards. Do not bypass the checks by setting
`RUSTFS_ERASURE_SET_DRIVE_COUNT` or editing `format.json`.

Blue (1.0.7) retains the mixed-width pool 0 (three drives per set) and pool 2
(five) as the rollback source. Green (`rustfs-v110`) is a separate one-pool,
five-drive 1.1.0 cluster with STANDARD EC:1. All consumers were migrated to
green and verified; blue stays intact until its retirement is explicitly
approved. Do not attempt in-place pool-width changes, pool shuffles, or a
normal downgrade after green writes its erasure-policy lock.

Before any future layout change, verify the width from `xl.sets` in every pool's
`format.json`, read the target release notes, and rehearse the restore path.
Roll back a consumer by pointing its declared endpoint at blue, not by
downgrading green in place. Stop and use an isolated restore if any 1.1.0-only
feature gate listed in the
[rolling-restart version floors](https://github.com/rustfs/rustfs/blob/1.1.0/docs/operations/rolling-restart.md#version-floors-that-break-mixed-version-fleets)
was activated; a normal downgrade cannot read that data.

## OIDC gateway cookie backport

The published `rustfs/rustfs:1.1.0` binary drops `Set-Cookie` on admin redirects
(rustfs/rustfs#10666). Green runs
`harbor.saikat.dev/rustfs/rustfs:1.1.0-oidc-cookie-v2`, built from the 1.1.0
source with upstream [PR #10670](https://github.com/rustfs/rustfs/pull/10670)
backported. The [build declaration](image-build.yaml), [Dockerfile](image/Dockerfile.buildkit),
and [patch](image/oidc-state-cookie.patch) own the workaround. Keep it until an
official image contains the gateway fix, and verify a real Google login plus
administrator reads after every image change.

## Object encryption

Create all new RustFS buckets through Flux-managed GitOps, never manually through
the console or S3 CLI. In the same change, include the bucket in the
[bucket encryption Job](bucket-encryption.yaml) so it sets SSE-S3 (`AES256`) via
`PutBucketEncryption` after the bucket exists. RustFS has no cluster-wide upload
encryption default; configuring the shared master key does not enable encryption
for new buckets. Before granting writers access or enabling consumers, confirm
the Job completed, `GetBucketEncryption` reports `AES256`, and a probe upload
without encryption headers returns `AES256` and reads back successfully.

[RustFS 1.0.5 standalone SSE-S3](https://github.com/rustfs/rustfs/blob/1.0.5/docs/operations/kms-backend-security.md#no-kms-configured-the-sse-s3-local-master-key)
uses one shared Base64-encoded 32-byte key across all replicas. Flux decrypts
[sse-s3-master-key.sops.yaml](sse-s3-master-key.sops.yaml); keep the ciphertext and
an independently recoverable SOPS age identity outside the cluster. Never replace
or remove the key while any retained object depends on it. Test key recovery
before relying on encrypted backups. Rolling back a bucket default affects only
future writes; it does not make the master key safe to remove.

The Job gates bucket defaults on encrypted writes and cross-replica reads. When
changing a bucket used by Longhorn, PostgreSQL, or Loki, also verify the affected
workload's writes and reads after Flux reconciles.
SSE-S3 protects object contents, not the full disk or all metadata.

Bucket defaults do not encrypt historical objects. Migrate each workload separately:

1. Inventory keys, sizes, retained versions, and writer/retention behavior. Create
   versioned destination buckets with SSE-S3 and verify a test write and read.
2. Establish dual writes where supported; otherwise schedule a writer pause for
   the final sync. Copy historical objects to the destination with explicit
   SSE-S3, preserving metadata and using multipart copy for large objects.
3. Compare source and destination inventories and content checksums, check the
   `AES256` response on destination objects, and perform isolated restore/query
   tests. For PostgreSQL, include a restore through archived WAL. Do not assume
   encrypted ETags are plaintext checksums.
4. Switch each consumer declaratively, verify production writes and reads, and
   retain the original bucket for rollback. Retire plaintext copies, historical
   versions, and any old snapshots only after separate retention approval.

## Independent Azure Blob copies

The [backup CronJob](azure-backup-cronjob.yaml) uses `rclone copy` daily at
20:15 UTC, without overlapping runs. It reads the in-cluster S3 service and
copies current objects to `rustfs-backups/<source-bucket>/<object-key>`, with
Loki last. A bucket failure is reported without skipping the other buckets.
Source deletions are not mirrored. Empty buckets, source version history,
delete markers, and RustFS IAM/configuration are not captured by this copy.
RustFS SSE-S3 ETags are not plaintext MD5s. Do not forward them as Azure MD5s
or use them for rclone's post-copy check; verify bytes by downloading instead.

Follow the active Job's per-object logs and periodic transfer stats:

```sh
mise exec kubectl -- kubectl -n rustfs get cronjob rustfs-azure-backup -w
mise exec kubectl -- kubectl -n rustfs logs -f job/<active-job-name>
```

To find the active Job name, use `kubectl get cronjob rustfs-azure-backup -n
rustfs -o jsonpath='{.status.active[*].name}'`. A run that is still active at
the next schedule prevents a new run from starting at that time.

The [Azure destination playbook](../../../ansible/playbooks/operations/storage/configure-rustfs-azure-backup.yml)
allows only the Central India VM subnet over a
[regional Storage service endpoint](https://learn.microsoft.com/en-us/azure/storage/common/storage-network-security)
and enables Blob versioning and soft delete. Keep the CronJob on that subnet.
Use a container-scoped HTTPS SAS with `rcwl` permissions (no deletes); rotate
it in the SOPS Secret before its expiry on 2027-12-01. Preserve the reader key
when rotating only the SAS.

A completed copy is not a recovery test. Before pool repair, quiesce writers
for a final pass, validate the non-Loki inventory and bytes with
[`rclone check --one-way --download`](https://rclone.org/commands/rclone_check/),
and test restores into isolated storage. Recover from a trusted runner on the
allowed subnet even if RustFS or Kubernetes is offline.

## Pool expansion and retirement

The chart's `pools.list` is append-only: removing pool 0 would reindex pool 1 and
rename its StatefulSet/PVCs. Keep each additional pool in its own HelmRelease
so its StatefulSet and PVC names remain stable even when runtime pool IDs change.
All releases share credentials and the SSE master key. Set `nameOverride` to the pool's own name
so the chart's required pod anti-affinity is scoped to that pool; leaving it at
`rustfs` blocks the new pool from nodes that already run the old pool. Do not
disable anti-affinity: the PV node affinities already pin each pod, and the
scoped rule keeps a pool's own replicas on distinct nodes.

Pool 2 is five 3000 GiB PremiumV2_LRS disks, one per Azure VM, mounted at
`/var/lib/rustfs/pool2/disk-0` and provisioned at 6000 IOPS / 750 MB/s. Nodes
1-3 use LUN 2 and nodes 4-5 use LUN 1. Every release sets
`RUSTFS_STORAGE_CLASS_STANDARD=EC:1`: 4-5-drive pools otherwise default to EC:2.
This is a single-node-failure budget per pool and does not protect against a
second failure during rebuild. The setting affects new writes only; existing
objects retain their original parity until they are rewritten.

All pools must carry the same `RUSTFS_VOLUMES`. When adding a pool, first
declare its PVs and suspended HelmRelease with the complete topology, then roll
the existing releases onto that topology, and only then unsuspend the new pool.
This mirrors the supported expansion order without leaving a separate one-pool
cluster that would later need a topology change.

Before retiring a pool, run its
[native decommission](https://docs.rustfs.com/en/operations/scaling/storage-pool-decommission)
until it reports `complete: true` with zero failed objects and bytes. Only then
remove the retired pool from every remaining release's launch arguments. Verify
write readiness on every survivor before pruning the retired release and its
volumes. Unmount the retired filesystems before detaching their drives.

A retiring pool rejects new writes with `SlowDown`; S3 clients must retry onto a
remaining pool. Start only after all pools, workloads, and workerd are healthy,
with no rollout in progress. Workerd's 4-second lease-renewal budget can expire
when data movement makes retries slow, causing its pods to leave the cluster.
The default scanner speed is `default`; `slow` reduces metadata pressure but
did not eliminate workerd lease failures. Decommission defaults to 4 bucket and
8 entry workers; this migration uses 8 bucket and 4 entry workers. On the same
workload, 64 workers logged 144 entry deferrals in 8 minutes and averaged
1.34 MiB/s over 90 seconds; 4 workers logged 11 deferrals and averaged
15.43 MiB/s. Re-test after changing concurrency or the storage layout.
Watch workerd restarts and RustFS latency throughout, and avoid rolling either
RustFS release until the operation finishes. Canceling preserves completed moves
but requires `rc admin decommission clear` before a retry can write to the source
again.
