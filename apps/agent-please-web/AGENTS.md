# Agent Please Web

SvelteKit 3 / Svelte 5, strict TypeScript, and the Node adapter. Root tooling, image builds, and Kubernetes declarations remain outside this app.

## Counter contract

The home page is the authenticated user's counter. `src/routes/+page.server.ts` reads the session cookie and calls the Durable Object backend's `counter.read` transition during load. When no valid session exists, the page renders sign-in and registration links. The browser increments and signs out through the same-origin transition proxy at `/user/<uuid>/transition`; the per-user state machine owns those requests.

`AGENT_PLEASE_AUTH_API_URL` defaults to `http://localhost:8787` for local use. Production overrides it with the in-cluster `agent-please-durable-object` Service so the UI does not hairpin through public DNS and the Gateway. The browser never calls the backend directly.

## State and component organization

All stateful UI logic uses XState with `@xstate/svelte`. Side effects such as WebAuthn ceremonies and HTTP transition calls live inside machine actors. Do not add standalone API-client modules.

SvelteKit server code follows the same rule. `+page.server.ts` and `+server.ts` files are thin actor adapters: they create the machine, wait for its final output, and return or throw it. Route-local machines own cache headers, request construction, response validation, and response mapping. `src/routes/_components/HomePageLoadMachine.ts` and the transition route's `TransitionProxyMachine.ts` are the examples. Pure guards and validators remain plain functions.

Page-specific components, state machines, and tests live beside their route in `_components/`. Shared components rendered by multiple routes live in `src/lib/shared-components/`, organized by atomic design:

- `atoms/` for indivisible primitives.
- `molecules/` for small single-purpose combinations of atoms.
- `organisms/` for complete sections such as `PasskeyLoginScreen.svelte`, `RegistrationScreen.svelte`, and `UserCounterScreen.svelte`.

Each organism keeps its XState machine and tests beside it. `src/lib/authTypes.ts` contains shared type-only declarations. `/previews` renders the offline fixtures for these organisms in development only.

## Passkey frontend

`/login` and `/register` use `@simplewebauthn/browser` and their XState machines. The browser generates a UUID for registration and uses the same UUID for both registration transitions. Login options use `/user/anonymous/transition`; the assertion's `userHandle` identifies the user for `login.submitted`.

The transition proxy at `src/routes/user/[userId]/transition/+server.ts` forwards same-origin requests to the backend and preserves `Set-Cookie`. The browser never treats a WebAuthn assertion as a verified login; only a successful `login.completed` response enters the authenticated state.

The login machine's states are `checkingSupport`, `idle`, `requestingOptions`, `awaitingPasskey`, `verifying`, `authenticated`, `unsupported`, and `failed`. The registration machine's states are `idle`, `requestingOptions`, `awaitingPasskey`, `submitting`, `registered`, and `failed`.

## Build and runtime

From this directory: `npm ci`, `npm run check`, `npm test`, `npm run build`.
From the repository root: `mise run agent-please-web-checks`, `mise run agent-please-web-run`, `mise run agent-please-web-image`, and `mise run agent-please-web-validate`.

`npm run test:browser` builds first through its task and runs Playwright against the local SvelteKit server. The passkey suite covers mocked transition responses and a real Chromium virtual-authenticator WebAuthn ceremony. Set `PLAYWRIGHT_BASE_URL` only when intentionally testing an existing server. Production runs `node build` with `HOST`, `PORT`, `ORIGIN`, and `AGENT_PLEASE_AUTH_API_URL`.

The production namespace has no Pod Security enforcement because Shipwright's BuildKit pods need unconfined AppArmor and seccomp profiles. The application container itself remains restricted-compatible.
