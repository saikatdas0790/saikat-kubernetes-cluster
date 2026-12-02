# Agent Please Web

SvelteKit 3 / Svelte 5, strict TypeScript, and the Node adapter. Root tooling, image builds, and Kubernetes declarations remain outside this app.

## Counter contract

The UI reads and increments the existing workerd counter. The browser never calls the worker directly: `src/routes/+page.server.ts` performs a server-side `GET` during load and a server-side `POST` through the `increment` form action. This keeps the browser same-origin and avoids adding CORS to the worker.

`AGENT_PLEASE_COUNTER_API_URL` defaults to `https://durable-objects.agentp.lease/counter` for local use. The production Deployment overrides it with the in-cluster workerd Service so the UI does not hairpin through public DNS and the Gateway. The API returns `count`, `objectPod`, and `requestPod`; `counter.ts` validates the contract and surfaces upstream HTTP status and response bodies. `/healthz` is the container health endpoint and does not depend on the worker.

All stateful UI logic uses XState with `@xstate/svelte`. The counter lifecycle is `counterMachine` in `CounterMachine.ts`; the passkey login lifecycle is `passkeyLoginMachine` in `PasskeyLoginMachine.ts`. `CounterScreen.svelte` and `PasskeyLoginScreen.svelte` export typed offline fixtures for `/previews`, which is available in development only. The counter form remains usable without JavaScript; hydration adds the enhanced state transitions.

## Passkey frontend

`/login` uses `@simplewebauthn/browser` and the XState login machine. The backend is not wired to this frontend yet. The current placeholder frontend contract is:

- `POST /api/auth/passkey/login/options` returns `PublicKeyCredentialRequestOptionsJSON`.
- `POST /api/auth/passkey/login/verify` accepts `AuthenticationResponseJSON` and returns `{ verified: true, user: { id, name, displayName } }`.

The local backend in `apps/agent-please-durable-object` instead exposes a single transition endpoint, `POST /user/<uuid>/transition`, with `{ type, payload }` envelopes. Registration uses `registration.options.requested` and `registration.submitted`. Adapt this frontend to that protocol when wiring the backend; do not add new REST-shaped auth endpoints.

The browser calls same-origin endpoints and surfaces their HTTP status and response bodies verbatim. It never treats a WebAuthn assertion as a verified login; only a successful verification response enters the authenticated state.

## Build and runtime

From this directory: `npm ci`, `npm run check`, `npm test`, `npm run build`.
From the repository root: `mise run agent-please-web-checks`, `mise run agent-please-web-run`, `mise run agent-please-web-image`, and `mise run agent-please-web-validate`.

`npm run test:browser` builds first through its task and runs Playwright against a local mock counter, so it never mutates the production counter. The passkey suite covers both the mocked browser API flow and a real Chromium virtual-authenticator WebAuthn ceremony. Set `PLAYWRIGHT_BASE_URL` only when intentionally testing an existing server. Production runs `node build` with `HOST`, `PORT`, `ORIGIN`, and `AGENT_PLEASE_COUNTER_API_URL`.

The production namespace has no Pod Security enforcement because Shipwright's BuildKit pods need unconfined AppArmor and seccomp profiles. The application container itself remains restricted-compatible.