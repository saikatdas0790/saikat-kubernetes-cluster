# Agent Please Android

Native Android shell for Agent Please. Kotlin, Jetpack Compose, Material 3, and
state machines mirroring the web/iOS architecture. The application ID is
`com.atmzaiinformationtechnologyltd.agentplease`.

## Source layout

Mirror the web route hierarchy and iOS feature folders:

- `MainActivity.kt` — activity entry point, deep links, and composition root.
- `app/AgentPleaseRootScreen.kt` — root navigation and machine composition.
- `routes/auth/` — auth machine, actors, passkey ceremonies, QR scanner.
- `routes/home/` — signed-in home machine and screen.
- `routes/deviceenrollment/` — device-linking route, pairing machine, QR rendering, screen.
- `routes/settings/` — WebAuthn account metadata editing and confirmed account deletion. `AccountSettingsMachine` writes one user-entered value to both `user.name` and `user.displayName`, then sends `SignalCurrentUserDetailsRequest` on Android 15+ where Credential Manager supports it; the signal is account-wide and best-effort, not a per-passkey rename. The value is not a uniqueness key. Deletion calls `account.delete`, removes the user's local `conversations.json` records, clears the shared `SessionCookieJar`, and returns the root auth machine to signed-out.
- `routes/live/` — `LiveConversationMachine.kt` owns state, transitions, transport actors, and audio actors; `LiveConversationScreen.kt` is the UI. Transcript fragments from one speaker form one bubble per turn; the transcript scrolls independently and follows new text while the call controls stay pinned below it. `ConversationStore` saves transcripts to app-private `conversations.json`; `ConversationHistoryMachine` owns recent-first list/delete state, and the history/detail composables use it for local transcript review and deletion. Continuing starts a new live session with a bounded recent transcript passed as `LiveSessionRequest.context`. Microphone mute is part of the active `Conversation` and drops `SendAudio` effects without stopping capture or transport; every active state exposes the Mute/Unmute control. The machine owns background audio through session-creation and stop effects; `LiveConversationService` is a `microphone|mediaPlayback` foreground service started by an effect and stopped on every conversation exit path, so the microphone and voice playback continue when another app is in the foreground. `VisualCaptureMachine.kt` owns screen/camera state, and `VisualCaptureScreen.kt` renders the controls and CameraX preview. Screen sharing uses MediaProjection with a separate media-projection foreground service; camera sharing uses CameraX and is foreground-only. Both sample 1 FPS JPEG frames that flow through `LiveConversationMachine.Event.VisualFrameCaptured` to relay `input_video`; camera switching rebinds CameraX. The visual state remains `Starting` until the first frame arrives, so a camera switch cannot race the camera's initial open; frames are stamped with the capture generation and emitted only while the machine is `Active`, with stale frames dropped rather than drained as cleanup. The layout places the visual preview above the flexible transcript and pins the controls below it. Tests are separate.
- `res/mipmap-anydpi/ic_launcher*.xml` and `res/drawable/ic_launcher_*.xml` — the launcher uses the approved panda-face adaptive icon: a teal background and the transparent foreground in `drawable-xxxhdpi/ic_launcher_foreground_image.png`. Keep the face inside the adaptive-icon safe zone and regenerate from `apps/agent-please/brand/explorations/nano-banana-3-panda-face-icons-01/` when the brand mark changes.
- `shared/transport/` — generated OpenAPI bindings and the transition transport. `SessionCookieJar` persists cookies in the `agent_please_session` shared preferences; `res/xml/data_extraction_rules.xml` and `backup_rules.xml` exclude that store and `conversations.json` from cloud backup and device transfer so session tokens and transcripts do not migrate through Android backup. Settings links the public privacy, terms, account-deletion, and support pages.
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

A cluster of mutable variables kept consistent by functions, or functions whose
main job is to mutate those variables, is an unmodelled state machine. Replace it
with states, events, payloads, and context. Prefer message passing between
machines and actors over shared mutable flags; never duplicate state in an
actor or resource object merely because it is convenient.

Compose machines at the call site, in the composable that uses them. There are
no ViewModels, DI containers, or service locators. Pass `Context`, `Activity`,
and other platform capabilities directly into the actor factory at the
composition site. `remember` scopes the machine to the composition; `LaunchedEffect`
sends the initial event.

Tests drive the real machines through `send()` with actor lambdas colocated in
the test file. Do not create a shared fake store that reimplements persistence
or production state.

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

Live sessions are created by sending `live.session.requested` through the
existing `/user/{userId}/transition` endpoint, not a separate live API base
URL. `LiveConversationMachine` owns the transport lifecycle; relay, AWS, and
WebRTC transports are raw I/O adapters that emit opened/message/closed/failed
events and leave connection-state decisions to the machine.

