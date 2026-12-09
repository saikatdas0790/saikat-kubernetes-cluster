# Agent Please Windows

Native Windows client built with Rust and Microsoft's WinUI Reactor
(`windows-reactor`). Reactor is a preview: pin its version, expect API changes,
and validate every upgrade against the Windows App Runtime version it targets.
The app owns its own state, storage, updater, and dependency versions; do not
share code with the Linux or Apple clients.

Read `../AGENTS.md` and `../../AGENTS.md` before changing the app. Read
`../brand/AGENTS.md` before changing product UI.

## Source layout

Follow the same route/feature-folder convention as the other clients:

- `routes/home/home_machine.rs` owns the local-first home lifecycle, SQLite
  store, transactional outbox, and pure transitions. It is platform-independent
  and its tests run on every host.
- `routes/home/home_screen.rs` is the Reactor component, compiled only for
  `target_os = "windows"`. It renders state and sends typed messages; background
  store operations return completion messages.
- `routes/auth/auth_machine.rs` owns the system-browser PKCE sign-in, session
  exchange, keyring persistence, and pure auth transitions. Its tests run on
  every host.
- `routes/auth/auth_screen.rs` is the Windows-only auth UI, rendered inside
  `HomeScreen` so the notes UI stays behind the authenticated state. Auth base
  URLs come from `AGENT_PLEASE_WEB_BASE_URL` and
  `AGENT_PLEASE_API_BASE_URL`, defaulting to the production services.
- `shared/updates/update_machine.rs` owns the user-initiated update lifecycle,
  manifest verification, download, and installer handoff. Portable tests also
  run on non-Windows hosts.
- `main.rs` starts the Reactor application on Windows. `build.rs` stages the
  Windows App Runtime only on Windows.
- `*.test.rs` files sit beside the code they test and are included with an
  explicit `#[path]` test module.

Reactor and its runtime-staging dependency are target-specific
`[target.'cfg(target_os = "windows")'.dependencies]`, so rust-analyzer on macOS
or Linux analyzes only the portable modules instead of failing on Windows-only
crate source.

## Reactor and packaging

Use first-party WinUI 3 controls and keep UI state in the owning machine. Reactor
components are effect adapters, not a second state store.

The supported self-contained path is `windows-reactor-setup` from `build.rs`.
Distribute the executable together with the staged runtime DLLs and
subdirectories. Copying only the `.exe` is not a self-contained deployment. Do
not use `PublishSingleFile` guidance from .NET projects as evidence that Reactor
supports a zero-extraction single executable.

## Updates

Updates are user-initiated and built into the app. Download and verify the
signed installer, then launch it through Windows Installer; UAC prompts are
acceptable. Never bypass platform security or silently replace the running
application. Verify the manifest signature and artifact SHA-256 before launch.

A release build must set `AGENT_PLEASE_UPDATE_MANIFEST_URL` and
`AGENT_PLEASE_UPDATE_PUBLIC_KEY_HEX` at compile time. The private signing key
never enters the repository.

## Build and test

From the repository root on Windows:

- `mise run agent-please-windows-build`
- `mise run agent-please-windows-test`
- `mise run agent-please-windows-checks`
- `mise run agent-please-windows-run` (uses the local web and API services)

Use `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and
`cargo test` as the validation baseline. These portable checks run on any host.
The Reactor UI build and runtime staging require Windows; run
`agent-please-windows-build` or the full checks task on Windows before merging
UI changes.
