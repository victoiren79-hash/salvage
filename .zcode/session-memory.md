# Salvage — session memory

## Scope (user decision, 2026-12-10)
- Build the WHOLE project from salvage_build_plan.md, not just the daily slices: "don't consider the dates in the build plan, just do it fully... make sure everything works as it should, we don't want a rushed demo looking project."
- Quality bar: no fake numbers in UI, honesty rules from the plan, tests green before wiring.

## Environment facts
- Default `python` is MSYS2 Python 3.14 with NO pip — never use it.
- Use `py -3.11` → CPython 3.11.9. Repo venv: `.venv/` (engine+api+pytest+hypothesis+mypy+ruff+fastapi). ML venv: `ml/.venv/` (pillow, imagehash, numpy).
- Node v25.7, npm 11. Windows 11, Git Bash, OneDrive-synced repo (file locks possible; retry npm installs). 8 CPU cores, NO GPU → CPU-only training.
- Subagents hit "Insufficient Start Plan balance" — do all work in the main session.

## Dataset facts (AgriFreshNET, CC BY 4.0, doi 10.17632/42m5tb7yv9.1)
- LONGITUDINAL: same tomatoes photographed across days/classes; split must be by BATCH (done: train Nov 2-25 + WhatsApp + undated, val Nov 26-Dec 4, test = January batch; frozen, deterministic).
- aug_N_ copies exist only in Semi/Rotten classes → eval on originals only.
- Test is severe-heavy (100/154 originals); report per-class metrics.
- Zip sha256 verified: 6607a48b...53f11. Extracted tomato subset lives in data/raw/agrifreshnet/extracted (gitignored).

## Engine decisions made
- disc_boost values are multipliers (not probabilities). Severe absorbing; advance() clamps float drift.
- Hand calc: fresh 20kg@1000 → disc0 10969.61 < disc10 11604.10 < disc20 12092.57 > disc30 11937.04 (placeholders make discounting beat full price even for fresh — flagged in STATUS.md, kept per plan).
- top stage tie goes to the WORSE stage (cautious reading).

## Web facts
- react-router 7 data router + jsdom on Node 25 crashes (undici AbortSignal realm check) → tests use declarative MemoryRouter + useRoutes; keep App on createBrowserRouter.
- tsconfig has noEmit (tsc -b was emitting .js/.d.ts into src/ and vite.config.*).
- vitest needs globals: true for RTL auto-cleanup.
- Resolved versions: react 19.3.1, react-router 7.18.7, @tanstack/react-query 5.108.7, vite 5.4.21, vitest 2.1.9, tailwindcss 4.3.5, TS 5.6.3.
