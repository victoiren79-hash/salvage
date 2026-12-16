# Deploying Salvage

Two pieces: the **API** (FastAPI + ONNX, needs a Python container) and the
**web app** (static Vite build). The Impact screen reads committed JSON, so it
works even if the API is asleep or broken.

## 1. API on Render (free)

1. Push this repo to GitHub (it is already public).
2. Render dashboard → **New → Blueprint** → pick the repo. It reads `render.yaml`:
   - Docker build from the root `Dockerfile` (engine + sim + artifacts included),
   - health check on `/health`,
   - free plan, so it sleeps after idle.
3. Note the URL (e.g. `https://salvage-api.onrender.com`) and check it:
   `curl https://salvage-api.onrender.com/health` → `{"status":"ok","model_loaded":true,"storage_ready":true}`.
   **Check `storage_ready`**, not just the 200: the process can be up while its
   database is missing or unreadable, and then every stock read answers 503. On
   the free plan the disk is ephemeral, so a restart wipes the database; attach a
   disk at `SALVAGE_DATA_DIR` if records must survive.

**Cold starts are real.** The app calls `/health` on load and shows a
"Waking up the server…" note while it retries; the Impact tab never depends on
the API.

## 2. Web app on Vercel (free)

1. Vercel → **New Project** → import the same repo.
2. Set **Root Directory** to `web`. `web/vercel.json` sets the build command,
   output directory and SPA rewrites.
3. Add the environment variable:
   `VITE_API_URL=https://salvage-api.onrender.com`
4. Deploy. Then copy the deployment URL back into `render.yaml`
   (`SALVAGE_CORS_ORIGINS`) and redeploy the API so CORS allows it.

## 3. Verify from a phone

- Open the Vercel URL on mobile data (not Wi-Fi) from a cold start.
- Scan a photo, check Stock, open a recommendation, tap **Do this**, check Impact.
- The Impact tab must render even before the API has woken up.

## Environment variables

| Where | Variable | Purpose |
|---|---|---|
| Render | `SALVAGE_CORS_ORIGINS` | Comma-separated origins allowed to call the API. |
| Vercel | `VITE_API_URL` | API base URL baked into the web build. |
| Render | `PORT` | Set by the host; the container binds to it. |
| Render | `SALVAGE_DATA_DIR` | Directory holding the SQLite file. Defaults to `/app/data`; attach a disk there for durability across restarts. |
| Render | `SALVAGE_DEMO_RESET_TOKEN` | Optional. Enables `POST /demo/reset`, which then requires the same value in an `X-Demo-Token` header. **Leave it unset on a public deployment**: the endpoint is disabled (503) and cannot wipe the demo. |
| Render | `SALVAGE_ALLOW_ANONYMOUS` | Optional, **for local demos only**. When `1`, a request with no token resolves to the demo vendor that owns the sample inventory. Leave unset on a public deployment: it reopens the exact gap auth closed. |
| Render | `SALVAGE_DB_PATH` | Optional. Overrides the database **file**; `:memory:` gives a throwaway database (used by tests). |

## Vendor accounts and sessions

No email is required and there is no password reset. A stall is registered with a
name and a password of at least 8 characters:

```bash
curl -X POST https://salvage-api.onrender.com/vendors \
  -H 'Content-Type: application/json' \
  -d '{"name": "Mukamana stall", "password": "choose-one"}'
```

```json
{"vendor_id": "v_3f2a...", "name": "Mukamana stall", "token": "slv_..."}
```

The password is stored as a PBKDF2-HMAC-SHA256 hash (600,000 iterations, with the
iteration count and salt in the stored value). Signing in again uses
`POST /vendors/session` with the same two fields and returns a new session token.
The token is shown **once**, stored server-side only as a SHA-256 hash, and sent
as `Authorization: Bearer <token>` on every `/batches` and `/impact` call. The web
app saves it in this browser's `localStorage`.

