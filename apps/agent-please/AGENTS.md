# Agent Please

All Agent Please source lives in this directory so the product can move to another repository as one unit:

- `web/` — SvelteKit application.
- `durable-object/` — Worker and Durable Object backend.
- `ios/` — native iOS shell.
- `android/` — native Android shell.
- `brand/` — cross-platform brand strategy, design tokens, source artwork, motion contracts, and generation prompts.

Read `brand/AGENTS.md` before changing product UI or creating brand assets. Cluster-specific deployment declarations remain in `kubernetes/apps/agent-please-*`; moving the product to another cluster or repository requires moving or recreating those declarations and the root tooling paths that reference them.

## Public product narrative

The web app at `https://agentp.lease` is both the product and the canonical public and investor pitch. Every user-facing feature or platform change must update the relevant landing pages, capability documentation, and search/social metadata in the same change. This applies when the feature ships in a native client as well as in the web app.

Keep claims precise: distinguish available behavior from product principles and roadmap work, and never present an unshipped capability as live. A feature is not fully documented until a visitor and a search engine can discover what changed without signing in.
