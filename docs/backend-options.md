# Pintu NYC backend options for Vercel

Updated: 2026-09-08

## Executive recommendation

Use **Supabase Auth + Postgres + Realtime**, with Vercel serverless route handlers as the guarded room API. Keep the browser on the Supabase publishable key only; keep the secret key in Vercel server-side environment variables. This is the closest overseas replacement for the current CloudBase `roomGateway` because it provides all four pieces needed by the app in one product: anonymous identity, relational room/ledger data, row-level authorization, and realtime database events.

The room code remains an invite credential, not a user identity. A browser first receives an anonymous Supabase user ID; joining with a code creates a membership after the server validates the code. A random person who does not know the code should not be able to discover the room, and knowing a code should only permit the documented join flow—not arbitrary database reads.

## Current Pintu NYC boundary

The current web client calls `nyc-room-adapter.js`, which wraps the CloudBase callable function `roomGateway`. The action surface already visible in the NYC client is:

| Current action | Purpose |
| --- | --- |
| `create` | Create a midpoint or ledger room with a client request ID |
| `join` | Join by normalized room code |
| `getRoom` | Read a room and the current viewer membership |
| `listMyRooms` | List rooms associated with the anonymous browser identity |
| `leave` / `disband` | Remove a member or close the room |
| `setMeetupPoint` | Write the caller's own midpoint/start point |
| `publishDecisionCandidates` | Publish shared place candidates |
| `setDecisionVote` | Write the caller's vote |
| `confirmDecisionCandidate` / `reopenDecision` | Owner/member decision state changes |
| `syncLedger` | Persist the shared ledger, members, expenses, revisions, and tombstones |

The existing adapter deliberately keeps the client behind a gateway and uses a local anonymous session. The migration should preserve that boundary while changing the gateway implementation and storage provider.

## Comparison from official documentation

| Option | Anonymous/session identity | Cross-device realtime | Authorization | Vercel fit | Free/idle caveat | Migration effort |
| --- | --- | --- | --- | --- | --- | --- |
| **Supabase** | Built-in `signInAnonymously()` creates an authenticated anonymous user with a stable UUID for that browser/session. Supabase documents that clearing storage or changing device loses that anonymous account unless it is linked later. | Supabase Realtime can stream Postgres changes or use Broadcast. Tables must be added to the `supabase_realtime` publication; private channels can be authorization-protected. | Postgres RLS plus `auth.uid()`/JWT claims. Anonymous users use the `authenticated` role and can be identified with the `is_anonymous` JWT claim. | Strong: Vercel Marketplace supports Supabase, and a Vercel route can use the server SDK while the browser uses the publishable key. | Free projects include 50k MAU, 500 MB database, and 5 GB egress, but free projects can pause after about one week of low activity. Pro projects are not auto-paused. | **Medium**: relational schema and API actions map naturally to SQL/RPC/route handlers; realtime subscriptions replace polling. |
| **Firebase / Firestore** | Built-in anonymous Firebase Auth creates temporary anonymous users and can later link a permanent credential. The identity is still device/browser-scoped unless linked. | Firestore `onSnapshot()` gives an initial document snapshot and subsequent updates whenever the document changes. | Firestore Security Rules evaluate every web/mobile client request and combine with Firebase Auth. Server SDKs bypass Rules and require IAM, so server routes need separate care. | Strong, but it is a Google service beside Vercel rather than a Vercel-native relational database. | Spark has no payment method requirement and includes daily Firestore quotas (official page currently lists 20k writes/day, 50k reads/day, 1 GiB storage, 10 GiB egress). Anonymous account auto-cleanup is an optional Identity Platform feature and can delete accounts after 30 days. | **Medium-high**: realtime is easy, but the current ledger/revision/tombstone model must be redesigned as documents and security rules; transactional invariants need Firestore transactions. |
| **Neon through Vercel Marketplace** | No built-in end-user anonymous Auth equivalent. Add a separate Auth provider or own session system. | Neon is Postgres; it does not by itself provide client realtime subscriptions. Add a websocket/Broadcast layer or continue polling from Vercel routes. | Postgres supports database constraints, but there is no Supabase-style browser JWT-to-RLS product included by default. Authorization must live in Vercel route handlers (or a separately designed Postgres RLS/JWT setup). | Excellent for serverless SQL: Vercel Marketplace injects credentials and Neon provides a low-latency serverless driver, autoscaling, and scale-to-zero. | Vercel advertises a Neon Free Plan and scale-to-zero; exact quota/billing depends on the selected Neon plan and should be checked at provisioning time. Scale-to-zero means cold-start latency is possible. | **High**: would require Auth, room gateway, access-control policy, and realtime/polling design in addition to the schema migration. |

### Primary sources

