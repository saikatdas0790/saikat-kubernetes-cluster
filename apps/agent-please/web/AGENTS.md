# Agent Please Web

SvelteKit 3 / Svelte 5, strict TypeScript, and the Node adapter. Root tooling, image builds, and Kubernetes declarations remain outside this app.

## Counter contract

The home page is the authenticated user's counter. `src/routes/+page.server.ts` reads the session cookie and calls the Durable Object backend's `counter.read` transition during load. When no valid session exists, the page renders sign-in and registration links. The browser increments and signs out through the same-origin transition proxy at `/user/<uuid>/transition`; the per-user state machine owns those requests.

`UserCounterMachine` also invokes `RealtimeMachine`, which requests a single-use ticket from the same-origin `/realtime/ticket` endpoint and opens a WebSocket to `AGENT_PLEASE_REALTIME_URL`. The socket receives `counter.snapshot` on connect and `counter.updated` after every increment, so a change on one device appears on the user's other devices. The socket is a notification channel; increments still use the transition proxy.

`AGENT_PLEASE_AUTH_API_URL` defaults to `http://localhost:8787` for local use. Production overrides it with the in-cluster `agent-please-durable-object` Service so the UI does not hairpin through public DNS and the Gateway. The browser never calls the transition backend directly. `AGENT_PLEASE_REALTIME_URL` defaults to `ws://localhost:8787`; production sets it to `wss://api.agentp.lease`. The ticket endpoint keeps the session cookie server-side, so the browser only receives a short-lived single-use ticket in the WebSocket URL.

When passing browser `fetch` through an actor's input, bind it to `globalThis`. Chrome rejects calls made with the input object as the receiver; Node-based mocks do not enforce that requirement.

## PWA

`static/manifest.webmanifest` declares the installable app, and `src/app.html` links it plus the Apple touch icon and standalone-mode metadata. Icons are generated from `apps/agent-please/brand/logo/agent-please-mark.svg` into `static/icons/` and `static/apple-touch-icon.png`; regenerate them when the brand mark changes.

`src/service-worker/index.ts` is a thin runtime adapter. `serviceWorkerMachine.ts` owns the per-event install, activate, and fetch decisions as states and guards, with cache and network effects injected as ports. It precaches build output and static assets, serves cached assets first, uses the network for navigations, and falls back to `static/offline.html` when offline. It does not cache transition, realtime, or authenticated HTML responses.

The service worker has its own `tsconfig.json` extending `$app/tsconfig/service-worker`; the root `tsconfig.json` excludes `src/service-worker`. Run `npx tsc --noEmit -p src/service-worker/tsconfig.json` when changing it. Service workers are bundled only for production, so validate the PWA against `npm run build` + `node build`, not the dev server.

## State and component organization

All state in JS/TS uses XState with `@xstate/svelte`, not only complex flows. Any value that changes over time belongs in a machine; components read `$snapshot` and send events. Side effects such as WebAuthn ceremonies and HTTP transition calls live inside machine actors. Do not add standalone API-client modules.

`RealtimeMachine` owns the browser connection lifecycle (`requestingTicket`, `connecting`, `live`, `retrying`, `disabled`). `UserCounterMachine` invokes it and mirrors its counter/status through `onSnapshot`; `signedOut` stops it. The page enables it only in the browser for authenticated sessions, so SSR never opens a socket. Previews pass `realtimeTicketUrl: null`, which puts the child in `disabled` so previews render offline.

SvelteKit server code follows the same rule. `+page.server.ts` and `+server.ts` files are thin actor adapters: they create the machine, wait for its final output, and return or throw it. Route-local machines own cache headers, request construction, response validation, and response mapping. `src/routes/_components/HomePageLoadMachine.ts` and the transition route's `TransitionProxyMachine.ts` are the examples. Pure guards and validators remain plain functions.

Page-level screens live in the route files themselves, not in components. The home counter screen is `src/routes/+page.svelte`; its state machine and the device-enrollment section live in `src/routes/_components/`. The auth screen is the route-group layout `src/routes/(auth)/+layout.svelte`, shared by `/login`, `/register`, and `/link`; its state machine lives in `src/routes/(auth)/_components/`.

The auth route reads `$snapshot` directly: `$snapshot.matches(...)` selects UI, `$snapshot.hasTag('busy')` drives busy state, and `$snapshot.context` supplies values. Do not derive a parallel `currentStateName`/`nestedState`/`isBusy` view model. Machine states carry the `busy` tag. Offline previews pass real machine snapshots created with `passkeyMachine.resolveState(...)` and `createInitialPasskeyContext(...)`; they do not maintain a second state representation.

