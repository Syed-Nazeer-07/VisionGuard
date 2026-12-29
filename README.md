<div align="center">
  <img src="apps/web/public/brand-mark.svg" width="72" alt="VisionGuard logo" />

  <h1>VisionGuard</h1>
  <p><strong>Real-time traffic video analysis that runs in your browser.</strong></p>
  <p>Detect, track and count cars, trucks, buses and motorcycles on live cameras or your own recordings.<br />No inference server: the model runs on your own machine.</p>

  <p>
    <a href="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
    <img alt="React 19" src="https://img.shields.io/badge/React-19-20232a?logo=react&logoColor=61dafb" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white" />
    <img alt="ONNX Runtime Web" src="https://img.shields.io/badge/ONNX%20Runtime-Web-005ced?logo=onnx&logoColor=white" />
    <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-f38020?logo=cloudflare&logoColor=white" />
  </p>

  <p>
    <a href="https://visionguard.syednazeerofficial2007.workers.dev/"><strong>Open the live app</strong></a>
    &nbsp;·&nbsp; <a href="#getting-started">Run it locally</a>
    &nbsp;·&nbsp; <a href="#how-it-works">How it works</a>
    &nbsp;·&nbsp; <a href="docs/README.md">Documentation</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-analysis-dark.jpg">
  <img src="docs/images/live-analysis-light.jpg" alt="VisionGuard Live analysis: cars and trucks boxed on a motorway, with counts by type and a vehicle list">
</picture>

<p align="center"><sub>A40 footage by <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Resized, muted and annotated with detections.</sub></p>

## Try it in a minute

1. [Open VisionGuard](https://visionguard.syednazeerofficial2007.workers.dev/) in a recent Chrome or Edge and sign in.
2. Go to **Live analysis** and choose **Try sample footage**.
3. Follow a vehicle through the frame, and switch **Boxes** and **Labels** on or off to compare.

The first run downloads the detection model, so give it a moment.

## Features

| Area | What you get |
| --- | --- |
| **Live analysis** | A video file, device camera or shared browser tab, with boxes, type labels, estimated speeds and counts |
| **Live monitoring** | Four [Iowa DOT traffic cameras](https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5), each with its own tracker, counts and camera picker |
| **History** | Saved analysis sessions for your account |
| **Incidents** | Automatic review candidates and manual flags to review, dismiss or reopen |
| **Analytics and reports** | Vehicle totals and class mix, with PDF and CSV export |
| **Models** | Auto, Fast (YOLO11n) or Balanced (YOLO11s) |
| **Accounts** | Email or Google sign-in, roles, and light or dark theme |

### Privacy

Detection happens on your device. A copy of the last video file you chose is kept in your browser so it survives a refresh, and you can switch that off under **Storage & privacy**. Video is uploaded only if you choose to save it to cloud storage.

## How it works

```mermaid
flowchart LR
    A[Camera, recording or shared tab] --> B[Video player]
    B --> C[YOLO11 in a Web Worker]
    C --> D[One tracker per feed]
    D --> E[Boxes on a slightly delayed picture]
    D --> F[History, incidents and reports]
    F --> G[IndexedDB]
    F -. optional sync .-> H[Supabase]
```

**Why the live picture is delayed.** A car keeps moving while the detector is working, so drawing the result on the newest frame would leave the box behind the car. The camera grid [holds back up to 60 frames](apps/web/src/monitoring/delayedView.ts) per feed, usually 1 to 2.2 seconds, and the [tracker](apps/web/src/pipeline/tracker/feedTracker.ts) places each box between two real sightings.

**How a vehicle gets its label.** Each vehicle keeps one identity, and its type is decided by all its sightings together. Close, fully visible views count for more than distant or cut-off ones.

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite |
| Inference | YOLO11, ONNX Runtime Web (WebGPU, with WASM fallback), Web Workers |
| Video | HLS with hls.js |
| Accounts and data | Supabase Auth and PostgreSQL with row-level security, IndexedDB |
| Optional video storage | Backblaze B2 through Supabase Edge Functions |
| Hosting | Cloudflare Workers |
| Quality | Vitest, Oxlint, browser smoke tests, GitHub Actions |

## Limits

VisionGuard is a portfolio project, not a traffic enforcement system.

- Small, distant, dark or glare-lit vehicles are often missed, so night results are much weaker than daytime ones.
- Cars, trucks and buses can be mistaken for one another, especially on low-resolution camera views.
- Speeds come from a single uncalibrated camera. They are rough estimates and can be far from the true speed.
- Live streams can pause, go offline or change direction. The bundled sample works regardless.
- Review flags are not confirmed offences.

## Getting started

You need Git, Node.js 22 and a recent Chrome or Edge.

```bash
git clone https://github.com/Syed-Nazeer-07/VisionGuard.git
cd VisionGuard
npm ci
```

> [!IMPORTANT]
> Model weights are not committed. Put a compatible YOLO11s ONNX export at `apps/web/public/models/yolo11s.onnx`, or set `VITE_YOLO_MODEL_URL` in `apps/web/.env.local`. See [model setup](docs/MODEL_SETUP.md).

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000). Without cloud settings the app uses a local demo adapter with sample records.

<details>
<summary><strong>Optional: connect your own Supabase project</strong></summary>

Add these public values to `apps/web/.env.local`, then restart the dev server. [The environment template](apps/web/.env.example) lists the rest.

```env
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_PUBLISHABLE_KEY
VITE_VIDEO_STORAGE_PROVIDER=b2
```

Never put service-role keys, OAuth secrets or B2 keys in browser variables or commits.

</details>

## Development

```bash
npm run lint
npm run build
npm run test -w web
npm run test:architecture
npm run test:tracking-eval
npm run test:deploy
```

| Path | Contents |
| --- | --- |
| `apps/web/` | Browser app, detector worker and tests |
| `worker/` | Cloudflare Worker |
| `supabase/` | Migrations, edge functions and email templates |
| `scripts/` | Build checks and model tools |
| `docs/` | Setup, architecture and operations |

## Contributing

Found a tracking problem? [Open an issue](https://github.com/Syed-Nazeer-07/VisionGuard/issues/new) with the source, timestamp, browser and what you expected to see. Keep private footage and account details out of public reports.

[Contributing guide](CONTRIBUTING.md) &nbsp;·&nbsp; [Security policy](SECURITY.md) &nbsp;·&nbsp; [Media credits](docs/MEDIA_CREDITS.md)

## License

A repository-wide software license has not been selected. Third-party code, model weights and media remain under their own licenses.

---

<div align="center">
  Built and maintained by <a href="https://github.com/Syed-Nazeer-07">Syed Nazeer</a>.
</div>