- Supabase anonymous users: [Anonymous Sign-Ins](https://supabase.com/docs/guides/auth/auth-anonymous)
- Supabase Auth and JWT/RLS integration: [Auth](https://supabase.com/docs/guides/auth) and [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- Supabase realtime: [Realtime concepts](https://supabase.com/docs/guides/realtime/concepts) and [Postgres Changes troubleshooting/publication requirement](https://supabase.com/docs/guides/troubleshooting/realtime-postgres-changes-troubleshooting)
- Supabase pricing and pausing: [Pricing](https://supabase.com/pricing) and [Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
- Firebase anonymous Auth: [Authenticate with Firebase anonymously](https://firebase.google.com/docs/auth/web/anonymous-auth)
- Firestore realtime listeners: [Get realtime updates with Cloud Firestore](https://firebase.google.com/docs/firestore/query-data/listen)
- Firestore rules and server-library bypass behavior: [Security Rules](https://firebase.google.com/docs/firestore/security/get-started)
- Firebase pricing: [Firebase pricing](https://firebase.google.com/pricing)
- Vercel/Neon integration: [Neon for Vercel](https://vercel.com/marketplace/neon), [Postgres on Vercel](https://vercel.com/docs/postgres), and [Vercel Marketplace storage](https://vercel.com/docs/marketplace-storage)

## Recommended target architecture

### Identity and join flow

1. On first load, call Supabase Auth `signInAnonymously()` and persist the client session using the Supabase browser client.
2. Store the opaque Supabase user UUID in membership rows; never treat a display name as an identity.
3. `POST /api/rooms/join` accepts only a normalized code and the user's intended display name. The Vercel route validates the code, rate-limits attempts, and inserts a membership in a transaction.
4. `GET /api/rooms/:id` returns data only after a membership check. The room code itself is never a database query that returns arbitrary room contents.
5. Preserve the invitation URL behavior (`?room=CODE`) but require the user to confirm the join and name. Do not auto-join an unrecognized code silently.

### Data model

Use relational tables rather than one unbounded JSON room document:

- `rooms`: id, code_hash/code lookup token, tool type, name, owner user ID, status, created/closed timestamps, revision.
- `room_memberships`: room ID, user ID, display name, role, membership epoch, joined/left timestamps, unique `(room_id, user_id)`.
- `meetup_points`: room ID, member ID, label, latitude/longitude, mutation timestamp.
- `decision_rounds`, `decision_candidates`, `decision_votes`: explicit revisions and unique vote keys.
- `ledgers`, `ledger_members`, `ledger_expenses`, `ledger_tombstones`: integer cents, payer/split foreign keys, revision and mutation timestamps.
- `idempotency_keys`: user ID plus client request ID, action, and response hash/result, to preserve `create` retry behavior.

Keep room codes random and rate-limit failed joins. A hash or keyed digest of the code can be stored for lookup if the product does not need to display the original code server-side; otherwise store the code with strict membership-only reads and never expose a list/search endpoint.

### Realtime synchronization

Subscribe only after membership is known. For the first migration, use Supabase Postgres Changes on room-specific rows and call `refreshRoom()` after a change. Add each required table to the `supabase_realtime` publication and write RLS policies for the same membership predicate. For higher volume later, move high-frequency ephemeral events to private Realtime Broadcast and keep the durable room/ledger state in Postgres.

The existing short-poll fallback should remain temporarily. It gives a safe degradation path if a browser blocks websocket connections or if a Realtime subscription is dropped.

### Serverless boundary

Implement the existing `roomGateway` action names as Vercel route handlers first, for example `/api/rooms/action`. This minimizes UI changes: `nyc-room-adapter.js` can keep one `call(action, payload)` boundary while its transport changes from `cloudbase.callFunction()` to `fetch('/api/rooms/action')`.

The route handler should:

- validate JSON size, action names, room IDs, codes, coordinates, and ledger amounts;
- derive the user ID from the Supabase session, never from a request body `uid`;
- check membership and membership epoch on every mutation;
- use SQL transactions for join, leave/disband, decision confirmation, and ledger updates;
- use an idempotency key for create and retried writes;
- return the same `{ ok, data, code, message }` shape currently consumed by the adapter;
- keep the Supabase secret key server-only and never put it in `NEXT_PUBLIC_*` or client bundles.

## Migration sequence

1. Provision Supabase in the Vercel project or directly, select a US region close to NYC, and create server/client environment variables.
2. Create the schema, indexes, constraints, RLS policies, and Realtime publication. Test policies with anonymous and non-member users before importing data.
3. Implement a compatibility gateway with the current action names. Keep CloudBase as a read-only/rollback path during a short dual-read or export/import window.
4. Export only active CloudBase rooms; preserve room codes, owner/member identities where possible, revisions, and timestamps. Do not copy stale test rooms or abandoned anonymous identities unless the product requires them.
5. Switch `nyc-room-adapter.js` to the Vercel route and add Realtime subscriptions with polling fallback.
6. Test the matrix: create, invite URL, join from a second browser, cross-device midpoint point updates, decision votes/confirm/reopen, ledger edits/deletes, leave/disband, replayed create/write requests, expired/invalid membership epochs, and non-member access.
7. After a verified cutover, remove the CloudBase client dependency and close the old environment only after a recoverable export is retained.

## Decision

For Pintu NYC, **Supabase is the recommended replacement**. Firebase is a credible second choice if document-oriented data and very simple realtime listeners are more important than the existing relational ledger/security model. Neon alone is not a complete replacement for CloudBase because it supplies database infrastructure but not anonymous identity, browser authorization, or realtime synchronization.
