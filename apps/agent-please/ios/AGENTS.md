# Agent Please iOS

The iOS app is a thin shell around the local `AgentPleaseFeature` Swift package. Open `Package.swift` in VS Code or Xcode to build the package with the Swift extension; the app target in `agent-please-ios.xcodeproj` only hosts `AgentPleaseRootView`.

## Source layout

Mirror the web app's route hierarchy and shared-component tiers:

- `App/` — the root view, app composition, and `AppNavigationMachine`, which owns the signed-in `NavigationStack` path.
- `Routes/Auth/` — the auth route, its machine, passkey actors, and QR scanner.
- `Routes/Home/` — the signed-in home route, its sign-out machine, and screen.
- `Routes/DeviceEnrollment/` — the device-linking route, its machine, and QR rendering.
- `agent-please-ios/Assets.xcassets/AppIcon.appiconset/` — panda-face app icons generated from `apps/agent-please/brand/explorations/nano-banana-3-panda-face-icons-01/`; keep every required iPhone, iPad, and marketing size present and opaque.
- `Routes/Settings/` — WebAuthn account metadata editing and confirmed account deletion. `AccountSettingsMachine` writes one user-entered value to both `user.name` and `user.displayName`, then asks `ASCredentialDataManager` to update the account name where supported; this is account-wide, best-effort metadata synchronization, not a per-passkey rename. The value is not a uniqueness key. Deletion calls `account.delete`, removes the user's local `conversations.json` records and `agent_please_session` cookies, then returns the root auth machine to signed-out. The screen links the public privacy, terms, account-deletion, and support pages.
- `Routes/RemoteAgent/` — the direct desktop-control route. `RemoteAgentClientMachine` owns connection and task-control state; `RemoteAgentScreen` renders it and sends events. The client uses the same newline-delimited JSON protocol as the macOS listener. `RemoteAgentWebRTCMachine` owns the WebRTC peer, the signaling child machine, and a loopback TCP pipe; `RemoteAgentSignalingMachine` exchanges presence and SDP through the authenticated Durable Object WebSocket. Once the data channel opens, the existing client connects to the local pipe, so the protocol and task machine are unchanged. WireGuard is a fallback only if WebRTC cannot meet a concrete requirement.
- `Routes/Live/` — `LiveConversationMachine.swift` (state, actor factories, nested audio/WebRTC resource state machines, and platform resource bridges) and `LiveConversationScreen.swift`. Transport and audio resources are held in machine context; there are no manager actors or helper files. Transcript fragments from one speaker form one bubble per turn; the transcript scrolls independently and follows new text while the call controls stay pinned below it. `ConversationStore` saves transcripts to an app-private `conversations.json` keyed by user and conversation id; `ConversationHistoryMachine` owns recent-first list/delete state and the history/detail screens. Continuing starts a new live session with a bounded recent transcript in `SessionRequest.context`.
- Live microphone mute is a `MicrophoneMode` in machine context, not a capture-engine stop. The transition drops captured audio while muted and resets to `.live` on a new session, so the transport stays connected and background audio never reaches the provider. Keep the Mute/Unmute control in the active-conversation controls on iOS, Android, and web.
- `Routes/Live/ScreenCaptureMachine.swift` owns the iOS 27 ScreenCaptureKit slice. `ScreenCaptureSource.fullDisplay` presents the system picker with `present()` and is the only capture path exposed in the UI; the agent needs the user's whole display, including other apps, so there is no "share app only" control. The machine retains the `.inApp` path for callers that explicitly need it. Its actor owns `SCStream` and emits `CapturedVideoFrame` values (`jpegData`, `Date` timestamp, and source) through a latest-frame-wins `AsyncStream<CapturedVideoFrame>`, paced by `Configuration.maximumFramesPerSecond` (default 1). Picker and stream delegate callbacks hop to the main actor with `Task { @MainActor ... }`; do not use `MainActor.assumeIsolated`, because these callbacks are not guaranteed to arrive on the main thread. `LiveConversationScreen` composes the capture machine and forwards frames to `LiveConversationMachine.send(_:)`; the live machine owns session-aware delivery over its transport and does not own picker or stream callbacks. Screen capture is device-only because the installed simulator SDK has no ScreenCaptureKit module; simulator builds keep the pure machine and report it unavailable rather than using ReplayKit.
- Background capture is a declared capability, not a best-effort background task. The app target uses `INFOPLIST_FILE = Info.plist` (at the iOS project root, outside the resources folder) with `UIBackgroundModes` set to `audio` and `screen-capture`, so the live conversation and ScreenCaptureKit stream can continue while the user is in another app. The generated Info.plist merges these values with the `INFOPLIST_KEY_*` settings. Do not send a stop event on `scenePhase == .background`; `ScreenCaptureMachine.transition` intentionally keeps `.capturing` on `.applicationDidEnterBackground`. Navigating away from the live route still stops capture through `.onDisappear`.
- `CameraCaptureMachine.swift` owns AVFoundation camera capture. It uses an `AVCaptureSession` with the back wide-angle camera by default and can switch to the front camera by reconfiguring that same session, a native 4:2:0 video-data output, a 1 FPS frame pacer, and JPEG frames sent through the same `videoFrameCaptured` path as screen sharing. The `CameraFacing` payload lives in the `.starting`/`.capturing` states; `switchCameraRequested` starts the opposite camera and the resource removes the old input/output before binding the new one. `AVCaptureSession.startRunning()` and configuration run on a serial queue, never the main actor. `CameraPreview` is the `AVCaptureVideoPreviewLayer` backing a SwiftUI `UIViewRepresentable`. Camera capture is foreground-only: backgrounding stops it even though screen capture continues, and starting one visual source stops the other to avoid double frame cost. The live screen keeps a compact face/status header and flexible transcript so the camera preview and controls do not crowd it. Update `INFOPLIST_KEY_NSCameraUsageDescription` when the camera's purpose changes; it covers both QR scanning and live camera context.
- `AgentPleaseUITests/` — XCUITest coverage for app-level behavior that package tests cannot reach. The audio regression test launches with `AGENT_PLEASE_AUDIO_REGRESSION_TEST=1`, exits after 200 captured buffers, and stays alive on failure so the test can distinguish a broken capture path from a successful run. The passkey test drives Apple's `AuthenticationServicesUI` modal and posts `com.apple.BiometricKit_Sim.pearl.match` through `notify`, so simulator Face ID needs no human input. `LiveStartupUITests` is the autonomous simulator smoke test: it signs in, starts a live conversation, asserts startup stays below 15 seconds, verifies the simulator's capture-unavailable state, and exercises mute. `ScreenCaptureUITests` is the manual physical-device counterpart for the native picker/stream path; run it only with `AGENT_PLEASE_DEVICE_SCREEN_CAPTURE_TEST=1` because it requires passkey authentication on a real device.
- `Shared/Theme/` and `Shared/Transport/` — brand tokens and the generated-client transport.
- `SharedComponents/Atoms/`, `SharedComponents/Molecules/`, `SharedComponents/Organisms/` — reusable UI, promoted only after a second consumer exists. Route-specific UI stays in its route folder.
- Tests are colocated in each feature's `Tests/` directory with `.test.swift` names. Package.swift gives each test directory its own test target and excludes it from the production target.

