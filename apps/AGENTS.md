# Application Source

Application code lives in `apps/<application>/` or a product umbrella such as `apps/agent-please/`. Its cluster deployment declarations live separately in `kubernetes/apps/<application>/`, which Flux reconciles from Git. Repository-wide operating rules live in the root `AGENTS.md`; application-specific contracts belong in the application's own `AGENTS.md`.

## Maintained Applications

| Application | Deployment |
| --- | --- |
| [`agent-please/durable-object`](agent-please/durable-object/) | `api.agentp.lease` |
| [`agent-please/web`](agent-please/web/) | `agentp.lease` |
| [`agent-please/ios`](agent-please/ios/) | Native iOS shell |
| [`agent-please/android`](agent-please/android/) | Native Android shell |
| [`agent-please/macos-desktop`](agent-please/macos-desktop/) | Native Swift/SwiftUI macOS app |
| [`agent-please/windows-desktop`](agent-please/windows-desktop/) | Native Rust/WinUI Reactor app |
| [`agent-please/linux-desktop`](agent-please/linux-desktop/) | Native Rust egui/eframe app |
| [`agent-please/macos-daemon`](agent-please/macos-daemon/) | Independent macOS per-user agent daemon |
| [`agent-please/linux-daemon`](agent-please/linux-daemon/) | Independent Linux per-user agent daemon |
| [`agent-please/windows-daemon`](agent-please/windows-daemon/) | Independent Windows per-user agent daemon |
| [`agent-please/brand`](agent-please/brand/) | Shared brand and design assets |
| `my-website` | `saikat.dev` |
| [`atmz-website`](atmz-website/) | `atmz.ai` |

The website, ATMZ website, and Agent Please web use SvelteKit and TypeScript. The websites and Agent Please web use XState for stateful logic; the ATMZ site is prerendered and stateless. The Agent Please Durable Object backend uses workerd, Durable Objects, and XState. All stateful JS/TS logic uses XState with the official framework binding, not hand-rolled state machines. Agent Please Android uses Kotlin and Jetpack Compose with the same explicit state-machine model, composed at the call site. The programming model is UI + statecharts. Non-UI behavior is owned by interoperating state machines; UI renders snapshots and sends events. All logic—including retries, polling, timers, permission waits, and backoff—belongs in the state machine. Actors perform one effect and return an event; they never own loops, counters, or lifecycle decisions. Pure calculations are inlined in transitions or value types, not given artificial lifecycles. Dependency manifests and lockfiles live with each application. Tools, tasks, local configuration, secrets, and daemons remain centralized at the repository root; follow the root onboarding conventions rather than adding per-application tooling configuration.

## Offline-First Client Architecture

Agent Please's maintained clients use a local database as their source of truth
for UI reads: SwiftData on iOS, Room on Android, native SQLite-backed stores on
macOS, Windows, and Linux, and IndexedDB on web. The server remains the
authority for accepted remote state. Keep persistence native; share logical
schemas, synchronization semantics, API contracts, and test fixtures rather
than a lowest-common-denominator database abstraction.

UI writes are local-first and optimistic when the domain permits it. A single
local transaction records the mutation and its durable outbox entry before any
network request. The UI renders the local projection immediately. Do not block
the UI on a network round trip, and do not claim server-confirmed success for
operations that still require remote validation, identity, authorization, or
conflict resolution.

Coordinate synchronization through the existing explicit state machines and
typed actor messages. REST responses, WebSocket messages, connectivity changes,
timers, and local-store observations are inbox messages; state transitions decide
what to persist, retry, acknowledge, or surface; effects perform I/O through
thin actors. Do not introduce a generic actor framework or stringly typed message
bus alongside the existing machine constructs.

Delivery is at-least-once. Every mutation has a stable client-generated command
identifier, and the server applies it idempotently. Every remote snapshot/change
carries a version or change sequence so clients can reject stale realtime data
and reconcile concurrent work. Realtime is a notification channel, not a
substitute for catch-up synchronization: it triggers the same single-flight sync
path as reconnect, which drains the outbox before fetching and applying an
authoritative snapshot. Applying an absolute remote value while an included
local mutation is still pending would count that mutation twice.

A network outage is not a conflict: retain pending outbox entries, keep the local
projection, and retry with backoff. Only a definitive server response may discard
or compensate a local mutation. After a non-retryable rejection or conflict, fetch
the authoritative remote state, replace the local acknowledged state, and surface
the server error. Per-user Durable Object actors serialize server writes; model
operations designed to be commutative so they can be reapplied to the latest
acknowledged state rather than treated as conflicts. Do not blindly
last-write-wins user data that has not been explicitly designed for it.

## External Ownership

Rishi independently maintains his own repositories. Do not include his code as
a submodule or consume his APIs. New application APIs belong in this repository;
do not replace retired integrations with externally hosted endpoints.

Deployment retirement guidance belongs to `kubernetes/AGENTS.md`; historical one-time recovery and validation waivers do not establish new application-wide rules.