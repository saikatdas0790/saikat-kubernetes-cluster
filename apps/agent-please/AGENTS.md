# Agent Please

All Agent Please source lives in this directory so the product can move to another repository as one unit:

- `web/` — SvelteKit application.
- `durable-object/` — Worker and Durable Object backend.
- `ios/` — native iOS shell.
- `android/` — native Android shell.
- `brand/` — cross-platform brand strategy, design tokens, source artwork, motion contracts, and generation prompts.

Read `brand/AGENTS.md` before changing product UI or creating brand assets. Cluster-specific deployment declarations remain in `kubernetes/apps/agent-please-*`; moving the product to another cluster or repository requires moving or recreating those declarations and the root tooling paths that reference them.
