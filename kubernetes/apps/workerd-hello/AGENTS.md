# Clustered workerd demo

The [upstream Kubernetes sample](https://github.com/cloudflare/workerd/blob/v1.20261129.1/samples/kubernetes/README.md) documents experimental cluster mode. The official image reads `/app/wrangler.json`; a generated ConfigMap supplies the two-file project and rolls the pods when the code changes. Keep the Wrangler project name, SQLite migration identity, and `s3://workerd-hello/cluster` prefix stable to retain existing counter data. The local `emptyDir` is not authoritative storage.

Author Durable Objects in TypeScript. Run `npm ci && npm run build` in this directory and commit the regenerated `dist/worker.js` with its source. Flux reads the compiled module because the upstream no-bundle runtime does not transpile TypeScript.

`GET /` serves the greeting. `GET /counter` reads the shared counter and `POST /counter` increments it. Only one fixed Durable Object is addressable. Responses report the ingress and object-owner process identifiers; during verification, confirm multiple ingress processes read the same count and ownership can move without resetting it.

The [RustFS access Job](../../infrastructure/rustfs/workerd-hello-access.yaml) grants a dedicated identity access to the encrypted bucket. Bucket write access can publish code executed by every workerd pod. Do not share the bucket credentials or expose port 7000 through a Service. Cluster protocol compatibility is not guaranteed across workerd releases; verify handoff before rolling out an upgrade.

Rust/Wasm is an explicit demo exception to the TypeScript convention. The [workers-rs builder](https://github.com/cloudflare/workers-rs/tree/v0.9.0/worker-build) generates `index.js` and `index_bg.wasm`; workerd must load `index.js` directly because the legacy shim imports outside its module root. From the Rust crate, run `worker-build --release --out-dir ../../kubernetes/apps/workerd-hello/rust-bundle --locked` and commit those two generated files. The Runtime serves `GET /rust/counter` and `POST /rust/counter` through a separate workerd Deployment and `s3://workerd-hello/cluster/rust` prefix.