`_components/` is for a route's state machines, tests, and subcomponents that are part of a page rather than the entire screen. `src/lib/shared-components/` is only for UI shared by multiple unrelated routes, organized by atomic design (`atoms/`, `molecules/`, and `organisms/` when needed). `src/lib/authTypes.ts` contains shared type-only declarations. `/previews` renders the offline fixtures in development only.

`src/lib/assets/agent-please-mark.svg`, `agent-p-concept.svg`, and `favicon.svg` are symlinks into `apps/agent-please/brand/`. Keep them as symlinks rather than copying the artwork. Vite's dev server allows the parent directory in `vite.config.ts`; the Docker builder copies `apps/agent-please/brand/` to `/brand/` so the same links resolve during image builds.

Use native system font stacks; do not serve or fetch font files. Panda Jade is the web default: pale sage in light mode, neutral charcoal with jade accents in dark mode. Plum remains available for comparison on the development-only `/previews` page.

## Passkey frontend

`/login`, `/register`, and `/link` share one XState passkey machine. The primary action tries discoverable login. If the browser returns no assertion, the machine offers account creation or device linking. Account creation generates the UUID and profile values; no profile form is shown. Registration creates a session directly, so a newly registered user lands on the counter.

Device linking uses a short-lived word code or QR code generated by an authenticated device. The new device claims the code through the pairing actor, creates a passkey for the same user, and receives a session. The QR payload is a `/link#code=...` URL; the fragment keeps the code out of HTTP requests and logs. The new device can also paste the words or scan the QR with its camera. `QrScannerMachine` owns the camera lifecycle (`requestingPermission`, `scanning`, and final `detected`/`failed` states); the Svelte action only hands the mounted `<video>` element to the machine. The Playwright regression uses a fake `MediaStream`, verifies the scanner reaches `readingQrCode`, and verifies cancellation stops every camera track.

The same-origin transition proxies at `src/routes/user/[userId]/transition/+server.ts` and `src/routes/pairing/[pairingId]/transition/+server.ts` share `src/routes/_components/TransitionProxyMachine.ts`, which forwards requests to the backend and preserves `Set-Cookie`. The browser never treats a WebAuthn assertion as a verified login; only successful `login.completed`, `registration.completed`, or `pairing.completed` responses enter the authenticated state.

`src/routes/.well-known/assetlinks.json/+server.ts` declares the Android app for app links and passkeys. Keep its package name and signing-certificate fingerprints aligned with the Android app; add the Play App Signing fingerprint before release.

## Build and runtime

From this directory: `npm ci`, `npm run check`, `npm test`, `npm run build`.
From the repository root: `mise run agent-please-web-checks`, `mise run agent-please-web-watch`, `mise run agent-please-web-run`, `mise run agent-please-web-image`, and `mise run agent-please-web-validate`.

`agent-please-web-watch` starts the Vite dev server as the `agent-please-web-dev` daemon on port 5173. `agent-please-web-run` starts the production build as the `agent-please-web` daemon on port 8082. Manage both with `mise daemons ls`, `mise daemons logs <name>`, `mise daemons restart <name>`, and `mise daemons stop <name>`; do not launch them with ad-hoc background shell commands.

`npm run test:browser` builds first through its task and runs Playwright against the local SvelteKit server. The passkey suite covers mocked transition responses and a real Chromium virtual-authenticator WebAuthn ceremony. The PWA suite verifies the manifest, icons, service worker registration, and offline fallback. Set `PLAYWRIGHT_BASE_URL` only when intentionally testing an existing server. Production runs `node build` with `HOST`, `PORT`, `ORIGIN`, and `AGENT_PLEASE_AUTH_API_URL`.

`npm run test:fullstack` (or `mise run agent-please-web-fullstack-test`) runs the full-stack Playwright regression against the running `agent-please-web-dev` and `agent-please-durable-object` daemons on `localhost:5173` and `localhost:8787`. Playwright reuses them and only starts a server when its URL is not responding. The test registers with a virtual passkey, opens a second tab, increments, and asserts both tabs update over the realtime socket. Run this before every push; it is the local browser validation for user-facing changes.

The production namespace has no Pod Security enforcement because Shipwright's BuildKit pods need unconfined AppArmor and seccomp profiles. The application container itself remains restricted-compatible.
