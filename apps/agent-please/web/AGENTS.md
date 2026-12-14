# Agent Please Web

SvelteKit 3 / Svelte 5, strict TypeScript, and the Node adapter. Root tooling, image builds, and Kubernetes declarations remain outside this app.

## Home and session contract

The home page is the authenticated user's entry point for conversations. `src/routes/+page.server.ts` reads the session cookie and calls the Durable Object backend's `session.read` transition during load. When no valid session exists, the page renders sign-in and registration links. The signed-in home screen and sign-out use the same-origin transition proxy at `/user/<uuid>/transition`; `HomeSessionMachine` owns the sign-out request.

`AGENT_PLEASE_AUTH_API_URL` defaults to `http://localhost:8787` for local use. Production overrides it with the in-cluster `agent-please-durable-object` Service so the UI does not hairpin through public DNS and the Gateway. The browser never calls the transition backend directly.

When passing browser `fetch` through an actor's input, bind it to `globalThis`. Chrome rejects calls made with the input object as the receiver; Node-based mocks do not enforce that requirement.

## Public marketing and search

`/` renders the public landing page for signed-out visitors and the authenticated home for a valid session. Do not redirect crawlers away from the public page or require authentication for the capability and investor pages. `src/lib/marketingContent.ts` is the single source for capability copy, page dates, the Agent P name story, and the investor metadata; the homepage, capability index, detail routes, and `sitemap.xml` derive from it. The name story carries the AP/PA, panda, please, and personal wordplay from `brand/AGENTS.md`; keep the joke in storytelling surfaces and leave core actions, permissions, and errors plain.

When a feature changes, update the relevant capability entry and its `updatedAt` value, and add a new entry when the feature is a distinct strength. Keep `status: 'available'` for shipped behavior, `status: 'preview'` for implemented but unreleased work, and `status: 'principle'` for product direction. Include the feature-specific Agent P still and motion study required by `../AGENTS.md`; the capability entry should reference the feature's own art rather than a generic mascot. Add standalone public routes to `src/routes/(marketing)/sitemap.xml/+server.ts`; private app routes belong in `static/robots.txt`, not the sitemap.

Every public page uses `SeoHead.svelte` for a unique title, description, canonical URL, Open Graph/Twitter metadata, and JSON-LD. The `(marketing)` route group prerenders public pages; the root remains server-rendered because it reads the session. `MarketingShell.svelte` owns public navigation and footer links, and `src/routes/+page.svelte` owns the signed-out landing page. Keep these public pages usable without JavaScript beyond the links and content, and validate their metadata and sitemap coverage in Playwright.

## Live conversation

The authenticated home screen starts a full-duplex conversation through `LiveConversationMachine`. Session creation uses the existing `/user/<uuid>/transition` proxy with `live.session.requested`; there is no separate live API. Provider order and credential vending live in the User Durable Object.

