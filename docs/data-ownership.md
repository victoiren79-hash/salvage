# Where the data lives, and how SALVAGE knows whose it is

Written from the code as it stands, not from an earlier description of it. Every
claim here is enforced by a test; the file names the test.

## One database, one row per owner

The API stores everything in a single SQLite file (`SALVAGE_DATA_DIR/salvage.db`,
default `data/`). There is no per-vendor file and no per-vendor schema. Ownership is a
**column**, on every table that holds vendor data, and it is in the `WHERE` clause of
every query.

| What | Table | Owner column | Notes |
|---|---|---|---|
| Vendor accounts | `vendors` | `vendor_id` (primary key) | Name, password hash, saved price, currency, creation time. |
| Sessions | `sessions` | `vendor_id` | One row per signed-in device. Keyed by the token's SHA-256. Revoked on sign-out. |
| Produce batches | `batches` | `vendor_id` | Weight, price, photo, condition, AI estimate. Primary key is `(vendor_id, batch_id)`. |
| Batch photos | `batches.photo_jpeg` | `vendor_id` (same row) | A BLOB on the batch row: no separate file, so no orphan and no path to guess. |
| Recorded actions | `actions` | `vendor_id` | The chosen option, the value, the weight and price it was valued at, and the exchange rate. |
| Batch history | `events` | `vendor_id` | Created, corrected, removed, action recorded, action reversed. |
| Batch number counters | `id_counters` | `vendor_id` | Per-vendor, so each stall's batches are numbered from 1. |

`batch_id` is unique **per vendor**, not globally: two stalls can both have a `b_001`,
and each query names which one it means. That is why the primary key is
`(vendor_id, batch_id)` and why every lookup takes both.

## How a request is identified

1. The client sends `Authorization: Bearer <token>`.
2. `auth.current_vendor` (`api/app/auth.py`) parses it, hashes it with SHA-256, and
   looks the hash up in `sessions` (live sessions) and then in `vendors.token_hash`
   (tokens issued before sessions existed).
3. It returns a `Vendor` — a `vendor_id` and a display name. **Nothing else.** No
   endpoint accepts a vendor id from the caller; a `vendor_id` field in a request body
   or an `X-Vendor-Id` header is ignored, and `test_two_vendors.py` proves it.
4. Routes construct a `Store` for that `vendor_id` (`routes/batches.py:get_store`),
   and every repository call takes the vendor id and filters on it
   (`api/app/repository.py`).

So the answer to "how does it know which shop owns which data" is: **the token resolves
to one vendor id, and that id is the first argument of every query.** There is no code
path where a row is selected, updated or deleted without it.

## What a vendor cannot do

Every attempt is a test in `api/tests/test_two_vendors.py`:

- Read another stall's batch, recommendation, photo or history — **404**.
- Correct or remove another stall's batch — **404**, and the owner's row is unchanged.
- Record an action on another stall's batch — **404**.
- See another stall's actions in their ledger or totals — the query is scoped, so
  another stall's actions are simply absent.
- Change another stall's name, saved price or currency — there is no endpoint that
  takes a subject other than the token.
- Learn that another stall's batch id exists: another stall's id and a nonexistent one
  answer with the same status and code, differing only in the id the caller typed.

`b_001` in one stall and `b_001` in another are separate rows. A batch id alone grants
nothing.

## The token: what is stored, where, and for how long

**The raw token is in the browser's `localStorage`.** It is not a cookie, and it is not
sent with page requests — the app attaches it to API calls as a header. Any script
running on this origin can read it, so an XSS bug would expose it. That is a real
limitation; the alternative (an httpOnly cookie) needs a same-origin deployment and
CSRF handling, which this app does not have.

**The database never holds the raw token.** It holds `sha256(token)` — in
`sessions.token_hash` for sessions, and in `vendors.token_hash` for tokens issued
before sessions existed. A copy of the database cannot be used to sign in.

**The password is not the token.** It is hashed with PBKDF2-HMAC-SHA256 (600 000
iterations, random 16-byte salt) and compared in constant time. Signing in issues a
fresh session token; the password is never sent again.

**Signing out revokes.** `DELETE /vendors/session` sets `sessions.revoked_at`, and from
that moment the token is refused — the hash is still in the table, but the row is dead.
The old design could not do this: it had a single token hash on the vendor row, so
"sign out" only deleted the browser's copy while the credential stayed valid forever.

**Signing in as another vendor cannot show the previous stall's data.** Sign-out clears
the React Query cache as well as the token (`TabShell.signedOut`), so the next stall's
screens start empty. Nothing was ever fetched with the wrong token, but a cached list
rendered for a moment under a new name would be a leak a vendor could not explain.

## What this design does not claim

- **No password reset.** There is no email channel to prove a stall is yours, so a lost
  password means starting a new stall. The sign-in screen says so.
- **Name-based sign-in is not unique.** Two stalls may share a display name; signing in
  with such a name is refused (`ambiguous_stall_name`) rather than guessing.
- **No rate limit at the edge.** The throttles are in-process token buckets, so two
  workers have two budgets. A public deployment should also limit at the proxy;
  `docs/deploy.md` says so.
- **The demo inventory is owned by the demo vendor.** A new stall starts empty, and the
  seeded batches are not reachable from a real account.
