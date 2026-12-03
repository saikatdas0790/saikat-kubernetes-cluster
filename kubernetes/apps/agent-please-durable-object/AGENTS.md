# Agent Please Durable Object deployment

Clustered workerd deployment for the Agent Please backend. The Worker bundle is built from `apps/agent-please-durable-object` with esbuild and committed at `dist/worker.js`; the upstream no-bundle runtime does not transpile TypeScript or resolve npm packages.

Run `mise run agent-please-durable-object-build` after changing backend source and commit the regenerated bundle with the source. The bundle externalizes only `cloudflare:workers`, which workerd provides.

The production `wrangler.json` is a SOPS-encrypted Secret named `agent-please-durable-object-config`, mounted at `/app/wrangler.json`. It contains the WebAuthn relying-party configuration, `CHALLENGE_COOKIE_SECRET`, and the `USER` and `PAIRING` Durable Object bindings/migrations. The worker bundle is a generated ConfigMap mounted at `/app/dist/worker.js`. Reloader restarts the Deployment when the config or credentials Secret changes.

The cluster uses the shared `workerd` bucket with the dedicated prefix `s3://workerd/agent-please/durable-object`, identity `workerd-agent-please`, and the policy/Job in `kubernetes/infrastructure/rustfs/`. The cluster key and RustFS secret key live in `credentials.sops.yaml`; the RustFS provisioning copy lives in `agent-please-durable-object-provisioning.sops.yaml`. Keep the prefix and migration identity stable.

`api.agentp.lease` routes to the Service through the Gateway. WebAuthn uses RP ID `agentp.lease` and origin `https://agentp.lease`, because the browser performs ceremonies on the frontend origin. The frontend calls this backend server-side through `agent-please-durable-object.agent-please-durable-object.svc.cluster.local`.

The cluster port 7000 is private to the pods. Do not expose it through a Service. Verify handoff before workerd upgrades; cluster protocol compatibility is not guaranteed.
