# Clustered workerd demo

Use the [Durable Objects SQLite SQL API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) exclusively, not KV get/put or private tables. Increment with one `UPDATE … RETURNING` statement. The seed is the frozen value captured from each old counter; the singleton conflict clause prevents later actor starts from resetting it.

The [upstream Kubernetes sample](https://github.com/cloudflare/workerd/blob/v1.20261129.1/samples/kubernetes/README.md) documents experimental cluster mode. The official image reads `/app/wrangler.json`; a generated ConfigMap rolls the pods when the code changes. Keep the Wrangler project name, SQLite migration identity, and the `s3://workerd/hello/typescript` prefix stable. The local `emptyDir` is not authoritative storage.

The TypeScript demo lives in [`apps/workerd-hello-typescript`](../../../apps/workerd-hello-typescript/). Run `npm ci && npm run build` there and commit the regenerated `dist/worker.js` here with its source. Flux reads the compiled module because the upstream no-bundle runtime does not transpile TypeScript.

`GET /` serves the greeting. `GET /counter` reads the shared counter and `POST /counter` increments it. Only one fixed Durable Object is addressable. Responses report the ingress and object-owner process identifiers; during verification, confirm multiple ingress processes read the same count and ownership can move without resetting it.

The [RustFS access Job](../../infrastructure/rustfs/workerd-hello-access.yaml) grants workerd a dedicated identity. New deployments use distinct prefixes and credentials scoped to those prefixes in the shared SSE-S3 `workerd` bucket. Writes to a cluster prefix can publish code executed by that cluster. Do not expose port 7000 through a Service. Verify handoff before workerd upgrades; cluster protocol compatibility is not guaranteed.
