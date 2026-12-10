# Salvage web

Mobile-first React frontend for Salvage: it tells a small tomato vendor which
batch to act on first and what the most profitable move is.

## Stack

React 19 + TypeScript + Vite + Tailwind CSS v4 (CSS-first tokens in
`src/app/theme.css`), TanStack Query for data, react-router for the three-tab
shell (Scan · Stock · Impact).

## Run it

```bash
npm install
npm run dev        # dev server on http://localhost:5173
npm run test       # vitest, watchless
npm run typecheck  # tsc -b
npm run build      # type-check + production build into dist/
```

## Configuration

`VITE_API_URL` — base URL of the Salvage backend (default
`http://localhost:8000`). Copy `.env.example` to `.env` to change it.

## Folder layout

```
web/src/
  app/        App.tsx  routes.tsx  theme.css  TabShell.tsx  NotFoundPage.tsx
  api/        client.ts  types.ts (hand-written until generated from openapi.json)
  components/ EmptyState.tsx
  features/   scan/  stock/  impact/   (recommend/ comes with the decision screen)
  test/       setup.ts
```

## Conventions

- Design tokens (colours, radii, tap-target size) live in `src/app/theme.css`;
  the AA-safe palette variants and their measured contrast ratios are documented
  there. Status is never colour alone: colour + icon + text.
- Minimum tap target is 48px (`min-h-tap`).
- No hard-coded numbers in UI strings: every number shown must come from API
  data.
- `prefers-reduced-motion` is respected globally.