**Sign out revokes the session.** The app calls `DELETE /vendors/session`, which
marks that session revoked; a copy of the token taken from the device stops
working. Changing the password revokes every other live session for that stall.

Three limitations, stated plainly rather than papered over:

1. **No password recovery.** A forgotten password cannot be reset, because proving
   a stall is yours needs an email or phone channel that this project does not
   have. The old records remain on the old stall but cannot be reached.
2. **A pre-session token cannot be revoked.** A token issued by the build before
   sessions existed is still accepted through the legacy `vendors.token_hash`
   fallback, and that column has no revocation flag: it survives sign-out and a
   password change, and only deleting the vendor row ends it. Accounts created now
   never receive that kind of token (registration writes a random row value that
   is shown to nobody and issues a session), so this affects only a database
   carried forward from the earlier build.
3. **`localStorage` is script-readable.** An XSS bug on this origin could read the
   token. An httpOnly cookie would be safer but needs a same-origin deployment and
   CSRF handling, which this split-origin deploy does not have. No secret is ever
   in the frontend bundle.

## The demo reset is off unless you turn it on

`POST /demo/reset` reloads the seeded batches and clears the session ledger. It is
destructive, so it is gated:

- unset `SALVAGE_DEMO_RESET_TOKEN` → the endpoint answers 503 `demo_reset_disabled`;
- set it → the request must carry `X-Demo-Token: <the same value>`, or it is 403.

For a local demo, export any value you like. For a public deployment, leave it
unset: a vendor who wants the sample inventory gone removes those batches one at
a time from Stock, which is a normal, non-destructive operation.

## Notes

- The Docker image installs only `onnxruntime`, not PyTorch: the model ships as
  a single self-contained `model.onnx` (~6 MB).
- Runtime dependencies come from `api/requirements.txt`, the same file local
  setup uses; a clean-environment test installs it and imports `app.main`, so a
  package missing there fails a test rather than the container.
- `data/` is never in the image; inference needs only `ml/artifacts/`. The SQLite
  database is created under `SALVAGE_DATA_DIR` on first start.
- `sim/run_all.py` is not run in production: `/simulate` runs a reduced,
  seeded version on demand and the committed full results are served statically.
- `POST /simulate` needs no credential and costs seconds of CPU per call, so it is
  bounded: one run per process (`429 simulation_busy`) and `n_runs` capped at 400.

### Abuse limits (added after the post-remediation audit)

Three controls, all configurable, all defaulting to something safe:

| Variable | Default | What it does |
|---|---|---|
| `SALVAGE_REGISTER_LIMIT` | `5/60` | New stalls allowed per client per minute. `off` disables. |
| `SALVAGE_SCAN_LIMIT` | `30/60` | Photo checks allowed per client per minute. `off` disables. |
| `SALVAGE_MAX_BODY_BYTES` | `12000000` | Largest request body; anything bigger is 413 `request_too_large`. |
| `SALVAGE_RATE_LIMIT` | `on` | Set `off` to disable both rate limits. |
| `SALVAGE_TRUSTED_PROXIES` | unset | Comma-separated IPs/CIDRs allowed to set `X-Forwarded-For`. |

**The limits are per process.** Counters live in memory, so two uvicorn workers
mean two independent budgets and the effective ceiling doubles. They are a speed
bump against one script, not a distributed gate; a public deployment still wants
a real limit at the reverse proxy (Cloudflare, Render's own, nginx `limit_req`).

**Forwarded headers are not trusted by default.** `X-Forwarded-For` is a claim by
the caller, and a caller who could set it freely would get a fresh budget with
every request. Set `SALVAGE_TRUSTED_PROXIES` to your proxy's addresses so the
limit keys on the real client, not the proxy. With Render, that is the internal
load-balancer range; without it, every request appears to come from the proxy and
*all* vendors share one budget.

`GET /health` reports `storage_ready`. Point the platform's health check at
that field so a broken database does not pass as a healthy deploy.
