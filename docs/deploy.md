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
   `curl https://salvage-api.onrender.com/health` → `{"status":"ok","model_loaded":true}`.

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

## Notes

- The Docker image installs only `onnxruntime`, not PyTorch: the model ships as
  a single self-contained `model.onnx` (~6 MB).
- `data/` is never in the image; inference needs only `ml/artifacts/`.
- `sim/run_all.py` is not run in production: `/simulate` runs a reduced,
  seeded version on demand and the committed full results are served statically.
