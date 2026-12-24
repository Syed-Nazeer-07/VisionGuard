<div align="center">
  <img src="apps/web/public/brand-mark.svg" width="72" alt="VisionGuard logo" />

  <h1>VisionGuard</h1>
  <p><strong>Traffic video analysis, directly in the browser.</strong></p>
  <p>Inspect recordings, track vehicles across frames, and turn observations into reviewable session records.</p>
  <p><a href="https://visionguard.syednazeerofficial2007.workers.dev/">Live application</a> &nbsp;·&nbsp; <a href="#getting-started">Quick start</a> &nbsp;·&nbsp; <a href="docs/README.md">Documentation</a></p>
  <p><sub>React · TypeScript · YOLO11s · ONNX Runtime Web · Supabase</sub></p>
  <a href="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml"><img alt="Main branch CI" src="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
</div>

---

## What VisionGuard does

VisionGuard is a browser-first computer vision workspace for examining authorized traffic footage. A YOLO11s ONNX detector runs in a dedicated web worker; optical tracking maintains session-level vehicle IDs between detector observations. The interface brings video playback, overlays, incident review and reporting together without requiring a persistent Python inference server.

| Analyze | Review | Report |
| --- | --- | --- |
| Local video, camera or a permission-granted browser tab | Track observations, flag incidents and review candidates | Explore session history and export PDF or CSV findings |

> [!IMPORTANT]
> VisionGuard is a functional release candidate, not a validated traffic enforcement system. Preliminary [footage evaluations](docs/VISIONGUARD_OVERHAUL_QA.md) found substantial missed detections and localization errors. Speed estimates and review flags are not verified road speeds or confirmed offences.

## Capabilities

| Area | Functionality |
| --- | --- |
| Live monitoring | Four agency-published live HLS feeds, automatic playback, browser-side vehicle detection overlays and camera-scoped track IDs |
| Video analysis | Vehicle classification, tracking overlays, seeking, playback speed, cached tiled frame inspection and synchronized fullscreen |
| Analytics | Session history, repeatedly observed track IDs, class distribution and recorded observations |
| Incident review | Automatic review candidates, manual flags and reviewed/dismissed/reopened states |
| Reports | Session and vehicle PDF/CSV exports; incident-review CSV |
| Data controls | Account-scoped local metadata, optional cloud synchronization and explicit original-video retention |
| Workspace | Responsive navigation, light/dark/system appearance and account settings |

See [tracking and startup checks](docs/TRACKING_CHECKS.md) for measured results and known limits. Live analysis handles one video source at a time. [Live monitoring](docs/LIVE_MONITORING.md) is a separate four-camera traffic view which shares one model runtime and isolates vehicle tracking per feed. It does not scrape streams or download YouTube videos. Tab capture requires user consent.

## Engineering highlights

- **Browser-side inference:** WebGPU where supported, with a WASM fallback; detection does not require uploading original footage.
- **Runtime separation:** video playback, inference, tracking and persistent session data have independent responsibilities.
- **Local-first records:** IndexedDB stores analysis metadata; Supabase synchronization and original-video storage are optional.

## Architecture

```mermaid
flowchart LR
    A[Recording / camera / shared tab] --> B[Browser video player]
    B --> C[YOLO11s ONNX worker]
    C --> D[Vehicle tracking and overlay]
    D --> E[Account-scoped session ledger]
    E --> F[History / analytics / review / reports]
    E --> G[IndexedDB]
    E -. Optional metadata sync .-> H[Supabase]
    B -. Explicit video upload .-> I[Backblaze B2]
```

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS |
| Inference | YOLO11s, ONNX Runtime Web, Web Workers, optical tracking |
| Identity and metadata | Supabase Auth, PostgreSQL, row-level security |
| Local persistence | IndexedDB |
| Optional original-video storage | Backblaze B2 via authenticated Supabase Edge Functions |
| Hosting | Cloudflare Workers |
| Quality | Vitest, Oxlint, browser smoke tests, tracking evaluation and GitHub Actions |

See the [architecture guide](docs/ARCHITECTURE.md) for runtime boundaries and compatibility details.

## Getting started

**Requirements:** Git, Node.js 22, npm and a modern Chromium browser (Chrome or Edge recommended).

```bash
git clone https://github.com/Syed-Nazeer-07/VisionGuard.git
cd VisionGuard
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Configure detection

The model weights are not committed. Provide a compatible, appropriately licensed YOLO11s ONNX export at:

```text
apps/web/public/models/yolo11s.onnx
```

Alternatively set a public HTTPS model URL with `VITE_YOLO_MODEL_URL` in `apps/web/.env.local`. Review the [model setup and validation guide](docs/MODEL_SETUP.md) before choosing an export. Without compatible weights, the interface can load but inference cannot run.

### Configure authentication and optional cloud services

Copy `apps/web/.env.example` to `apps/web/.env.local` and set the public browser configuration:

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
VITE_VIDEO_STORAGE_PROVIDER=b2
```

Without valid Supabase configuration, the local demo adapter is available; sample records are not genuine analysis results. Configured cloud synchronization requires the database migrations and access policies. Optional B2 upload requires separate server-side credentials and storage configuration.

Never expose service-role keys, OAuth client secrets or B2 application keys in browser variables or commits.

## Development and verification

```bash
npm run lint
npm run build
npm run test -w web
npm run test:architecture
npm run test:tracking-eval
npm run test:deploy
```

CI also verifies public navigation and responsive layout in Chrome. The production build is `npm run build:pages`; follow the [Cloudflare deployment guide](docs/CLOUDFLARE_PAGES.md) for the required environment settings.

A green build is not a guarantee of detection accuracy, live model availability, authentication, or successful production storage operations. See the [release checklist](docs/RELEASE_CHECKLIST.md) and [tracking evaluation guide](docs/BROWSER_TRACKING_EVALUATION.md).

## Repository structure

```text
apps/web/          Browser application, inference worker and tests
worker/            Cloudflare Worker and routing tests
supabase/          Database migrations, edge functions and auth templates
scripts/           Build checks, model tools and regression utilities
docs/              Architecture, setup, operation and evaluation guides
.github/           CI and model export workflows
```

## Responsible use

- Original footage is not automatically uploaded for detection. Retention and B2 upload are opt-in.
- Speed readings are **uncalibrated visual estimates**, not verified road speeds. Review flags are not confirmed offences.
- Tracking IDs are session-scoped, not licence plates or persistent vehicle identities. Occlusion and ID switches can affect counts.
- Use only footage you are authorized to analyze.

Read the [operations and privacy guide](docs/OPERATIONS.md) for storage, recovery and synchronization behavior.

## Documentation and contribution

- [Documentation index](docs/README.md)
- [Contribution guide](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)
- [Media credits and third-party licensing notes](docs/MEDIA_CREDITS.md)

A repository-wide software license has not been selected. Third-party code, model weights and media remain subject to their respective licenses.

---

Built and maintained by [Syed Nazeer](https://github.com/Syed-Nazeer-07).
