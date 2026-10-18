# ResolveAI Console (React + Vite + TypeScript)

The support team's screen: see every ticket and its timeline, approve or reject refunds the agent could not auto-approve, and watch the numbers. It talks to the API's `/admin` routes.

## Run it

```bash
# terminal 1: the API (needs ADMIN_API_KEY in apps/api/.env)
cd apps/api && npm run dev

# terminal 2: the dashboard
cd apps/dashboard
npm install
npm run dev          # http://localhost:5173
```

Sign in with the same `ADMIN_API_KEY` from `apps/api/.env`.

## What is where

| File | Job |
| --- | --- |
| `src/api.ts` | Small client for the admin API (adds the Bearer key, turns errors into `ApiError`) |
| `src/useLoad.ts` | A hook that loads data and exposes `reload()` |
| `src/App.tsx` | Sign-in state, tabs, notices |
| `src/components/` | `Login`, `Overview`, `Tickets` (with detail panel), `Refunds` |
| `src/format.ts` | Phone masking, rupees, dates |

## Design choices

- **Phone numbers are masked** (last 4 digits) so screenshots and screen-sharing do not leak customers.
- **Honest notices:** after an action the console says whether the WhatsApp message really went out.
- **The key lives in `sessionStorage`**, so it disappears when the tab closes. No cookies, no storage on disk.
- **No UI framework or state library:** plain React hooks and CSS, so every line is readable.
- **Dev proxy:** Vite forwards `/admin` to `localhost:3000`, so there are no CORS issues while building.

## Production

Build with `npm run build`, host `dist/` on any static host (Vercel, Netlify), set `VITE_API_URL` to your API's address at build time, and set `DASHBOARD_ORIGIN` on the API so the browser is allowed to call it.

## Tests

`npm test` runs 12 tests: formatting, the API client, and the whole console rendered with a fake API (sign-in, ticket timeline, refund approval, rejection rules).
