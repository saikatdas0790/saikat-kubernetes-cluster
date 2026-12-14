# Agent Please Web Deployment

The SvelteKit source lives in `agent-please/agent-please` (the `apps/agent-please` submodule). The UI is served at `https://agentp.lease`; the build webhook is `https://agent-please-web-build.agentp.lease`. Shipwright clones the standalone repository directly, so builds do not depend on submodule checkout support. The push filter covers `web/`, `brand/`, and `VERSION`.

The Deployment calls the workerd API through its in-cluster Service for session validation. The browser only talks to the SvelteKit origin, so the worker does not need CORS.

The Harbor project is ensured by the GitOps Job in `kubernetes/infrastructure/harbor/`; this application depends on `infrastructure-harbor` so the project exists before the first build. Image tags are timestamp-prefixed and written back by Flux image automation.

Image push, pull, and scan Secrets use the Harbor admin credential. Project-scoped robot accounts cannot push a new project's first image.

The namespace intentionally has no Pod Security enforcement because Shipwright's rootless BuildKit pods require unconfined AppArmor and seccomp profiles, which both `baseline` and `restricted` reject. The application Deployment itself remains restricted-compatible.

The Gateway listeners request their certificates through the existing cert-manager Gateway integration. The build hostname has an explicit DNSEndpoint because its DNS-01 challenge would otherwise suppress wildcard A synthesis.