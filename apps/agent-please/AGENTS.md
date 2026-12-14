# Agent Please

All Agent Please source lives in this directory so the product can move to another repository as one unit:

- `web/` — SvelteKit application.
- `durable-object/` — Worker and Durable Object backend.
- `ios/` — native iOS shell.
- `android/` — native Android shell.
- `macos/` — native Swift/SwiftUI macOS app with its own Xcode project and feature package.
- `apple-transport/` — shared Apple WebRTC transport package for direct app-to-app control and media.
- `windows/` — native Rust/WinUI Reactor app.
- `linux/` — native Rust egui/eframe app.
- `brand/` — cross-platform brand strategy, design tokens, source artwork, motion contracts, and generation prompts.
- `store/` — store-listing privacy declarations, reviewer access notes, and submission checklist aligned with the shipped apps.

Read `brand/AGENTS.md` before changing product UI or creating brand assets. Cluster-specific deployment declarations remain in `kubernetes/apps/agent-please-*`; moving the product to another cluster or repository requires moving or recreating those declarations and the root tooling paths that reference them.

## Public product narrative

The web app at `https://agentp.lease` is both the product and the canonical public and investor pitch. Every user-facing feature or platform change must update the relevant landing pages, capability documentation, and search/social metadata in the same change. This applies when the feature ships in a native client as well as in the web app.

**Every feature gets a face (Hard Rule).** Every new feature ships with feature-specific Agent P imagery in the same change: at least one transparent 3D pose that expresses the user-facing outcome, plus a short motion/animation study when motion helps explain the state or story. Backend-only features get outcome art too; illustrate what the person gains, not the implementation internals. Treat this as part of the definition of done alongside the landing-page, capability, and metadata updates, not as a follow-up.

Use Nano Banana 3 for stills and Omni 1.2 Flash for motion studies. Record prompts and provenance in `brand/explorations/`, export optimized assets to the consuming apps, and wire them into the relevant product and marketing surfaces. Do not reuse generic Agent P art when a feature-specific scene would give the addition more personality and depth.

Keep claims precise: distinguish available behavior from product principles and roadmap work, and never present an unshipped capability as live. A feature is not fully documented until a visitor and a search engine can discover what changed without signing in.

## Direct device transport

Use WebRTC for direct mobile-to-desktop control first. It provides the NAT
traversal, encrypted peer connection, data channels, and media tracks without a
custom transport. The Durable Object is limited to identity, enrollment, and
batched signaling; prompts, tool calls, screen media, and audio stay direct
between devices. Keep the existing newline-delimited control protocol over a
reliable ordered data channel until the WebRTC path is validated end to end.
The Apple clients use a loopback TCP pipe so the existing client and server
machines remain unchanged while WebRTC carries the direct control channel.
Durable Object signaling is implemented for the Apple clients: an
authenticated per-user WebSocket carries presence and SDP offer/answer messages
between the desktop and controller, while prompts, tool calls, and media stay on
the peer connection. Stateful socket wrappers are child machines, not resource
objects with their own lifecycle state.

Remote task lifetime is independent of transport lifetime. Losing WebRTC,
signaling, or voice connectivity must never stop a desktop task; only an
explicit authenticated stop command may do so. Reconnect and resubscribe to the
current task state. Treat stop as a request until the desktop acknowledges it,
and never imply that a stop succeeded while the transport is unavailable.

Revisit WireGuard only if WebRTC cannot meet a concrete requirement. If that
fallback is needed, use UniFFI or an equivalent maintained binding generator
that produces compile-time-typed Swift and Kotlin APIs from an IDL/schema.
Generated bindings must preserve argument, return, event, and error types; do
not hand-write an untyped C/JNI boundary, use runtime reflection, or dynamically
invoke functions. The C ABI may exist only as an implementation detail beneath
the generated bindings.

## Desktop authentication

Desktop clients use system-browser passkey authentication rather than embedded
webviews or native WebAuthn for the first release. The app opens
`/desktop/sign-in` with PKCE and an exact custom-scheme or loopback redirect,
the browser reuses its existing session or completes the passkey ceremony, and
the backend returns a short-lived, single-use handoff code. The app exchanges
that code for its own bearer session. Never place session tokens in callback
URLs or read browser cookies.

The handoff is bound to state, PKCE, the redirect URI, and the authenticated
session. Native clients store their session in Keychain, Windows Credential
Manager, or Secret Service. Keep browser-based sign-in as the common fallback;
native platform passkeys can be added later without changing the account model.

## Desktop updates

Desktop clients provide a user-initiated, in-app update flow: check, download,
verify, and launch or install the update without sending the user to a website.
Updates are not silent. Platform authorization prompts, such as UAC, macOS
administrator authorization, or polkit, are acceptable when the installation
location requires them. Never bypass operating-system security; verify the
publisher and signature before installing an update.
