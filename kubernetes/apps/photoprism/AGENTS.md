# PhotoPrism Pilot

The upstream chart stores its database and thumbnails on encrypted Longhorn storage. The restartable rclone init sidecar uses Kubernetes [native sidecar ordering](https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/) and a [memory-backed shared mount](https://kubernetes.io/docs/concepts/storage/volumes/#mount-propagation); PhotoPrism remains unprivileged. A separate encrypted Longhorn claim preserves [rclone VFS writeback](https://rclone.org/commands/rclone_mount/#vfs-file-caching) across restarts. Do not discard it while writes are pending.

Keep both rclone crypt and RustFS SSE-S3 enabled. The mount uses `--ignore-checksum` because [RustFS encrypted ETags](https://github.com/rustfs/rustfs/blob/1.0.7/docs/operations/encrypted-etags.md) are not MD5 checksums of the uploaded ciphertext. After recovering failed writeback, verify the queue drains and compare remote readback against the cached originals using a separate rclone process.

The writable target is only `disk:photo/`. For policy updates, resolve the ciphertext prefix using `rclone backend encode disk: photo`. The [RustFS IAM policy](https://docs.rustfs.com/en/security-compliance/iam/policies) scopes listing and object actions to that prefix. Update the provisioning Job name and its Flux health check when changing its template, policy, or provisioning credentials. Removing the Job does not revoke the identity in RustFS.

Before pointing at real photos, verify a disposable upload and read with a separate rclone process, verify the pilot identity is denied at the bucket root, then archive and permanently delete the disposable asset in PhotoPrism and verify it disappears from the live bucket. Preserve the real library and its recoverable backup until the operator explicitly approves a path and policy change.

External uploads are discovered by PhotoPrism's [scheduled index](https://docs.photoprism.app/getting-started/config-options/) rather than by a filesystem watcher. Keep the [rclone directory cache](https://rclone.org/commands/rclone_mount/#vfs-directory-cache) shorter than the index interval so scans can pick up bucket changes made outside the mount.

[Native Google OIDC](https://docs.photoprism.app/getting-started/advanced/openid-connect/) uses the shared ATMZ Internal Apps OAuth client with callback `https://photoprism.saikat.dev/api/v1/oidc/redirect`. Keep registration disabled; link only explicitly approved Google subjects to PhotoPrism accounts. Retain the independent bootstrap administrator for recovery. Rotate this namespaced SOPS Secret alongside the other consumers of the shared Google client.

The account init container uses PhotoPrism's `users add` CLI against the same SQLite volume before the application starts. It binds the verified Google subject, not the email address, and refuses to overwrite a conflicting account. Keep its PhotoPrism image aligned with the application image when upgrading the chart.