`LiveConversationMachine.ts` owns the entire feature: conversation lifecycle, protocol parsing, provider fallback, transcripts, Web Audio capture/playback, the command-executing callback actor, and the relay WebSocket, AWS Bedrock, and WebRTC connection machines with their I/O effects. Transcript fragments from the same speaker form one bubble per turn; the transcript pane scrolls and follows the latest text while the start, mute, interrupt, and end controls stay pinned. Use [XState transitions](https://stately.ai/docs/transitions) for transport callbacks and teardown; do not mirror those phases in adapter flags or split the feature into helper/actor/port modules.

Visual sharing uses the same machine/actor boundary. `getDisplayMedia()` starts screen sharing and `getUserMedia({ video })` starts camera sharing; the browser prompts on every screen-share attempt and requires transient user activation. The actor samples the selected `MediaStream` into a canvas at 1 FPS, encodes JPEG with `toBlob()`, and sends `input_video` frames over the relay transport. The machine context holds the active `MediaStream` for the preview; the actor owns the stream, video element, canvas, and frame timer, and stops them on source switch, track `ended`, transport teardown, or conversation end. Camera switching toggles `facingMode` between `environment` and `user`. The preview `<video>` uses a Svelte action that assigns `srcObject` only when the stream identity changes; a snapshot-wide `$effect` would clear and reassign it on every transcript/state update and flicker. Web capture is best-effort while the tab is active; unlike iOS, browsers do not provide a guaranteed background screen-capture mode.

Transcripts persist to the `agent-please-conversations` IndexedDB database keyed by `${userId}:${conversationId}`. The home screen shows the most recent conversations, `/conversations` lists recent-first history, and `/conversations/[conversationId]` renders the saved transcript with delete and continue actions. Continuing stores the bounded recent transcript in `sessionStorage['agent-please:continuation-context']`; the live page reads and clears it, then sends it as `context` on `live.session.requested`. The server adds that context to the provider's system instructions, creating a new live session rather than resuming the old audio connection. `ConversationHistoryMachine.ts` owns list/detail/delete state; keep it separate from the live transport lifecycle.

## PWA

`static/manifest.webmanifest` declares the installable app, and `src/app.html` links it plus the Apple touch icon and standalone-mode metadata. Icons are generated from `apps/agent-please/brand/logo/agent-please-mark.svg` into `static/icons/` and `static/apple-touch-icon.png`; regenerate them when the brand mark changes.

`src/service-worker/index.ts` is a thin runtime adapter. `serviceWorkerMachine.ts` owns the per-event install, activate, and fetch decisions as states and guards, with cache and network effects injected as ports. It precaches build output and static assets, serves cached assets first, uses the network for navigations, and falls back to `static/offline.html` when offline. It does not cache transition or authenticated HTML responses.

The service worker has its own `tsconfig.json` extending `$app/tsconfig/service-worker`; the root `tsconfig.json` excludes `src/service-worker`. Run `npx tsc --noEmit -p src/service-worker/tsconfig.json` when changing it. Service workers are bundled only for production, so validate the PWA against `npm run build` + `node build`, not the dev server.

## State and component organization

All state in JS/TS uses XState with `@xstate/svelte`, not only complex flows. Any value that changes over time belongs in a machine; components read `$snapshot` and send events. Side effects such as WebAuthn ceremonies and HTTP transition calls live inside machine actors. Do not add standalone API-client modules.

A cluster of mutable variables kept consistent by functions, or functions whose main job is to mutate those variables, is an unmodelled state machine. Replace it with states, events, payloads, and context. Prefer message passing between machines and actors over shared mutable flags, and never duplicate state in an actor or resource object.

SvelteKit server code follows the same rule. `+page.server.ts` and `+server.ts` files are thin actor adapters: they create the machine, wait for its final output, and return or throw it. Route-local machines own cache headers, request construction, response validation, and response mapping. `src/routes/_components/HomePageLoadMachine.ts` and the transition route's `TransitionProxyMachine.ts` are the examples. Pure guards and validators remain plain functions.

Page-level screens live in the route files themselves, not in components. The home screen is `src/routes/+page.svelte`; its sign-out machine lives in `src/routes/_components/`. The signed-in destinations are `/live`, `/link-device`, and `/settings`, grouped under `src/routes/(app)/` so a shared layout load can require a session and redirect signed-out visitors to `/login`. `src/lib/shared-components/organisms/AppShell.svelte` provides the responsive signed-in header and primary navigation; do not replace it with mobile-style back stacks. The auth screen is the route-group layout `src/routes/(auth)/+layout.svelte`, shared by `/login`, `/register`, and `/link`; its state machine lives in `src/routes/(auth)/_components/`. Navigate between screens with real anchors and URLs, and let the browser own back/forward history. Use the extra desktop width with multi-column layouts and keep the navigation usable at narrow widths.

The auth route reads `$snapshot` directly: `$snapshot.matches(...)` selects UI, `$snapshot.hasTag('busy')` drives busy state, and `$snapshot.context` supplies values. Do not derive a parallel `currentStateName`/`nestedState`/`isBusy` view model. Machine states carry the `busy` tag. Offline previews pass real machine snapshots created with `passkeyMachine.resolveState(...)` and `createInitialPasskeyContext(...)`; they do not maintain a second state representation.

`_components/` is for a route's state machines, tests, and subcomponents that are part of a page rather than the entire screen. Keep route-specific code flat in `src/routes/_components/`, not in a feature-level `lib/persistence/` or `lib/realtime/` folder. `src/lib/shared-components/` is only for UI shared by multiple unrelated routes, organized by atomic design (`atoms/`, `molecules/`, and `organisms/` when needed). `src/lib/authTypes.ts` contains shared type-only declarations. `/previews` renders the offline fixtures in development only.

`src/lib/assets/agent-please-mark.svg` and `favicon.svg` are symlinks into `apps/agent-please/brand/logo/`. Keep them as symlinks rather than copying the artwork. Vite's dev server allows the parent directory in `vite.config.ts`; the Docker builder copies `apps/agent-please/brand/` to `/brand/` so the same links resolve during image builds.

Primary Agent P artwork is 3D. `static/agent-p/` contains optimized WebP exports from `brand/explorations/nano-banana-3-poses-01/` and `nano-banana-3-playful-01/`, and `src/lib/agentPArt.ts` is the single source for their URLs and alt text. Use these renders for heroes, cards, and product storytelling; keep flat SVG for the brand mark, favicons, and product icons. Regenerate the exports when the approved pose set changes, and keep iOS/Android exports on the same poses.

Use native system font stacks; do not serve or fetch font files. Panda Jade is the web default: pale sage in light mode, neutral charcoal with jade accents in dark mode. Plum remains available for comparison on the development-only `/previews` page.

## Passkey frontend

`/login`, `/register`, and `/link` share one XState passkey machine. The primary action tries discoverable login. If the browser returns no assertion, the machine offers account creation or device linking. Account creation generates the UUID and profile values; no profile form is shown. Registration creates a session directly, so a newly registered user lands on the home screen.

Device linking uses a short-lived word code or QR code generated by an authenticated device. The new device claims the code through the pairing actor, creates a passkey for the same user, and receives a session. The QR payload is a `/link#code=...` URL; the fragment keeps the code out of HTTP requests and logs. The new device can also paste the words or scan the QR with its camera. `QrScannerMachine` owns the camera lifecycle (`requestingPermission`, `scanning`, and final `detected`/`failed` states); the Svelte action only hands the mounted `<video>` element to the machine. The Playwright regression uses a fake `MediaStream`, verifies the scanner reaches `readingQrCode`, and verifies cancellation stops every camera track.

The same-origin transition proxies at `src/routes/user/[userId]/transition/+server.ts` and `src/routes/pairing/[pairingId]/transition/+server.ts` share `src/routes/_components/TransitionProxyMachine.ts`, which forwards requests to the backend and preserves `Set-Cookie`. The browser never treats a WebAuthn assertion as a verified login; only successful `login.completed`, `registration.completed`, or `pairing.completed` responses enter the authenticated state.

`/settings` edits one account name that is written to both WebAuthn `user.name` and `user.displayName` without adding a profile step to registration. The value is a friendly account label, not a uniqueness key; the stable user handle and credential ID identify the account and passkey. `AccountSettingsMachine` saves through `account.profile.update` and then invokes `signalWebAuthnAccountMetadata`, which calls `PublicKeyCredential.signalCurrentUserDetails()` where supported. The signal is best-effort and account-wide, keyed by the stable user handle; it is not a per-passkey rename, and the UI must not promise that a provider will update its chooser. Account deletion is a confirmed `account.delete` flow: the backend deletes the account and clears the session cookie, then the client removes that user's IndexedDB conversations and continuation context and shows a signed-out completion state.

`/desktop/sign-in` reuses the auth layout for native-app browser handoff. `DesktopHandoffMachine` validates the app's state/PKCE/redirect parameters, creates a handoff through the same-origin `/desktop/handoff` proxy, waits for the passkey machine when the browser has no session, and returns a one-time code to the app's custom scheme or loopback callback. The callback must preserve the app's state. Never put a session token in that URL.

`src/routes/.well-known/assetlinks.json/+server.ts` declares the Android app for app links and passkeys. Keep its package name and signing-certificate fingerprints aligned with the Android app; add the Play App Signing fingerprint before release.

## Build and runtime

From this directory: `npm ci`, `npm run check`, `npm test`, `npm run build`.
From the repository root: `mise run agent-please-web-checks`, `mise run agent-please-web-watch`, `mise run agent-please-web-run`, `mise run agent-please-web-image`, and `mise run agent-please-web-validate`.

`agent-please-web-watch` starts the Vite dev server as the `agent-please-web-dev` daemon on port 5173. `agent-please-web-run` starts the production build as the `agent-please-web` daemon on port 8082. Manage both with `mise daemons ls`, `mise daemons logs <name>`, `mise daemons restart <name>`, and `mise daemons stop <name>`; do not launch them with ad-hoc background shell commands.

`npm run test:browser` builds first through its task and runs Playwright against the local SvelteKit server. The passkey suite covers mocked transition responses and a real Chromium virtual-authenticator WebAuthn ceremony. The live-conversation suite uses a cookie-gated local auth fixture and a fake relay socket to verify one bubble per speaker turn, transcript autoscroll, pinned controls, and screen/camera preview controls with camera switching. Browser media APIs are stubbed with canvas capture streams; unit tests cover the `input_video` relay payload and visual state-machine commands. The conversation-history suite verifies IndexedDB persistence, recent-first history, transcript detail, continuation context on the next `live.session.requested`, and deletion. The account-settings suite verifies the metadata save request, the best-effort WebAuthn signal payload, server-error presentation, and the confirmed account-deletion flow. The PWA suite verifies the manifest, icons, service worker registration, and offline fallback. Set `PLAYWRIGHT_BASE_URL` only when intentionally testing an existing server. Production runs `node build` with `HOST`, `PORT`, `ORIGIN`, and `AGENT_PLEASE_AUTH_API_URL`.

The production namespace has no Pod Security enforcement because Shipwright's BuildKit pods need unconfined AppArmor and seccomp profiles. The application container itself remains restricted-compatible.
