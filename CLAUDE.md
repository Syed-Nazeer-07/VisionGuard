# VisionGuard

Traffic video analysis that runs in the browser: React 19, TypeScript, Vite, YOLO11 through ONNX Runtime Web, Supabase for accounts and data, optional Backblaze B2 video storage, Cloudflare Workers hosting.

## Commands

Node 22 (`.nvmrc`, same as CI). Run from the repository root.

```powershell
npm ci
npm run dev                  # http://localhost:3000
npm run lint
npm run build
npm run test -w web
npm run test:architecture
npm run test:deploy
npm run test:tracking-eval
```

One test file: `npm run test -w web -- <path under apps/web>`.

`Start-VisionGuard.bat` and `Stop-VisionGuard.bat` are the one-click Windows launcher.

## Layout

| Path | Contents |
| --- | --- |
| `apps/web/src/pages`, `components` | Screens and UI |
| `apps/web/src/pipeline`, `workers` | Inference, tracking, rendering |
| `apps/web/src/services` | Persistence, upload and recovery adapters |
| `worker/` | Cloudflare Worker |
| `supabase/migrations`, `functions` | Schema, access rules, edge functions |
| `scripts/` | Build checks, evaluation, model tools |

Design detail: `docs/ARCHITECTURE.md`.

## Rules

- Inference runs only in the browser. Do not add a Python or localhost analysis server; `npm run test:architecture` rejects it. An empty local `backend/` folder is a leftover.
- One tracker per feed. Speed is shown only for the sample clip, estimated from its lane markings (`apps/web/src/pipeline/tracker/roadPlane.ts`), and the live cameras, roughly estimated from lane markings and car sizes (`apps/web/src/monitoring/sources.ts`); all other video shows moving or stopped. Never present a speed as measured.
- Keep historical-data compatibility (`apps/web/src/services/legacyAnalysisArtifacts.ts`).
- Add new migrations; do not edit ones already in `supabase/migrations`. Ask before applying anything to a remote Supabase project, and confirm which project first.
- Every table holding user data needs row-level security that limits rows to their owner.
- Only public values go in `VITE_*`. Never put service-role keys, OAuth secrets or B2 keys there or in commits.
- Do not commit model weights (`*.onnx`, `*.pt`), footage or test output.

## Gotchas

- Vite reads `apps/web/.env.local`, **not** the root `.env`. Without it (and without `VITE_*` in the shell) the app runs on a local demo adapter with sample records. Template: `apps/web/.env.example`.
- The model is not in git: `apps/web/public/models/yolo11s.onnx`, or set `VITE_YOLO_MODEL_URL`.
- Hot reload is off (`hmr: false`). Refresh the browser after a change.
- Port 3000 is strict, and ActionBridge uses it too.
- A push to `main` is set up to build and deploy on Cloudflare (`docs/CLOUDFLARE_PAGES.md`).

## Done means

Lint, build, web tests and the three `test:*` checks pass. Add a test for changed behaviour. For UI changes, check desktop and mobile widths, keyboard use and both themes. Passing CI does not show real detection accuracy, cloud storage or sign-in working; say what was not checked.
