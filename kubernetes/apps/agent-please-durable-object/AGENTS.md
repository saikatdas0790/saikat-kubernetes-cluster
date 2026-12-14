# Agent Please Durable Object deployment

Clustered workerd deployment for the Agent Please backend. The Worker bundle is built from the `apps/agent-please` submodule's `durable-object/` source with esbuild and committed at `dist/worker.js`; the upstream no-bundle runtime does not transpile TypeScript or resolve npm packages.

Run `mise run agent-please-durable-object-build` after changing backend source and commit the regenerated bundle with the source and updated submodule gitlink. The build task copies the standalone repo's local `dist/worker.js` into this directory. The bundle externalizes only `cloudflare:workers`, which workerd provides.

The production `wrangler.json` is a SOPS-encrypted Secret named `agent-please-durable-object-config`, mounted at `/app/wrangler.json`. It contains the WebAuthn relying-party configuration, `CHALLENGE_COOKIE_SECRET`, live-provider order/relay settings, the Vertex service-account JSON, AWS caller/role settings, the Azure API key, the `GITHUB_ISSUE_TOKEN` used for voice bug reports, and the `USER` and `PAIRING` Durable Object bindings/migrations. The GitHub token must have Issues write access to `agent-please/agent-please`; `GITHUB_ISSUE_REPOSITORY` defaults to that repository when omitted. The worker bundle is a generated ConfigMap mounted at `/app/dist/worker.js`. Reloader restarts the Deployment when the config or credentials Secret changes.

The cluster uses the shared `workerd-v2` bucket with the dedicated prefix `s3://workerd-v2/agent-please/durable-object`, identity `workerd-agent-please`, and the policy/Job in `kubernetes/infrastructure/rustfs/`. The cluster key and RustFS secret key live in `credentials.sops.yaml`; the RustFS provisioning copy lives in `agent-please-durable-object-provisioning.sops.yaml`. Keep the prefix and migration identity stable. The original `workerd` bucket was retired after a node-outage metadata failure; the Durable Object data was copied and content-hash verified before the switch.

`api.agentp.lease` routes to the Service through the Gateway. WebAuthn uses RP ID `agentp.lease` and origin `https://agentp.lease`, because the browser performs ceremonies on the frontend origin. The frontend calls this backend server-side through `agent-please-durable-object.agent-please-durable-object.svc.cluster.local`.

The cluster port 7000 is private to the pods. Do not expose it through a Service. Verify handoff before workerd upgrades; cluster protocol compatibility is not guaranteed.

workerd 1.20261201.1 moved the container's HTTP listener from 8080 to 8787. Keep `containerPort`, the Service target, and the NetworkPolicy aligned on every upgrade.

workerd 1.20261202.1 replaced the per-object `own.json` leadership record with `leader.json`. The two formats do not interoperate: a mixed-version rollout splits Durable Object leadership, and starting the new version against an unconverted bucket starts objects empty. Crossing that release requires a planned full stop: scale the Deployment to zero, then either purge the prefix for a clean start (only when its data is disposable) or back up the prefix and copy every released `own.json` to `leader.json` before starting the new version. Keep the old prefix unchanged for rollback. Renovate automerges this image like every other dependency; if a future runtime changes the listener or bucket format again, make the manifest forward-compatible before the tag update merges.

workerd 1.20261203.1 leaves the cluster implementation unchanged. Lease timing remains fixed at a 20-second lease, 4-second renewal timeout, and 1.5-second request attempts; it is not configurable. Bucket stalls longer than the renewal timeout fence nodes, so storage latency must stay within that budget.
