<div align="center">
  <img src="apps/web/public/brand-mark.svg" width="72" alt="VisionGuard logo" />

  <h1>VisionGuard</h1>
  <p><strong>Traffic video analysis that runs in your browser.</strong></p>
  <p>Detect and follow cars, trucks, buses and motorcycles on live cameras or your own recordings.</p>
  <p><a href="https://visionguard.syednazeerofficial2007.workers.dev/">Live application</a> &nbsp;·&nbsp; <a href="#getting-started">Quick start</a> &nbsp;·&nbsp; <a href="docs/README.md">Documentation</a></p>
  <a href="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml"><img alt="Main branch CI" src="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
</div>

![VisionGuard landing page](docs/images/landing.jpg)

## Live monitoring

Four public traffic cameras side by side, each with its own vehicle tracking, counts and estimated speeds.

![Four live cameras with tracked vehicles](docs/images/live-monitoring.jpg)

<sub>Camera images: <a href="https://deldot.gov/map/">Delaware DOT</a>.</sub>

## Live analysis

Open a video file, a camera or a browser tab you choose to share. Vehicles are boxed, counted by type and listed beside the player.

![A motorway recording with vehicles boxed and listed](docs/images/live-analysis.jpg)

<sub>Sample footage: <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels</a>, CC BY 4.0.</sub>

## Features

| Area | What you get |
| --- | --- |
| Live monitoring | Four live HLS cameras, a camera picker per tile, fullscreen and automatic reconnect |
| Live analysis | Local video, device camera or shared browser tab; boxes and labels on or off |
| History | Saved analysis sessions for your account |
| Incidents | Automatic review candidates and manual flags that you can review, dismiss or reopen |
| Analytics and reports | Vehicle totals and class mix, with PDF and CSV export |
| Models | Auto, Fast (YOLO11n) or Balanced (YOLO11s) |
| Accounts | Email or Google sign-in, roles, and light or dark theme |

Detection runs on your own device with WebGPU, or WASM where WebGPU is unavailable. Footage is not uploaded unless you choose to save a video to cloud storage.

## Limits

VisionGuard is a portfolio project and a release candidate, not a traffic enforcement system.

- Small, distant, dark or glare-lit vehicles are often missed, so night results are much weaker than daytime ones.
- Speeds come from a single uncalibrated camera. They are rough estimates and can be far from the true speed.
- A road sign or other object can occasionally be boxed as a vehicle.
- Live cameras belong to Delaware DOT. Their streams pause or restart now and then, and can be offline, re-aimed or dark (Delaware daytime is about 5:45 pm to 3 am in India).
- Review flags are not confirmed offences.

## How it works

```mermaid
flowchart LR
    A[Camera / recording / shared tab] --> B[Video player]
    B --> C[YOLO11 ONNX worker]
    C --> D[One tracker per feed]
    D --> E[Boxes drawn on a slightly delayed picture]
    D --> F[Session history, incidents and reports]
    F --> G[IndexedDB]
    F -. optional sync .-> H[Supabase]
```

The picture is held back briefly so that each frame can be drawn with the boxes that belong to it.

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite |
| Inference | YOLO11, ONNX Runtime Web, Web Workers |
| Accounts and data | Supabase Auth and PostgreSQL with row-level security, IndexedDB |
| Optional video storage | Backblaze B2 through Supabase Edge Functions |
| Hosting | Cloudflare Workers |
| Checks | Vitest, Oxlint, Chrome smoke tests and GitHub Actions |

## Getting started

You need Git, Node.js 22 and a recent Chrome or Edge.

```bash
git clone https://github.com/Syed-Nazeer-07/VisionGuard.git
cd VisionGuard
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

**Model.** Weights are not committed. Put a compatible YOLO11s ONNX export at `apps/web/public/models/yolo11s.onnx`, or set `VITE_YOLO_MODEL_URL` in `apps/web/.env.local`. See [model setup](docs/MODEL_SETUP.md).

**Accounts and cloud.** Copy `apps/web/.env.example` to `apps/web/.env.local` and add your public Supabase values:

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
VITE_VIDEO_STORAGE_PROVIDER=b2
```

Without them the app uses a local demo adapter with sample records. Never put service-role keys, OAuth secrets or B2 keys in browser variables or commits.

## Development

```bash
npm run lint
npm run build
npm run test -w web
npm run test:architecture
npm run test:tracking-eval
npm run test:deploy
```

```text
apps/web/   Browser app, detector worker and tests
worker/     Cloudflare Worker
supabase/   Migrations, edge functions and email templates
scripts/    Build checks and model tools
docs/       Setup, architecture and operations
```

## More

- [Documentation](docs/README.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)
- [Media credits](docs/MEDIA_CREDITS.md)

A repository-wide software license has not been selected. Third-party code, model weights and media remain under their own licenses.

---

Built and maintained by [Syed Nazeer](https://github.com/Syed-Nazeer-07).
