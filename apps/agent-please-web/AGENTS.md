# Agent Please Web

SvelteKit 3 / Svelte 5, strict TypeScript, and the Node adapter. Root tooling, image builds, and Kubernetes declarations remain outside this app.

## Counter contract

The UI reads and increments the existing workerd counter. The browser never calls the worker directly: `src/routes/+page.server.ts` performs a server-side `GET` during load and a server-side `POST` through the `increment` form action. This keeps the browser same-origin and avoids adding CORS to the worker.

`AGENT_PLEASE_COUNTER_API_URL` defaults to `https://durable-objects.agentp.lease/counter` for local use. The production Deployment overrides it with the in-cluster workerd Service so the UI does not hairpin through public DNS and the Gateway. The API returns `count`, `objectPod`, and `requestPod`; `counter.ts` validates the contract and surfaces upstream HTTP status and response bodies. `/healthz` is the container health endpoint and does not depend on the worker.

The counter lifecycle is a pure discriminated-union state machine in `CounterMachine.ts`. `CounterScreen.svelte` is the only screen and exports its typed offline fixture for `/previews`, which is available in development only. The form remains usable without JavaScript; hydration adds the enhanced state transitions.

## Build and runtime

From this directory: `npm ci`, `npm run check`, `npm test`, `npm run build`.
From the repository root: `mise run agent-please-web-checks`, `mise run agent-please-web-run`, `mise run agent-please-web-image`, and `mise run agent-please-web-validate`.

`npm run test:browser` builds first through its task and runs Playwright against a local mock counter, so it never mutates the production counter. Set `PLAYWRIGHT_BASE_URL` only when intentionally testing an existing server. Production runs `node build` with `HOST`, `PORT`, `ORIGIN`, and `AGENT_PLEASE_COUNTER_API_URL`.

The production namespace has no Pod Security enforcement because Shipwright's BuildKit pods need unconfined AppArmor and seccomp profiles. The application container itself remains restricted-compatible.