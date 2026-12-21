# RustFS Declarations

Console and S3 exposure are independent. A Console hostname change updates the
browser origin and named-provider callback in [green-helmrelease.yaml](green-helmrelease.yaml)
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

The retired blue cluster mixed three-wide pool 0 and five-wide pool 2, which
1.1.0 rejects. The current `rustfs-v110` cluster is one five-drive pool with
STANDARD EC:1 and a persisted erasure-policy lock. Do not attempt in-place
pool-width changes, pool shuffles, or a normal downgrade after the lock is
written.

Before any future layout change, verify the width from `xl.sets` in every pool's
`format.json`, read the target release notes, and rehearse the restore path.
Stop and use an isolated restore if any 1.1.0-only feature gate listed in the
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
the console or S3 CLI. In the same change, add the bucket to
[green-provisioning.yaml](green-provisioning.yaml) so it sets SSE-S3 (`AES256`) via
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

## Storage layout and disk retirement

The current cluster has one five-drive pool: 3000 GiB PremiumV2_LRS disks, one
per Azure VM, attached at LUN 3 and mounted at `/var/lib/rustfs/v110/disk-0`,
provisioned at 6000 IOPS / 750 MB/s. `RUSTFS_STORAGE_CLASS_STANDARD=EC:1` keeps
one parity shard; a second failure during rebuild is outside the failure budget.
The setting affects new writes only; existing objects retain their original
parity until rewritten.

The mixed-width blue cluster and its pool 0/pool 2 disks were retired after the
1.1.0 migration. Do not use native decommission to retire a whole cluster;
[decommission](https://docs.rustfs.com/en/operations/scaling/storage-pool-decommission)
is for removing one pool while other pools continue serving.

To retire a disk:

1. Remove its workload and PV declarations from Git and let Flux prune them.
2. Remove the disk from `rustfs_data_disks` in `ansible/inventory/00-hosts.yml`.
3. Run `mise run ansible-playbook -- ansible/playbooks/operations/storage/retire-rustfs-disk.yml
   -e target_host=<node> -e rustfs_retired_device=/dev/disk/azure/data/by-lun/<lun>
   -e rustfs_retired_mount_path=<mount>` to unmount it and remove its `fstab` entry.
4. Verify green health and that the disk has no mounts. Only then add
   `-e rustfs_azure_disk_retire_enabled=true -e rustfs_retired_azure_disk_name=<disk>` to
   detach it from the VM and delete it from Azure. The role verifies the VM,
   LUN, and size before deletion; green disks are not in its declaration.
