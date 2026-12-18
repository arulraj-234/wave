# Kepo — Music Streaming Platform

Fast, minimal music streaming built with **FastAPI + Supabase PostgreSQL** (`v2/api`) and **React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + TanStack Query** (`v2/web`), powered by **JioSaavn** for discovery and streaming.

> **Status:** `v2/` is the new **Kepo** architecture (replacing the legacy Wave v1 Flask + TiDB stack in `backend/` and `frontend/`). Both coexist safely in this repo until cutover.

---

## Architecture (`v2/`)

```text
kepo/
├── v2/
│   ├── api/                 # FastAPI + Pydantic v2 + httpx + asyncpg (Supabase Postgres)
│   │   ├── app/
│   │   │   ├── main.py
│   │   │   ├── core/        # config, db (Supavisor pooler), TTL/SWR cache, JWT/bcrypt security
│   │   │   ├── schemas/     # Canonical Track, Artist, Album, Playlist, HomeFeed models
│   │   │   ├── services/    # Async JioSaavn client (shared httpx pool, smart playlist filter)
│   │   │   └── modules/     # auth (+ Supabase Google OAuth), catalog, library, playback
│   │   ├── sql/001_init.sql # Supabase Postgres schema (11 tables, RLS enabled)
│   │   ├── tests/           # Live catalog & DB-backed end-to-end smoke tests
│   │   └── render.yaml      # One-click Render Blueprint for kepo-api
│   └── web/                 # React 19 + TypeScript + Vite 8 + Tailwind v4 + TanStack Query
│       ├── public/          # Raw hand-drawn Kepo wordmarks + K favicon
│       └── src/
│           ├── app/         # Router, QueryClient, responsive shell
│           ├── modules/     # auth, listener (Home/Search/Library/Details), player (Queue)
│           ├── shared/      # API client, Supabase client, canonical TS types, UI primitives
│           └── platform/    # VITE_APP_VARIANT=player|full gate
├── jiosaavn-api/            # Upstream JioSaavn Node.js microservice
├── backend/                 # Legacy v1 Flask + TiDB API (live until cutover)
└── frontend/                # Legacy v1 React + Capacitor Android app (live until cutover)
```

---

## Key Features (v2)
- **Fast Discovery Feed (`/v2/catalog/home`):** Shared async `httpx` client, in-memory TTL + stale-while-revalidate **and** persistent Supabase `catalog_cache`.
- **No Empty Discovery Playlists & Clickable Artists:** Home strictly filters `song_count === 0` stubs and ranks `>= 5` track playlists first (while preserving real 1–2 song EPs in search & library). Every artist reference carries a real `id`.
- **Library Without Fake Stub Users:** Likes, saved playlists, and followed artists reference `(source, external_id)` with `JSONB` snapshots for instant rendering.
- **Google OAuth + Email/Password:** Email/password auth plus Supabase Auth Google sign-in (`/v2/auth/oauth/supabase` + `/auth/callback`).
- **Two App Editions (Planned):**
  - **`player` (`VITE_APP_VARIANT=player`):** Clean consumer music player (used for the public website & Play-Store-style APK — zero sync/notification/permission code).
  - **`full` (`VITE_APP_VARIANT=full`):** Separate internal APK build flavor with background sync & diagnostics.

---

## Local Development

### 1. API (`v2/api`)
```bash
cd v2/api
python -m venv venv
venv\Scripts\activate      # Windows
pip install -r requirements.txt
cp .env.example .env       # Set DATABASE_URL (Supabase Transaction Pooler, port 6543)
uvicorn app.main:app --reload
```

### 2. Web (`v2/web`)
```bash
cd v2/web
npm install
cp .env.example .env
npm run dev
```

### 3. Smoke Tests
```bash
cd v2/api
python tests/smoke_catalog.py   # Live JioSaavn catalog & latency checks
python tests/smoke_db.py        # Full Auth → Onboarding → Library → Playback → Cache DB test
```

---

## Deployment
- **Database & Auth:** Supabase (`PostgreSQL 17`, RLS enabled on all tables).
  - Enable Google OAuth under **Authentication → Providers → Google**, and add `https://<your-domain>/auth/callback` to **URL Configuration**.
- **API (`v2/api`):** Render Blueprint via [`v2/api/render.yaml`](v2/api/render.yaml) (set `DATABASE_URL` and update `ALLOWED_ORIGINS` with your Kepo Vercel URL).
- **Web (`v2/web`):** Vercel project **`kepo`** (`rootDirectory: v2/web`, framework `vite`). Set `VITE_API_URL`, `VITE_APP_VARIANT=player`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY`.

---

## Legacy v1 (`backend/` & `frontend/`)
The original Wave v1 app remains intact until Kepo v2 is verified in production:
- Web: [wavemusic-six.vercel.app](https://wavemusic-six.vercel.app)
- JioSaavn API: `https://wave-music-api.onrender.com/api`
