# Agent Please Linux

Native Linux client built with Rust and egui/eframe. This app owns its own
state, storage, updater, and dependency versions. Do not share code with the
Windows or Apple clients; platform-specific behavior belongs here.

Read `../AGENTS.md` and `../../AGENTS.md` before changing the app. Read
`../brand/AGENTS.md` before changing product UI.

## Source layout

Follow the same route/feature-folder convention as the other clients:

- `routes/home/home_machine.rs` owns the local-first home lifecycle, SQLite
  store, transactional outbox, and effect actors.
- `routes/home/home_screen.rs` renders machine state and sends typed events. It
  does not own persistence, synchronization, or update decisions.
- `routes/auth/auth_machine.rs` owns the system-browser sign-in lifecycle,
  PKCE, loopback callback, keyring-backed session, and effect actors.
- `routes/auth/auth_screen.rs` renders auth state and sends typed events. It
  does not own persistence, the browser callback, or session exchange.
- `shared/updates/update_machine.rs` owns the user-initiated update lifecycle,
  manifest verification, download, and platform installer handoff.
- `main.rs` composes the machines and their platform actors at the eframe entry
  point.
- `*.test.rs` files sit beside the code they test and are included with an
  explicit `#[path]` test module, because Cargo does not discover that suffix
  automatically. Drive machines through their public event entry points with
  actor closures local to each test file.

## State and persistence

All offline state lives under the user's `agent-please` data directory. The
canonical transactional store is `state.sqlite3`; files that do not belong in
SQLite live beside it in `blobs/`. `AGENT_PLEASE_DATA_DIR` overrides the data
root for development and portable installs. A sibling `agent-please/` directory
next to the executable is used when present.

Every local mutation and its durable outbox record commit in one SQLite
transaction. UI reads come from SQLite. The network is never in the UI's write
path. WAL sidecar files belong to the live database; use SQLite's backup or
`VACUUM INTO` for a consistent export.

Machines use the explicit `(state, event) -> (state, effects)` model. State and
events are Rust enums with payloads; transitions are pure and exhaustive.
Effect runners perform I/O and return completion events. Do not add ViewModels,
service locators, shared mutable stores, or helper modules beside the machines.

## Updates

Updates are user-initiated and built into the app. The update machine verifies an
Ed25519-signed manifest and the downloaded artifact's SHA-256 before replacing a
user-writable AppImage or handing a package to the platform. Never bypass
platform security or silently replace a running application.

A release build must set `AGENT_PLEASE_UPDATE_MANIFEST_URL` and
`AGENT_PLEASE_UPDATE_PUBLIC_KEY_HEX` at compile time. Without both, the update UI
reports that updates are not configured for the build. The private signing key
never enters the repository.

## Build and test

From the repository root:

- `mise run agent-please-linux-build`
- `mise run agent-please-linux-test`
- `mise run agent-please-linux-checks`
- `mise run agent-please-linux-run` (uses the local web and API services)

Use `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and
`cargo test` as the validation baseline. Keep `AGENT_PLEASE_DATA_DIR` pointed at
a temporary directory for local development so the production store is never
touched.
