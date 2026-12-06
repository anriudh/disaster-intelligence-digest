# Frontend

The React app for Disaster Intelligence Digest: the map (`/`), event pages (`/events/:id`) and analytics (`/trends`).

- `npm install`, then `npm run dev`. Set `VITE_API_BASE_URL` in `.env.local` to the backend address, for example `http://localhost:8000`.
- `npm test` runs the Vitest page tests, and `npx eslint .` lints.
- `npm run build` writes `dist/`. For the static snapshot, build with `VITE_API_BASE_URL=/`.

Setup, the API, and the snapshot deployment are described in the [root README](../README.md).