## State machines

Model every lifecycle as an explicit state machine, following the quiz app's `QuizListMachine` pattern and XState's `(state, event) -> (state, effects)` model:

- A machine is an `@MainActor @Observable final class` with a nested `State` enum, `Event` enum, `Effect` enum, and `Transition` struct.
- `send(_:)` is the only entry point. It calls a pure static `transition(from:on:)`, stores the returned state, and runs the returned effect.
- State-specific payloads live in the state cases. Do not add boolean flags for mutually exclusive modes; add a state case instead.
- Nest payload types inside the machine that owns them, as `QuizListMachine.QuizMachine.Quiz` does. Do not create a shared `Models` grab-bag.
- Define effect implementations as an `Actors` struct of async closures on the machine, mirroring XState's `setup({ actors })`. Live actor factories are colocated in `LiveConversationMachine.swift`; they are stateless effect executors and must not own connection lifecycle state.
- Do not spread protocol mapping, fallback policy, or formatting across free/static helper functions. `LiveConversationMachine.transition` owns protocol parsing and fallback decisions; use nested or parallel machines for independent transport/audio lifecycles, and leave resource classes as I/O actors only.
- Treat a cluster of mutable resource fields as a state-machine smell. `AudioEngineResource` has parallel session/engine/capture/playback/interruption states; `WebRTCDelegate` has explicit offer/connection/data-channel states. Both use pure transitions and effect executors. Resource classes may hold platform handles, but they must not be parallel state holders with `isConfigured`, continuation, and task flags kept in sync by methods.
- Never add sleeps, timeouts, or polling to make a race disappear. Model the completion as an event and let the transition decide the next effect; tests may wait on observable state with XCTest's condition-based waits. Large if/else blocks over lifecycle modes belong in the transition table, not in the effect runner.
- Keep HTTP serialization in the generic `TransitionTransport`. Actor implementations validate the response and decide the next event; the transport must not decide which response an operation expects.
- Views are thin adapters: they render `machine.state` and call `machine.send(_:)`. Camera/UIKit lifecycle code belongs in a scanner machine, not in view-controller flags.
- Follow [Apple's AVCam isolation pattern](https://developer.apple.com/documentation/avfoundation/avcam-building-a-camera-app): the scanner machine decides when to start or stop, and its invoked actor only performs capture-session configuration and I/O off the main thread. Do not infer lifecycle state from session properties. Attach the preview layer and publish UI state on the main actor.

## iOS 27 audio and WebRTC

Use the non-deprecated AVFAudio APIs: `AVAudioPlayerNode.playAudio()`, `AVAudioEngine.connectNode(_:to:format:)`, and `AVAudioNode.installAudioTap(onBus:bufferSize:format:tapProvider:)`. The tap provider is `@Sendable` and receives `AVReadOnlyAudioPCMBuffer`; copy it with `AVAudioPCMBuffer(copying:)` and protect the lazily created `AVAudioConverter` with `OSAllocatedUnfairLock`, returning `Data` from the lock so no non-Sendable buffer crosses the concurrency boundary.

Handle audio interruptions with `AVAudioSession.didBecomeInactiveNotification` and `AVAudioSession.resumptionRecommendationNotification`. Ignore `.app` deactivation, map `.system` interruption to `.interruptionBegan`, and map the new `AVAudioSession.ResumptionContext.recommendation` to `.interruptionEnded(shouldResume:)`.

Do not call `RTCAudioSession.setCategory` or other potentially blocking audio-session work on the main actor. The WebRTC helper configures it on a global queue; failing to do so produces Xcode's `AVAudioSession Hang Risk` runtime issue and can freeze the UI.

Prepare WebRTC lazily. Relay providers (Vertex Gemini and Amazon Nova Sonic) must not wait for ICE gathering before starting a session. `createSession` first asks the server without an SDP offer; only a `missing_sdp_offer` failure prepares WebRTC and retries with the offer. This keeps the default Vertex path fast and avoids spending the ICE-gathering timeout on a transport that will be discarded.

## UI and previews

Use the signed-in `NavigationStack` in `AgentPleaseRootView` for pushed routes; child screens must not add their own `NavigationStack`. `AppNavigationMachine` owns the path: home sends destination events, SwiftUI path changes send `.pathChanged`, and screen Done/Dismiss actions send `.backRequested`. Derive presentation from the owning machine and send a back event when SwiftUI pops the destination; do not keep a parallel navigation flag.

Use the brand tokens and Agent P artwork from `apps/agent-please/brand/`. The Swift package carries generated PNG exports in `Sources/AgentPleaseFeature/Resources/Assets.xcassets`; the current `AgentP` image is the 3D welcome pose exported from `brand/explorations/nano-banana-3-poses-01/`. Keep the editable source and generation manifest in `brand/`, and keep flat SVG for icons rather than screen illustrations.

Let native routes fill the screen rather than wrapping the whole page in a card. Keep content within safe areas and readable on wide displays; reserve cards for discrete sections.

Every screen file includes `#Preview` coverage for its meaningful states. Previews use explicit machine states and injected actors, not network calls. Keep native system typography and avoid downloading fonts.

## Passkeys and device linking

Passkeys use AuthenticationServices with relying party `agentp.lease`. The app target carries `webcredentials:agentp.lease` in `agent-please-ios.entitlements`, and the web app serves the matching `/.well-known/apple-app-site-association` document. Keep the app identifier in that document aligned with `PRODUCT_BUNDLE_IDENTIFIER` and `DEVELOPMENT_TEAM`.

For UIKit, provide AuthenticationServices with the key window of a foreground-active scene as the [presentation anchor](https://developer.apple.com/documentation/authenticationservices/asauthorizationcontrollerpresentationcontextproviding/presentationanchor(for:)). If none exists, return a presentation error rather than creating an unattached window.

The API contract lives at `apps/agent-please/durable-object/openapi.yaml`. The package symlinks it into the target and generates the Swift client with Swift OpenAPI Generator at build time. Do not hand-write parallel API DTOs. `TransitionTransportMachine` builds generated request inputs in its initial transition and maps generated outputs to terminal states carrying the result or error. The effect runner only calls the generated client and feeds its completion back to the machine. Each call has its own request state; no shared transport actor tracks requests in parallel.

`AccountSettingsMachine` uses `ASCredentialDataManager.reportPublicKeyCredentialUpdate(relyingPartyIdentifier:userHandle:newName:)` after the server saves the account profile. The user handle is the UTF-8 bytes of the stable user id, matching registration. Provider updates are best-effort; there is no per-credential native rename API.

`HomeMachine` owns the signed-in home state and sign-out lifecycle. It calls `session.ended` through `TransitionTransport`; the root view clears `AuthMachine` after the home machine reaches `signedOut`. The signed-in home also embeds a `ConversationHistoryMachine` for the recent-first conversation section; `AppNavigationMachine` routes to full history, transcript detail, and continuation into a new live session.

## Build and test

The package minimum is iOS 27.0, matching the ScreenCaptureKit floor. The
Xcode app/test targets also use iOS 27.0.

From this directory:

- `swift build`
- `swift test`

From the repository root, use the `agent-please-ios-*` mise tasks when available. The app target can also be built from `agent-please-ios.xcodeproj`.

**Zero warnings and errors is required on every change.** Run the local package checks, simulator app build, and simulator UI tests before considering work complete:

- `mise run agent-please-ios-checks`
- `mise run agent-please-ios-app-build`
- `mise run agent-please-ios-app-test`

Also build the physical-device target when touching device-only code (`ScreenCaptureKit`, camera, passkeys, audio):

```sh
xcodebuild -project agent-please-ios.xcodeproj \
  -scheme agent-please-ios \
  -destination 'platform=iOS,id=<device-udid>' \
  -allowProvisioningUpdates \
  -skipPackagePluginValidation \
  -skipMacroValidation \
  build
```

Xcode's Issue Navigator must be empty of project warnings and errors; fix deprecations and runtime issues at their source rather than suppressing them. The only acceptable build output is Apple's tooling-level `appintentsmetadataprocessor` notice, not a source warning.

- `mise run agent-please-ios-app-build` builds a signed simulator app. It passes
  `-skipPackagePluginValidation -skipMacroValidation` because Xcode 27 rejects
  the AWS Smithy build-tool plugin before compiling the app; the package itself
  builds and tests successfully. Keep `CODE_SIGNING_ALLOWED=YES`: a
  `CODE_SIGNING_ALLOWED=NO` build has no application identifier and WebAuthn
  fails with "The calling process does not have an application identifier."
- `mise run agent-please-ios-app-run` installs and launches on the booted
  simulator. Boot a simulator first and open Device Hub to interact with it.
  The task sets `AGENT_PLEASE_API_BASE_URL` (default `http://localhost:8787`)
  through `SIMCTL_CHILD_*`; DEBUG builds read it so pairing uses the local
  Durable Object instead of production. Release builds ignore it.
- `mise run agent-please-ios-app-test` runs the XCUITest target on the booted
  simulator. It grants microphone permission and runs the audio regression test
  and simulator-Face-ID passkey sign-in. Both flows complete without a human.