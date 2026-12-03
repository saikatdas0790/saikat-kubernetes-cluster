# Agent Please Durable Object

Backend for Agent Please. A stateless Worker routes transitions to per-user Durable Objects. The production deployment is declared in `kubernetes/apps/agent-please-durable-object/` and exposed at `api.agentp.lease`.

`openapi.yaml` is the hand-maintained contract for native clients. Cloudflare Workers and Durable Objects have no native OpenAPI generation; the official Chanfana library only covers Hono/itty-router endpoints, not Durable Object RPC. Revisit generation if native support or a suitable router migration lands.

## Transition API

`GET /healthz` is the only operational route. All application commands use:

```
POST /user/<uuid>/transition
Content-Type: application/json

{ "type": "<transition.type>", "payload": { ... } }
```

The browser generates the UUID for a new registration and uses the same UUID for both registration transitions. The Worker extracts the UUID from the path and routes to `USER.getByName(uuid)`. Login options and session-scoped counter commands use the `anonymous` path because the user is identified by the passkey assertion or session cookie. Pairing claims use `POST /pairing/<pairing-id>/transition`; the pairing id is a hash of the normalized word code. A future agent API can use the same shape under a different machine name.

Current transitions:

- `registration.options.requested` with an empty payload returns `registration.options.issued` with WebAuthn creation options and an encrypted challenge cookie. The Worker generates the profile values; the browser does not collect them.
- `registration.submitted` with `{ credential }` returns `registration.completed` with the user and a session cookie, or `registration.failed`.
- `login.options.requested` returns `login.options.issued` with WebAuthn request options and a login challenge cookie.
- `login.submitted` with `{ credential }` returns `login.completed` with the user and a session cookie, or `login.failed`. The assertion's `userHandle` must identify the UUID in the path.
- `counter.read` returns `counter.read` with the user and current value. It requires a valid session cookie.
- `counter.increment` returns `counter.incremented` with the user and new value. It requires a valid session cookie.
- `session.ended` revokes the session and clears the session cookie.
- `pairing.started` creates a short-lived pairing grant and returns the word code. It requires a valid session cookie.
- `pairing.status.requested` with `{ pairingId }` returns the pairing status for the authenticated user.
- `pairing.cancelled` with `{ pairingId }` cancels an outstanding pairing.
- `pairing.claim` on `/pairing/<pairing-id>/transition` claims the code and returns a user id plus a one-time enrollment claim.
- `pairing.registration.options.requested` with `{ pairingId, claimId, claimSecret }` returns WebAuthn creation options for the existing user, excluding already-registered credentials.
- `pairing.registration.submitted` with `{ credential, pairingId, claimId, claimSecret }` adds the passkey and returns `pairing.completed` with a session cookie.

Responses use `{ type, payload }` envelopes. HTTP status codes still describe transport and server failures. The Worker never exposes raw Durable Object IDs. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `WEBAUTHN_ORIGIN` is HTTPS.

## State machines

`worker.ts` only starts `workerMachine` and returns its response. `workerMachine` owns HTTP routing, transition validation, WebAuthn option creation, challenge-cookie encryption and expiry, and the call to the user actor.

`user.ts` only starts `userMachine` and exposes the generic `transition(command)` RPC adapter. `userMachine` owns storage initialization, WebAuthn verification, relational persistence, idempotency, and command completion. The Durable Object is the per-user actor; XState is the explicit transition layer. Do not add registration-specific methods to `user.ts`.

`pairingActor.ts` is the per-code rendezvous actor. It owns only ephemeral claim state and forwards claims to the user actor. The user actor remains the source of truth for pairing grants and passkeys. `pairingCodeMachine.ts` owns word-code generation and hashing; `pairingMachine.ts` owns the rendezvous lifecycle. Do not reintroduce standalone helper modules for these operations.

The user machine starts in `initializing`, creates the SQLite schema in an invoked actor, and queues commands until initialization finishes. The constructor does not perform table operations.

Cloudflare's [Durable Objects rules](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) recommend `blockConcurrencyWhile()` for constructor migrations and a versioned migration library. [`@cloudflare/actors`](https://github.com/cloudflare/actors) is Cloudflare's beta actor framework and includes SQL migration/storage utilities; evaluate those utilities for the next schema change rather than extending `CREATE TABLE IF NOT EXISTS` indefinitely. Do not adopt the actor framework itself just for migrations without review.

## Persistence

SQLite is the source of truth. Tables are relational:

- `user_profile` holds the single user for this Durable Object.
- `passkeys` holds credential IDs, public keys, counters, transports, device type, and backup state.
- `counters` holds the per-user counter, initialized to zero during registration.
- `sessions` holds server-side login sessions with expiry timestamps.
- `device_pairings` holds short-lived device-enrollment grants, claim hashes, status, and the linked credential id.
- `processed_commands` stores command IDs and their small result payloads for idempotency.

Registration writes the profile, passkey, counter, session, and processed command in one `transactionSync()` transaction. Login updates the passkey counter, inserts a session, and records the processed command in one transaction. Device enrollment inserts the additional passkey, creates a session, consumes the pairing grant, and records the processed command in one transaction. Counter reads and increments validate the session and execute their SQL in transactions. A retried command returns the stored result instead of inserting duplicate rows. Do not serialize an ever-growing XState snapshot into SQLite.

The registration challenge lives in the encrypted cookie between the two HTTP requests. The Worker is stateless. The cookie contains the user id, WebAuthn challenge, display data, and expiry. The Worker machine checks the cookie's user id against the path and enforces expiry before invoking the user actor.

## Local development and tests

Use XState v5 stable. The app uses `@simplewebauthn/server`, `xstate`, and the Cloudflare Workers Vitest integration.

From the repository root, `mise run agent-please-durable-object-dev` starts the `agent-please-durable-object` daemon with `wrangler dev` on `http://localhost:8787` and supplies `CHALLENGE_COOKIE_SECRET` from the root age-encrypted `AGENT_PLEASE_CHALLENGE_COOKIE_SECRET` value. It sets `WEBAUTHN_ORIGIN=http://localhost:5173` and `WEBAUTHN_RP_ID=localhost` for the Vite dev server. Manage it with `mise daemons ls`, `mise daemons logs agent-please-durable-object`, `mise daemons restart`, and `mise daemons stop`. Do not create a per-app secret file or launch it with an ad-hoc background shell command. Direct `npm run dev` requires `CHALLENGE_COOKIE_SECRET` in the environment.

From this directory:

- `npm run check` type-checks the Worker, machines, and tests.
- `npm test` runs the workerd unit and integration tests.
- `npm run test:browser` starts `wrangler dev` with a test-only secret and runs the Chromium virtual-authenticator registration, login, counter, and logout test.
- `npm run build` bundles the Worker into `kubernetes/apps/agent-please-durable-object/dist/worker.js`.

From the repository root:

- `mise run agent-please-durable-object-checks`
- `mise run agent-please-durable-object-browser-test`
- `mise run agent-please-durable-object-build`
- `mise run agent-please-durable-object-dev`
- `mise run agent-please-durable-object-stop`
