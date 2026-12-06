# Agent Please Android

Native Android shell for Agent Please. Kotlin, Jetpack Compose, Material 3, and
state machines mirroring the web/iOS architecture. The application ID is
`com.atmzaiinformationtechnologyltd.agentplease`.

## Source layout

Mirror the web route hierarchy and iOS feature folders:

- `MainActivity.kt` — activity entry point, deep links, and composition root.
- `app/AgentPleaseRootScreen.kt` — root navigation and machine composition.
- `routes/auth/` — auth machine, actors, passkey ceremonies, QR scanner.
- `routes/counter/` — counter machine and its Room-backed local-store actor in `CounterMachine.kt`, the live actor factory, Room database/DAO/entities, realtime machine, synchronization machine, and screen. The feature folder is flat; there are no `persistence/` or `Realtime/` subfolders.
- `routes/counter/DeviceEnrollment/` — nested route, pairing machine, QR rendering, screen.
- `shared/transport/` — generated OpenAPI bindings and the transition transport.
- `shared/theme/` — brand-token Material color schemes.
- `components/atoms|organisms/` — reusable native controls, promoted only after
  a second consumer exists. Route-specific UI stays in its route folder.

## State machines

Every lifecycle uses the same explicit XState model as the web and iOS apps:
nested `State`, `Event`, `Effect`, `Transition`, and `Actors` types; a pure
`transition(from:on:)`; and a single `send(event)` entry point. State-specific
payloads live in the state variants. The machine executes effects through its
`Actors`, which are thin I/O wrappers only.

Do not add helper functions for state, mapping, or formatting logic. Inline
`when` expressions and calculations at the call site; decisions belong in
transition cases, and side effects belong in the machine's effect loop. Pure
data conversions may be value-type methods. Composable decomposition is allowed
only for UI structure.

Compose machines at the call site, in the composable that uses them. There are
no ViewModels, DI containers, or service locators. Pass `Context`, `Activity`,
and other platform capabilities directly into the actor factory at the
composition site. `remember` scopes the machine to the composition; `LaunchedEffect`
sends the initial event.

Tests drive the real machines through `send()` with actor lambdas colocated in
the test file. Do not create a shared fake store that reimplements persistence
or production state.

## Offline-first counter persistence

Room is the counter's local source of truth. `CounterDatabase`, the DAO, and
the entities live beside `CounterMachine` in `routes/counter/` with three tables:
`acknowledged_counter` (the last server-acknowledged user/counter/version),
`counter_local_mutations` (the optimistic +1 rows), and `counter_outbox`
(durable command ids and retry attempts). `RoomCounterLocalStoreActor` is
defined in `CounterMachine.kt` alongside the machine it serves; it is the
Room-backed effect actor, not a ViewModel. Its `enqueueIncrement` inserts the
local mutation and its outbox entry in one `withTransaction` block. The UI
projection is the acknowledged counter plus the local mutation count, observed
as a Room `Flow`.

Synchronization uses the stable outbox `commandId` for every attempt. The
sync actor drains the outbox in order, then reads `counter.read` and persists
the authoritative snapshot; entries enqueued during the drain are sent before
the final read. The server response is an absolute snapshot, so acknowledging
the same command twice cannot double-apply it. `CounterPersistenceReducer`
keeps acknowledgements and remote snapshots from regressing a newer version.
A network failure or HTTP 5xx leaves the outbox intact and schedules backoff;
a definitive rejection removes the mutation/outbox and fetches authoritative
state before surfacing the server's error message.

Synchronization is single-flight: a request arriving during a pass queues
exactly one follow-up pass after it completes. `Effect.Start` only observes
the local projection and starts realtime; it never reads the network directly.
Initial loads, reconnects, and realtime versions all request the same
synchronization path, which drains the outbox before reading the authoritative
snapshot. Realtime frames are never applied directly to UI state and never
persist an absolute counter. Their version only triggers synchronization when
it is newer than the acknowledged projection, preventing a realtime value that
already includes a pending increment from being counted again. Room uses KSP
(`room` and `ksp` entries in `gradle/libs.versions.toml`).

## API bindings

`app/openapi.yaml` symlinks the backend's contract. The OpenAPI Generator Gradle
plugin generates the full Kotlin client into `app/build/generated/openapi` at
build time; never hand-write parallel DTOs. The generated client uses Retrofit,
OkHttp, and Gson because the generator's kotlinx.serialization output cannot
compile its `@Contextual Any` empty-payload fields. App-owned models still use
kotlinx.serialization.

`TransitionTransportMachine` owns request construction, generated oneOf
mapping, and upstream error mapping as an `Idle → Sending → Succeeded/Failed`
machine. Callers invoke its `perform` entry points directly; the OkHttp actor is
built in `AgentPleaseRootRoute` and passed to the feature machines. There is no
transport wrapper or service locator.

`SessionCookieJar` is a `CookieJarMachine` with `Restoring`/`Ready` states and
persistence/delivery effects; the OkHttp `CookieJar` is only its adapter. Sessions persist in private
`SharedPreferences`.

## Passkeys and device linking

Credential Manager handles registration and authentication with relying party
`agentp.lease`. `AuthMachine` owns every ceremony state; the actor factory in
`AuthMachineLiveActors.kt` performs the platform calls. Android produces
`android:apk-key-hash:<sha256>` WebAuthn origins, so the Worker must include
those origins in `WEBAUTHN_ANDROID_ORIGINS` (comma-separated).

The web app serves `/.well-known/assetlinks.json` with this app's package name
and signing-certificate fingerprints for both app links and passkeys. The
current entry is the local debug keystore. Before release, add the Play App
Signing certificate fingerprint to that route and to the production
`WEBAUTHN_ANDROID_ORIGINS` value; otherwise release passkeys will not verify.

`MainActivity` handles `https://agentp.lease/link` app links and forwards the
URL to `AuthMachine` as a `LinkRequested` event. Pairing codes normalize to the
same word-code form as web/iOS.

## UI

Use native Material 3 controls and platform behavior; do not build custom
lookalikes for uniformity. Brand tokens come from
`apps/agent-please/brand/tokens/agent-please.tokens.json`, and Agent P artwork is
exported from `apps/agent-please/brand/agent-p/agent-p-concept.svg` into
`app/src/main/res/drawable-nodpi/`.

Every screen and component file includes `@Preview` coverage using explicit
machine states and offline fixtures. Camera/permission lifecycle belongs to
`QrCodeScannerMachine`; the Compose component only supplies the native preview
surface and permission launcher.

## Build and test

Java 25 is declared in the root `mise.toml`. The Android SDK is discovered from
`ANDROID_HOME`, `~/Library/Android/sdk` (macOS), or `~/Android/Sdk` (Linux).

From this directory:

- `./gradlew :app:assembleDebug`
- `./gradlew :app:testDebugUnitTest`

From the repository root:

- `mise run agent-please-android-build`
- `mise run agent-please-android-test`
- `mise run agent-please-android-checks`

Unit tests cover every meaningful machine transition and the generated
transport's request/response mapping. The debug APK is
`app/build/outputs/apk/debug/app-debug.apk`.