# Agent Please Durable Object

Local-only backend for Agent Please. A stateless Worker routes transitions to per-user Durable Objects. This app is not deployed yet.

## Transition API

`GET /healthz` is the only operational route. All application commands use:

```
POST /user/<uuid>/transition
Content-Type: application/json

{ "type": "<transition.type>", "payload": { ... } }
```

The browser generates the UUID for a new registration and uses the same UUID for both registration transitions. The Worker extracts the UUID from the path and routes to `USER.getByName(uuid)`. A future agent API can use the same shape under a different machine name.

Current transitions:

- `registration.options.requested` with `{ name, displayName }` returns a `registration.options.issued` envelope containing WebAuthn creation options and an encrypted `HttpOnly`, `SameSite=Lax` challenge cookie. The cookie is `Secure` when `WEBAUTHN_ORIGIN` is HTTPS.
- `registration.submitted` with `{ credential }` returns `registration.completed` with the user, or `registration.failed` with a typed error. The credential is the `RegistrationResponseJSON` produced by `@simplewebauthn/browser`.

Responses use `{ type, payload }` envelopes. HTTP status codes still describe transport and server failures. The Worker never exposes raw Durable Object IDs.

## State machines

`worker.ts` only starts `workerMachine` and returns its response. `workerMachine` owns HTTP routing, transition validation, WebAuthn option creation, challenge-cookie encryption and expiry, and the call to the user actor.

`user.ts` only starts `userMachine` and exposes the generic `transition(command)` RPC adapter. `userMachine` owns storage initialization, WebAuthn verification, relational persistence, idempotency, and command completion. The Durable Object is the per-user actor; XState is the explicit transition layer. Do not add registration-specific methods to `user.ts`.

The user machine starts in `initializing`, creates the SQLite schema in an invoked actor, and queues commands until initialization finishes. The constructor does not perform table operations.

## Persistence

SQLite is the source of truth. Tables are relational:

- `user_profile` holds the single user for this Durable Object.
- `passkeys` holds credential IDs, public keys, counters, transports, device type, and backup state.
- `counters` holds the per-user counter, initialized to zero during registration.
- `processed_commands` stores command IDs and their small result payloads for idempotency.

Registration writes the profile, passkey, counter, and processed command in one `transactionSync()` transaction. A retried command returns the stored result instead of inserting duplicate rows. Do not serialize an ever-growing XState snapshot into SQLite.

The registration challenge lives in the encrypted cookie between the two HTTP requests. The Worker is stateless. The cookie contains the user id, WebAuthn challenge, display data, and expiry. The Worker machine checks the cookie's user id against the path and enforces expiry before invoking the user actor.

## Local development and tests

Use XState v5 stable. The app uses `@simplewebauthn/server`, `xstate`, and the Cloudflare Workers Vitest integration.

From the repository root, `mise run agent-please-durable-object-dev` starts `wrangler dev` on `http://localhost:8787` and supplies `CHALLENGE_COOKIE_SECRET` from the root age-encrypted `AGENT_PLEASE_CHALLENGE_COOKIE_SECRET` value. Do not create a per-app secret file. Direct `npm run dev` requires `CHALLENGE_COOKIE_SECRET` in the environment.

From this directory:

- `npm run check` type-checks the Worker, machines, and tests.
- `npm test` runs the workerd unit and integration tests.
- `npm run test:browser` starts `wrangler dev` with a test-only secret and runs the Chromium virtual-authenticator registration test.

From the repository root:

- `mise run agent-please-durable-object-checks`
- `mise run agent-please-durable-object-browser-test`
- `mise run agent-please-durable-object-dev`
- `mise run agent-please-durable-object-stop`
