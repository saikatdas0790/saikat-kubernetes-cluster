# Agent Please Web Deployment

The SvelteKit source lives in `apps/agent-please-web`. The UI is served at `https://agentp.lease`; the build webhook is `https://agent-please-web-build.agentp.lease`.

The Deployment calls the workerd counter through its in-cluster Service. The browser only talks to the SvelteKit origin, so the worker does not need CORS. The public counter hostname remains the local-development default.

The Harbor project is ensured by the GitOps Job in `kubernetes/infrastructure/harbor/`; this application depends on `infrastructure-harbor` so the project exists before the first build. Image tags are timestamp-prefixed and written back by Flux image automation.

The namespace enforces `baseline` Pod Security because Shipwright's rootless BuildKit pods use AppArmor, seccomp, and capability settings that `restricted` rejects. The application Deployment itself remains restricted-compatible.

The Gateway listeners request their certificates through the existing cert-manager Gateway integration. The build hostname has an explicit DNSEndpoint because its DNS-01 challenge would otherwise suppress wildcard A synthesis.