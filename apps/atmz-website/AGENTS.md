# ATMZ Website

Marketing site for ATMZ, the app studio behind Agent Please and OleOle. SvelteKit 3 / Svelte 5, strict TypeScript, Tailwind CSS 4 and prerendered static pages. Root tooling, image builds and Kubernetes declarations remain outside this app.

## Build and runtime

From this directory: `npm ci`, `npm run check`, `npm run build`, `npm run test:browser`. From the repository root use the `atmz-website-*` mise tasks. The production server is `node build` with `ORIGIN=https://atmz.ai`. No secrets are required.

`npm run test:browser` builds first through the mise task, then runs Playwright against a loopback server on port 4180 with installed Chrome. Set `PLAYWRIGHT_BASE_URL` to test an existing server.

## Content and design

- Product brands lead; ATMZ stays a minimal studio shell. Product copy, store links and legal links point at the authoritative product sites (`agentp.lease`, `oleole.ai`). Do not duplicate product legal pages here.
- Keep pages static and prerendered. There is no client-side state machine: if interactive state is added, model it with XState per the root rules.
- Product artwork is a checked-in snapshot under `public/assets/`. Refresh it from the product sites when their brands change; do not hotlink production assets.
- Every page needs a canonical URL, description and Open Graph metadata. `public/sitemap.xml` and `public/robots.txt` list the public routes.
- Respect `prefers-color-scheme`, reduced motion, keyboard focus and narrow screens. Verify the flow in Chrome before pushing.

## Deployment

Flux reconciles `kubernetes/apps/atmz-website`, the Gateway listeners in `kubernetes/networking/gateway.yaml`, and the routes in `kubernetes/networking/routes/atmz-website*.yaml`. The build webhook is `https://atmz-website-build.atmz.ai/`; it only fires for changes under `apps/atmz-website/`, `kubernetes/apps/atmz-website/`, or `kubernetes/networking/`.