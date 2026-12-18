# Deploying Salvage

Two pieces: the **API** (FastAPI + ONNX) and the **web app** (static Vite
build). The **How SALVAGE works** page reads committed JSON, so it works even if
the API is unavailable.

## Published demo (one Vercel project)

The app is live at **<https://salvage-sable.vercel.app>**. One Vercel project
runs both pieces through [Vercel Services](https://vercel.com/docs/services):

| Service | Root | Entrypoint | What it serves |
|---|---|---|---|
| `web` | `web/` | Vite | The frontend, with SPA rewrites for `/scan`, `/stock`, `/batch/*`, `/method` |
| `api` | `.` | `vercel_app:app` (`vercel_app.py`) | The same FastAPI app as `api/app/main.py`, mounted under `/api` |

The frontend's production build uses the same-origin `/api` base URL
automatically (see `web/src/api/client.ts`), so there is no CORS configuration
or `VITE_API_URL` to set for this path. Root `requirements.txt` lists the Python
service dependencies and `.python-version` pins Python 3.12.

Vercel Functions write only to `/tmp`, which is wiped on a cold start. For the
demo, a private Vercel Blob store (`salvage-state`) keeps a SQLite snapshot in
sync: `vercel_state.py` restores it before the app starts, checks the ETag
before each request, and uploads a consistent backup after every mutating
request. `BLOB_READ_WRITE_TOKEN` is connected to the project. This shared store
is intended for demo traffic; use a normal SQLite volume or real database for a
multi-writer production deployment.

Redeploy after logging in to Vercel (the checkout is linked to the project):

```bash
npx vercel deploy --prod --yes --project salvage
```

To recreate the Blob link on another Vercel account:

```bash
npx vercel link --yes --scope <team> --project salvage
npx vercel blob create-store salvage-state --access private --region iad1 --yes
npx vercel deploy --prod --yes --project salvage
```

## Alternative: split Render + Vercel

If you prefer a long-running container for the API instead of Vercel Functions:

### 1. API on Render (free)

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
"Waking up the server…" note while it retries; opening the stall retries too.
The **How SALVAGE works** page never depends on the API.

## 2. Web app on Vercel (free, split mode)

1. Vercel → **New Project** → import the same repo.
2. Set **Root Directory** to `web`. `web/vercel.json` sets the build command,
   output directory and SPA rewrites.
3. Add the environment variable:
   `VITE_API_URL=https://salvage-api.onrender.com`
4. Deploy. Then copy the deployment URL back into `render.yaml`
   (`SALVAGE_CORS_ORIGINS`) and redeploy the API so CORS allows it.

## 3. Verify from a phone

- Open <https://salvage-sable.vercel.app> (or the split deployment URL) on mobile
  data (not Wi-Fi) from a cold start.
- The app must land on **Scan** with no sign-in form. Add a batch by hand (or
  upload a real photo); the local model runs only on the vendor's photo.
- Confirm a condition, add the batch, open its recommendation, tap **Do this**,
  then check Impact.
- Open **How SALVAGE works** before the API has woken up: its figures must render.

## Environment variables

| Where | Variable | Purpose |
|---|---|---|
| Vercel (single project) | `BLOB_READ_WRITE_TOKEN` | Connected by the `salvage-state` Blob store; lets `vercel_state.py` sync the demo SQLite snapshot across cold starts. Not needed for local runs. |
| Render (split mode) | `SALVAGE_CORS_ORIGINS` | Comma-separated origins allowed to call the API. |
| Vercel (split mode) | `VITE_API_URL` | API base URL baked into the web build. Not needed for the single-project Vercel Services deployment, which uses `/api`. |
| Render | `PORT` | Set by the host; the container binds to it. |
| Render | `SALVAGE_DATA_DIR` | Directory holding the SQLite file. Defaults to `/app/data`; attach a disk there for durability across restarts. |
| Render | `SALVAGE_DEMO_RESET_TOKEN` | Optional. Enables `POST /demo/reset`, which then requires the same value in an `X-Demo-Token` header. **Leave it unset on a public deployment**: the endpoint is disabled (503) and cannot clear the starter stock. |
| Render | `SALVAGE_ALLOW_ANONYMOUS` | Legacy, **not needed by the web app**. When `1`, a request with no token resolves to the starter stall. Leave unset: the app opens the stall with an explicit token, and an anonymous path only widens access. |
| Render | `SALVAGE_STARTER_STALL` | Optional. Defaults to open. Set `0` on a deployment that wants the account API instead of the public starter stall; `POST /stall/session` then answers 403. |
| Render | `SALVAGE_SEED_STOCK` | Optional, local only. When `1`, the starter stall is seeded with three example batches at startup. Leave unset on a public deployment; the app itself never loads sample stock. |
| Render | `SALVAGE_DB_PATH` | Optional. Overrides the database **file**; `:memory:` gives a throwaway database. |

## The front door: no account

The web app's first API call is `POST /stall/session`. It takes no body and no
caller input, and returns a token for the one **starter stall**:

```json
{"vendor_id": "v_demo", "name": "Mukamana stall", "token": "slv_..."}
```

The stall starts empty. Scan offers three bundled sample photographs (fresh
tomato, deteriorating banana, severely deteriorated tomato) that are fetched
as static files and posted to the real `/scan` endpoint; the vendor can always
upload their own photo instead. `POST /stall/sample` remains an authenticated
API fixture that seeds three stock rows, is idempotent, and refuses any stall
other than the starter one; no screen calls it.

The token is stored in the browser's `localStorage` under
`salvage.vendor.token`, and every later call sends it as a Bearer token. The
server holds only its SHA-256 hash, and the hash is rotated on every API restart,
so an old token stops working and the app opens a new stall automatically.

Two consequences to state plainly:

- **The starter stall is shared.** On a public deployment every visitor's stock
  and recorded actions are the same rows. That is acceptable for the sample rows
  loaded on request, and it is why the account API below still exists: a
  deployment with real vendors sets `SALVAGE_STARTER_STALL=0` and gives them
  private stalls.
- **No password can be lost, because there is none.** The starter token is issued
  by the server at startup and never displayed to the vendor.

The app does not render a sign-in or sign-out control.

## The account API (optional)

A deployment that prefers private stalls can turn the open door off and register
stalls through the API. No email is required and there is no password reset. A
stall is registered with a name and a password of at least 8 characters:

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

**The account client can revoke a session.** `DELETE /vendors/session` marks that
session revoked; a copy of the token taken from the device stops working.
Changing the password revokes every other live session for that stall. The
starter stall has no sign-out, because it has no account to leave: the app simply
keeps its token until the server rotates it.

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

## The session reset is off unless you turn it on

`POST /demo/reset` clears the starter stall's recorded actions. It no longer
recreates batches. It is destructive, so it is gated:

- unset `SALVAGE_DEMO_RESET_TOKEN` → the endpoint answers 503 `demo_reset_disabled`;
- set it → the request must carry `X-Demo-Token: <the same value>`, or it is 403.

For local work, export any value you like. For a public deployment, leave it
unset: a vendor who wants the sample inventory gone uses **Clear stock** in
Stock, which removes every live batch and withdraws its actions from Impact.

## Notes

- The Docker image installs only `onnxruntime`, not PyTorch: the two models ship
  as self-contained `model.onnx` (stage classifier, ~6 MB) and `produce.onnx`
  (produce recogniser, ~4 MB) under `ml/artifacts/`.
- Runtime dependencies come from `api/requirements.txt`, the same file local
  setup uses; the Docker image installs exactly this list, so a package missing
  there breaks the image build rather than only local setup.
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
