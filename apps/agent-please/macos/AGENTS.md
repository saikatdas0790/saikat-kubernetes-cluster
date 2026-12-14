# Agent Please macOS

Native macOS client built with Swift and SwiftUI. This app has its own Xcode
project and `AgentPleaseMacFeature` package. It does not link or copy the iOS
feature package; macOS responsibilities and UI evolve independently.

Read `../AGENTS.md` and `../../AGENTS.md` before changing the app. Read
`../brand/AGENTS.md` before changing product UI.

## Liquid Glass and deployment target

The macOS deployment target is **26.6**. Liquid Glass APIs such as
`glassEffect(_:in:)` and the glass button styles are available from macOS 26.0,
so a macOS 26 target lets the app use them without availability branching.
Standard SwiftUI controls adopt the system appearance automatically when built
with the current SDK. Do not add custom backgrounds to toolbars, sidebars, or
navigation surfaces that would obscure the system material.

An older deployment target is possible with `if #available(macOS 26, *)`, but
is not the chosen baseline for this new app.

## Source layout

- `agent-please-macos/` — app entry point and asset catalog. `AppIcon.appiconset` contains the panda-face macOS icons generated from `apps/agent-please/brand/explorations/nano-banana-3-panda-face-icons-01/`; keep all required sizes opaque.
- `agent-please-macos.xcodeproj` — app target and local package reference.
- `Sources/AgentPleaseMacFeature/App/` — app composition and navigation machine.
- `Sources/AgentPleaseMacFeature/Routes/<Feature>/` — feature machines and
  screens, mirroring the other native clients.
- `Sources/AgentPleaseMacFeature/Routes/Auth/` — system-browser desktop
  sign-in (`DesktopAuthMachine`), the auth gate, and the sign-in screen.
- `Sources/AgentPleaseMacFeature/Shared/` — macOS-local transport, theme, and
  persistence. Do not move code here from iOS.
- Tests are colocated in each feature's `Tests/` directory with `.test.swift` names. Package.swift gives each test directory its own test target and excludes it from the production target.

## Desktop authentication

`DesktopAuthMachine` owns the browser sign-in lifecycle with the same
`(state, event) -> (state, effects)` shape as the other clients. SwiftUI's
`@Environment(\.webAuthenticationSession)` is the browser boundary:
`MacRootView` injects the closure into `DesktopAuthGate`, and the gate builds
the machine's actors. Do not call `WebAuthenticationSession` from a machine or
actor directly.

- Web sign-in: `{webBaseURL}/desktop/sign-in` with `state`, `code_challenge`,
  `code_challenge_method=S256`, and `redirect_uri=agentplease://auth/callback`.
  The `agentplease` scheme is declared in `agent-please-macos-Info.plist`.
- PKCE uses 32 random bytes each for verifier and state, with
  `base64url(SHA256(verifier))` as the challenge. Validate the callback's
  scheme, host, path, and state before exchanging the code.
- Code exchange: `POST {apiBaseURL}/desktop/session/exchange` with
  `{code, code_verifier, redirect_uri}`.
- Session restore and sign-out: `POST {apiBaseURL}/user/{userId}/transition`
  with a Bearer token and `{type: 'session.read'}` or
  `{type: 'session.ended'}`.
- Keychain service `dev.agentp.lease.desktop.auth` stores
  `{token, userId, expiresAt}` in `DesktopKeychainStore`; injected actors keep
  tests away from the real Keychain and network.
- `DesktopAuthConfiguration` defaults to localhost web/API in Debug and
  `https://agentp.lease` / `https://api.agentp.lease` in Release.
  `AGENT_PLEASE_WEB_BASE_URL` and `AGENT_PLEASE_API_BASE_URL` override them.

The backend OpenAPI document is linked into the package and generated at build
time. Never hand-write parallel API DTOs. Brand tokens and assets come from
`../brand/`.

## State and persistence

Use the same explicit `(state, event) -> (state, effects)` model as the other
clients: a `@MainActor @Observable` machine, nested `State`/`Event`/`Effect`, a
pure static transition, and thin effect actors. Views render machine state and
send events; they do not own persistence or synchronization.

Keep offline state in `~/Library/Application Support/agent-please/` and use the
platform-native persistence layer. Do not write inside the signed `.app` bundle.

