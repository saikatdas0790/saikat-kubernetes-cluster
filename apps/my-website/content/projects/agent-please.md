---
title: "Agent Please"
description: "A private, cross-platform personal agent for live voice, visual context, and everyday help—built with native apps, local-first tools, explicit state machines, and a panda named Agent P."
technologiesUsed:
  - SvelteKit
  - TypeScript
  - XState
  - Cloudflare Workers
  - Durable Objects
  - WebRTC
  - WebAuthn
  - Swift
  - SwiftUI
  - Kotlin
  - Jetpack Compose
  - Rust
author: "Saikat Das"
coverPhoto: "agent-please/agent-please-cover.png"
startDate: "2026-12-03"
endDate: "Present"
featured: true
layout: "projects"
---

Agent Please is my answer to a simple question: what would a personal AI agent look like if it worked for the person using it, rather than for an advertising feed? It combines natural live conversation with visible state, local-first tools, passkey identity, and native applications across web, mobile, and desktop.

The product has a face, too. Agent P is a courteous panda secret agent whose only mission is to help. The name is the story: **P is for panda, P is for please, and P is for personal.**

## Available today

### Live, full-duplex conversation

Talk naturally instead of recording a prompt and waiting for a single answer. Agent Please provides full-duplex voice, live transcripts, explicit microphone controls, visible connection states, and provider fallback. Connecting, listening, thinking, speaking, and reconnecting are modeled explicitly rather than hidden behind a spinner.

Recent conversations are saved in browser or app-private storage on the device that held them. You can inspect or delete the transcript, or start a fresh session with bounded recent context.

### Passkeys, device linking, and account control

Accounts use platform passkeys instead of reusable passwords. A new device can be linked with a short-lived QR code or word code, then create its own passkey. Account settings and deletion work in the apps and on the web, including removal of associated service records.

### Web, iOS, and Android

The web app is also an installable PWA. Native iOS and Android clients use platform audio, credential storage, navigation, and billing capabilities while sharing the same session contracts and understandable agent states. The iOS app is available on the App Store, and the Android app is available on Google Play.

Other shipped details include native update nudges, app-private conversation history, and voice feedback. Feedback is prepared by the agent, reviewed by the user, and submitted as a GitHub issue without exposing the server-side credential to the client.

## In development

- **Visual context:** share the camera or an explicitly chosen screen or window so Agent P can understand what you are seeing. Sharing is visible, bounded, and initiated at the moment it becomes relevant.
- **Device-side web search:** native clients retrieve web results on the user's device and return sources with the answer. The architecture avoids a central search proxy and does not execute model-written scripts.
- **Desktop companions:** native macOS, Windows, and Linux apps keep orchestration and tool execution local wherever practical. macOS uses Swift and SwiftUI; Windows and Linux use Rust with their native UI stacks.
- **Direct desktop control:** a phone can direct an enrolled desktop over an encrypted WebRTC connection. The Durable Object handles identity, enrollment, and signaling—not prompts, tool calls, screen media, or audio.
- **Prepaid cloud credits:** native StoreKit and Google Play checkout feed a server-verified, idempotent wallet. The web app exposes read-only balance and history rather than becoming another payment surface.

These are deliberately listed separately from shipped capabilities. Product principles are not presented as live features.

## Built as a system, not a demo

The interesting part is not only the model call. It is everything that makes an agent dependable around it.

- **Explicit finite state machines** model conversation, authentication, device linking, billing, search, feedback, updates, and direct-control lifecycles. Illegal states are unrepresentable and transitions are tested without a network or a real clock.
- **XState and `@xstate/svelte`** drive the web clients. Swift and Kotlin use the same state/event/effect model natively, with actors handling platform I/O rather than deciding state.
- **Local-first orchestration** keeps task state, correlation, cancellation, result processing, and tool execution on the user's device whenever practical. Remote models provide reasoning and speech; they do not require remote control of the user's machine.
- **Typed contracts** connect SvelteKit, Cloudflare Workers and Durable Objects, WebRTC transports, native clients, and generated API bindings. Server-held credentials stay server-side.
- **Regression tests and browser validation** cover state transitions, protocol boundaries, permissions, realtime behavior, responsive layouts, and production health.
- **GitOps delivery** builds and deploys the service through the same Kubernetes platform documented elsewhere on this site: Shipwright and BuildKit produce images, Harbor stores them, Flux updates the deployment, and the cluster reconciles it.

## Privacy is a product boundary

Agent Please has no advertising profile and no third-party product or marketing analytics SDKs. Operational telemetry is first-party and limited to security, abuse prevention, purchase verification, and service reliability.

The privacy story stays precise. Live audio is processed by the selected AI provider to deliver the conversation; the service is not described as end-to-end encrypted. Provider retention and zero-data-retention work are documented as they actually stand, not turned into a blanket marketing claim.

## A brand with a face

Agent P's visual language is part of the product contract: deep teal for competence, warm cream for approachability, coral for energy, and small gold details for cinematic polish. Transparent 3D artwork expresses real product states—listening, approval, success, security, research, visual context, and direct control—while reduced-motion and text alternatives keep those states understandable.

The result is a product that can be capable without being cold, and playful without hiding what it is doing.

## Links

- [Agent Please](https://agentp.lease)
- [Download on the App Store](https://apps.apple.com/us/app/agent-please/id6846977567)
- [Get it on Google Play](https://play.google.com/store/apps/details?id=com.atmzaiinformationtechnologyltd.agentplease)
- [Platform capabilities](https://agentp.lease/capabilities)
- [Source on GitHub](https://github.com/agent-please/agent-please)
- [Privacy policy](https://agentp.lease/privacy)
