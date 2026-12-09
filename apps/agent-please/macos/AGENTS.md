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

- `agent-please-macos/` — app entry point and asset catalog.
- `agent-please-macos.xcodeproj` — app target and local package reference.
- `Sources/AgentPleaseMacFeature/App/` — app composition and navigation machine.
- `Sources/AgentPleaseMacFeature/Routes/<Feature>/` — feature machines and
  screens, mirroring the other native clients.
- `Sources/AgentPleaseMacFeature/Shared/` — macOS-local transport, theme, and
  persistence. Do not move code here from iOS.
- `Tests/AgentPleaseMacFeatureTests/` — machine tests.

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

## Build and test

From the repository root:

- `mise run agent-please-macos-build`
- `mise run agent-please-macos-test`
- `mise run agent-please-macos-checks`
- `mise run agent-please-macos-run`
- `mise run agent-please-macos-package`

`AgentPleaseMacFeature` can also be built directly with `swift build` and
`swift test` from this directory.