## Updates

Updates are user-initiated and built into the app. Download a signed/notarized
installer or use a native updater, verify its signature, and let macOS handle
any administrator authorization. Never bypass Gatekeeper or silently replace
the running bundle.

## Desktop agent preview

`Routes/Agent/` is the DEBUG-only desktop agent execution core. It is not part
of the release navigation until the remote-control feature ships.

- `DesktopAgentMachine` owns one task at a time through the explicit
  `(state, event) -> (state, effect)` model. Stop invalidates the task
  generation, cancels the active model request, and terminates MCP tool
  processes; late completions cannot resume the task.
- `DesktopAgentMCPHost` launches local MCP servers over stdio. The default
  configuration starts `chrome-devtools-mcp@latest`; an optional
  `~/Library/Application Support/agent-please/mcp-servers.json` array can add
  servers with `name`, `command`, `arguments`, and optional `environment`.
- Provider sessions come from `thinking.session.requested` through the
  generated API client. The app calls AWS, Vertex, or Azure directly with the
  vended credential; prompts, screenshots, and tool results do not pass through
  the Durable Object. A session within 60 seconds of expiry is refreshed before
  the next model turn and carried forward in the machine state.
- Provider order is AWS Ergo, Gemini 4 Neon, then Azure GPT-6.2 Sol. Ergo is
  text-only, so image tool output is replaced with a text notice for that
  provider. Visual workflows should fall back to Neon or Sol.
- `DesktopAgentScreen` is the local debug harness. `RemoteAgentServerMachine`
  exposes the task state machine over a direct TCP listener on port 47632
  (localhost/LAN for development). `RemoteAgentControlComponent` starts and
  stops the listener. WebRTC DataChannels are the primary direct transport;
  `RemoteAgentWebRTCMachine` owns the peer, the signaling child machine, and a
  loopback TCP pipe; `RemoteAgentSignalingMachine` exchanges presence and SDP
  through the authenticated Durable Object WebSocket. The TCP listener remains a
  development fallback. The transport-independent protocol does not change.
- `RemoteAgentServerMachine.swift` owns the newline-delimited JSON commands
  (`subscribe`, `start`, `stop`, `ping`) and events (`snapshot`, `error`,
  `pong`) alongside its listener state machine. The control channel is separate
  from model inference and MCP; stop commands go straight to
  `DesktopAgentMachine`.
- Keep the direct control listener behind the debug surface until it is bound
  to the WebRTC transport and enrolled-device authorization is in place.

### Perception and reasoning

The desktop-agent architecture should follow the robotics split of perception,
state estimation, planning, and control. A perception model turns screenshots,
the browser DOM, and native accessibility data into a structured, timestamped
scene: elements, roles, labels, bounds, values, available actions, and
confidence. A text-only reasoning model consumes that scene, chooses tool
calls, and predicts postconditions. A verifier checks the next scene before the
agent continues.

Use DOM and accessibility data first, with visual perception filling gaps for
canvas, custom-drawn UI, and visual-only state. An omni-modal model is the
perception adapter that turns screenshots into structured observations; it is
not a replacement for world state or verification. Keep Ergo as the text-only
planner by default, and escalate to omni-modal reasoning when visual confidence
is low, observations conflict, or the task is inherently visual. Keep raw
screenshots available to that escalation path rather than discarding information
during perception.

This is a semantic world model, not a full generative video predictor: the
useful prediction is "this action should close the dialog and save the file",
not the next screen's pixels. A world model predicts action-conditioned state
transitions; it cannot replace perception of the current screen, and its
predictions are never a substitute for observing the result. Event-driven
updates at action boundaries are sufficient; continuous frame-by-frame
perception would add latency and cost without improving most desktop tasks.

## Build and test

From the repository root:

- `mise run agent-please-macos-build`
- `mise run agent-please-macos-test`
- `mise run agent-please-macos-checks`
- `mise run agent-please-macos-run` (starts the web dev server on port 5173
  and the local Durable Object on port 8787; the app's default auth base URLs
  depend on both)
- `mise run agent-please-macos-package`

`AgentPleaseMacFeature` can also be built directly with `swift build` and
`swift test` from this directory.
