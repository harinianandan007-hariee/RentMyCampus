# RentMyCampus — Full-Stack Architecture

RentMyCampus is structured into three clearly separated layers alongside shared contracts and tests:

## Directory Overview

- **`frontend/`**: React 19 + Tailwind CSS v4 + Motion SPA (`src/pages/`, `src/components/`, `src/layouts/`, `src/hooks/`, `src/context/`, `src/services/`, `src/utils/`, `src/assets/`, `src/styles/`, `public/`, `index.html`).
- **`backend/`**: Express server (`backend/server.ts`) organized into `src/routes/`, `src/controllers/`, `src/services/`, `src/middleware/`, `src/validators/`, and `src/utils/` (Firebase ID token verification, HMAC/AES-256-GCM Register Number lookup sealing, sliding-window rate limiting, and security headers).
- **`database/`**: Active Firebase Firestore & Storage implementation (`database/firebase/firestore.rules`, `storage.rules`, `firebase.ts`, `services/firebaseOperations.ts`, `services/invoicePdf.ts`), `database/schemas/firebase-blueprint.json`, `database/indexes/firestore.indexes.json`, `database/documentation/`, and preserved reference SQL migrations in `database/supabase/`. Root compatibility links (`firestore.rules`, `storage.rules`, `firebase-blueprint.json`, `firebase-applet-config.json`) keep Vite and Firebase CLI/RPC deployment working seamlessly.
- **`shared/`**: Domain TypeScript types, API contracts, official 19-category & 59-SKU catalogue constants, and deterministic currency/rental pricing utilities.
- **`tests/`**: Security rules specification (`security_spec.md`, `firestore.rules.test.ts`) and unit checks (`pricing.test.ts`).

## Scripts

- `npm run dev` — Starts Express + Vite dev middleware on port 3000 (`tsx backend/server.ts`)
- `npm run build` — Builds `frontend/` production bundle to `dist/`
- `npm run lint` — Runs TypeScript check (`tsc --noEmit`) across all layers