`SessionCookieJar` is a `CookieJarMachine` with `Restoring`/`Ready` states and
persistence/delivery effects; the OkHttp `CookieJar` is only its adapter. Sessions persist in private
`SharedPreferences`.

## Passkeys and device linking

Credential Manager handles registration and authentication with relying party
`agentp.lease`. `AuthMachine.kt` owns every ceremony state, its ceremony types,
and the actor factory that performs the platform calls. Android produces
`android:apk-key-hash:<sha256>` WebAuthn origins, so the Worker must include
those origins in `WEBAUTHN_ANDROID_ORIGINS` (comma-separated).

The web app serves `/.well-known/assetlinks.json` with this app's package name
and signing-certificate fingerprints for both app links and passkeys. The
current entry is the local debug keystore. Before release, add the Play App
Signing certificate fingerprint to that route and to the production
`WEBAUTHN_ANDROID_ORIGINS` value; otherwise release passkeys will not verify.

Credential Manager's Signal API is available on Android 15+ (API 35) with credentials 1.6.0+. `SignalCurrentUserDetailsRequest` carries `rpId`, the base64url-encoded user handle, `user.name`, and `user.displayName`; the user handle is the UTF-8 bytes of the stable user id, matching registration. Provider updates are best-effort and rate-limited, and there is no per-credential native rename API.

`MainActivity` handles `https://agentp.lease/link` app links and forwards the
URL to `AuthMachine` as a `LinkRequested` event. Pairing codes normalize to the
same word-code form as web/iOS.

## UI

Use native Material 3 controls and platform behavior; do not build custom
lookalikes for uniformity. Brand tokens come from
`apps/agent-please/brand/tokens/agent-please.tokens.json`, and Agent P artwork is
exported into `app/src/main/res/drawable-nodpi/`. The current `agent_p` image is
the 3D welcome pose exported from
`apps/agent-please/brand/explorations/nano-banana-3-poses-01/`; keep flat SVG for
icons rather than screen illustrations.

Every screen and component file includes `@Preview` coverage using explicit
machine states and offline fixtures. Camera/permission lifecycle belongs to
`QrCodeScannerMachine`; the Compose component only supplies the native preview
surface and permission launcher.

`AgentPleaseRootRoute` owns the Navigation Compose back stack. Route-level
Done/Close actions must call the route's `onBack` (which pops the stack), not only
send a machine event that resets the screen in place. System back and top-bar
back must reach the same destination. The signed-in home includes recent
conversations, and the `history/{userId}` and
`conversation/{userId}/{conversationId}` routes open the full list and transcript
detail. The live route accepts an optional `context` query argument for
continuation.

## Build and test

Java 25 is declared in the root `mise.toml`. The Android SDK is discovered from
`ANDROID_HOME`, `~/Library/Android/sdk` (macOS), or `~/Android/Sdk` (Linux).

From this directory:

- `./gradlew :app:assembleDebug`
- `./gradlew :app:testDebugUnitTest`
- `./gradlew :app:connectedDebugAndroidTest` (emulator or connected device)

From the repository root:

- `mise run agent-please-android-build`
- `mise run agent-please-android-test`
- `mise run agent-please-android-checks`
- `mise run agent-please-android-ui-test`
- `mise run agent-please-android-emulator`
- `mise run agent-please-android-emulator-pin`

Unit tests cover every meaningful machine transition, visual frame transport,
background-audio lifecycle effects, and the generated transport's
request/response mapping. Instrumentation tests cover the native visual
controls, real CameraX frame capture, preview streaming and camera switching,
the foreground service surviving backgrounding, and real MediaProjection
capture including background continuation. The MediaProjection test drives
the system permission dialog and uses the debug-only
`ScreenCaptureTestActivity`; no signing-in is required. The debug APK is
`app/build/outputs/apk/debug/app-debug.apk`.

**Zero warnings and errors is required on every change.** Run
`mise run agent-please-android-checks` (which also runs `lintDebug`) before
considering work complete, and fix every Kotlin, lint, and generated-code
warning at its source rather than suppressing it.

## Emulator validation

`agent-please-android-emulator` starts the `Resizable_Experimental` AVD with
Quick Boot enabled. Do not pass `-no-snapshot-save`, `-wipe-data`, or a different
GPU renderer: those force cold boots and discard the state that makes passkey
validation repeatable. Let the emulator shut down normally so its snapshot is
saved, then reuse the same AVD.

`agent-please-android-emulator-pin` sets the emulator-only test PIN to `1234`
and wakes the device. For passkey testing, enroll a fingerprint once through
Settings -> Security & privacy -> Device unlock -> Fingerprint, then use the
emulator's Extended controls -> Fingerprint -> Touch sensor (or
`adb -e emu finger touch 1`, followed by `adb -e emu finger remove 1` during
enrollment). The virtual touch sensor is the Android equivalent of the iOS
simulator Face ID automation.