# Agent Please iOS

The iOS app is a thin shell around the local `AgentPleaseFeature` Swift package. Open `Package.swift` in VS Code or Xcode to build the package with the Swift extension; the app target in `agent-please-ios.xcodeproj` only hosts `AgentPleaseRootView`.

## Source layout

Mirror the web app's route hierarchy and shared-component tiers:

- `App/` — the root view and app composition.
- `Routes/Auth/` — the auth route, its machine, passkey actors, and QR scanner.
- `Routes/Counter/` — the counter route and its machine.
- `Routes/Counter/DeviceEnrollment/` — the nested device-linking route, its machine, and QR rendering.
- `Shared/Theme/` and `Shared/Transport/` — brand tokens and the generated-client transport.
- `SharedComponents/Atoms/`, `SharedComponents/Molecules/`, `SharedComponents/Organisms/` — reusable UI, promoted only after a second consumer exists. Route-specific UI stays in its route folder.

## State machines

Model every lifecycle as an explicit state machine, following the quiz app's `QuizListMachine` pattern and XState's `(state, event) -> (state, effects)` model:

- A machine is an `@MainActor @Observable final class` with a nested `State` enum, `Event` enum, `Effect` enum, and `Transition` struct.
- `send(_:)` is the only entry point. It calls a pure static `transition(from:on:)`, stores the returned state, and runs the returned effect.
- State-specific payloads live in the state cases. Do not add boolean flags for mutually exclusive modes; add a state case instead.
- Nest payload types inside the machine that owns them, as `QuizListMachine.QuizMachine.Quiz` does. Do not create a shared `Models` grab-bag.
- Define effect implementations as an `Actors` struct of async closures on the machine, mirroring XState's `setup({ actors })`. Live actor factories sit beside the machine in `Machine+LiveActors.swift`.
- Keep HTTP serialization in the generic `TransitionTransport`. Actor implementations validate the response and decide the next event; the transport must not decide which response an operation expects.
- Views are thin adapters: they render `machine.state` and call `machine.send(_:)`. Camera/UIKit lifecycle code belongs in a scanner machine, not in view-controller flags.
- Follow [Apple's AVCam isolation pattern](https://developer.apple.com/documentation/avfoundation/avcam-building-a-camera-app): the scanner machine decides when to start or stop, and its invoked actor only performs capture-session configuration and I/O off the main thread. Do not infer lifecycle state from session properties. Attach the preview layer and publish UI state on the main actor.

## UI and previews

Use native SwiftUI `NavigationStack` destinations for pushed routes. Derive presentation from the owning machine and send a back event when SwiftUI pops the destination; do not keep a parallel navigation flag.

Use the brand tokens and Agent P artwork from `apps/agent-please/brand/`. The Swift package carries generated PNG exports in `Sources/AgentPleaseFeature/Resources/Assets.xcassets`; keep the editable SVG source in `brand/`.

Let native routes fill the screen rather than wrapping the whole page in a card. Keep content within safe areas and readable on wide displays; reserve cards for discrete sections.

Every screen file includes `#Preview` coverage for its meaningful states. Previews use explicit machine states and injected actors, not network calls. Keep native system typography and avoid downloading fonts.

## Passkeys and device linking

Passkeys use AuthenticationServices with relying party `agentp.lease`. The app target carries `webcredentials:agentp.lease` in `agent-please-ios.entitlements`, and the web app serves the matching `/.well-known/apple-app-site-association` document. Keep the app identifier in that document aligned with `PRODUCT_BUNDLE_IDENTIFIER` and `DEVELOPMENT_TEAM`.

The API contract lives at `apps/agent-please/durable-object/openapi.yaml`. The package symlinks it into the target and generates the Swift client with Swift OpenAPI Generator at build time. Do not hand-write parallel API DTOs.

The contract includes `realtime.ticket.requested` for the backend's hibernatable WebSocket endpoint, and `UserTransition`/`UserTransitionResult` expose it. The native client opens the socket for live counter updates; increments and reads still use the transition API.

## Realtime counter

`Routes/Counter/Realtime/RealtimeMachine.swift` owns the WebSocket lifecycle (`idle`, `connecting`, `live`, `retrying`, `stopped`). It requests a single-use ticket through the `realtime.ticket.requested` transition, opens `wss://api.agentp.lease/user/<uuid>/ws?ticket=...` with `URLSessionWebSocketTask`, and publishes `counter.snapshot`/`counter.updated` values to `CounterMachine`.

`RealtimeConnection.swift` parses socket messages and keeps the URLSession task behind the machine's `Connection` value. `CounterMachine` starts realtime after the initial counter load, applies realtime counters to ready/failed snapshots, and stops the socket on sign-out. The UI shows Live/Connecting/Reconnecting beside the counter.

## Build and test

From this directory:

- `swift build`
- `swift test`

From the repository root, use the `agent-please-ios-*` mise tasks when available. The app target can also be built from `agent-please-ios.xcodeproj`.