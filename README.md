<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/banner-dark.svg">
  <img src="docs/images/readme/banner-light.svg" alt="VisionGuard: every vehicle, tracked. Traffic video analysis that runs in your browser." width="100%">
</picture>

<p>
  <a href="https://visionguard.syednazeerofficial2007.workers.dev/"><img alt="Open the live app" src="https://img.shields.io/badge/Open%20the%20live%20app-e0672b?style=for-the-badge&logo=googlechrome&logoColor=white"></a>
  <a href="#quick-start"><img alt="Run it locally" src="https://img.shields.io/badge/Run%20it%20locally-24262b?style=for-the-badge&logo=gnubash&logoColor=white"></a>
  <a href="#how-it-works"><img alt="How it works" src="https://img.shields.io/badge/How%20it%20works-24262b?style=for-the-badge&logo=readthedocs&logoColor=white"></a>
</p>

<p>
  <a href="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/Syed-Nazeer-07/VisionGuard/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white"></a>
  <img alt="React 19" src="https://img.shields.io/badge/React-19-20232a?style=flat-square&logo=react&logoColor=61dafb">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="YOLO11 on device" src="https://img.shields.io/badge/YOLO11-on%20device-111f68?style=flat-square&logo=yolo&logoColor=white">
  <img alt="ONNX Runtime WebGPU" src="https://img.shields.io/badge/ONNX%20Runtime-WebGPU-005ced?style=flat-square&logo=onnx&logoColor=white">
  <img alt="Supabase Auth and data" src="https://img.shields.io/badge/Supabase-Auth%20and%20data-1f7a55?style=flat-square&logo=supabase&logoColor=white">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-f38020?style=flat-square&logo=cloudflare&logoColor=white">
</p>

</div>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-analysis-dark.jpg">
  <img src="docs/images/live-analysis-light.jpg" alt="VisionGuard Live analysis: cars and trucks boxed on a motorway, with counts by type and a vehicle list" width="100%">
</picture>

<p align="center"><sub>The real app on a sample clip. A40 footage by <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Resized, muted and annotated with detections.</sub></p>

## What it does

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/images/readme/analysis.svg" width="44" alt=""><br>
<b>Live analysis</b><br>
Open a video, camera or shared tab and see boxes, types, estimated speeds and counts.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/monitor.svg" width="44" alt=""><br>
<b>Live monitoring</b><br>
Four Iowa DOT traffic cameras side by side, each with its own tracker and picker.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/history.svg" width="44" alt=""><br>
<b>History</b><br>
Your saved analysis sessions, ready to open again.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/images/readme/incident.svg" width="44" alt=""><br>
<b>Incidents</b><br>
Review candidates and manual flags that you can dismiss or reopen.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/reports.svg" width="44" alt=""><br>
<b>Analytics and reports</b><br>
Vehicle totals and class mix, exported as PDF or CSV.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/private.svg" width="44" alt=""><br>
<b>On-device detection</b><br>
The model runs on your machine. Video is uploaded only if you save it to the cloud.
</td>
</tr>
</table>

## Try it in a minute

1. [Open VisionGuard](https://visionguard.syednazeerofficial2007.workers.dev/) in a recent Chrome or Edge and sign in.
2. Go to **Live analysis** and choose **Try sample footage**.
3. Follow a vehicle through the frame, and switch **Boxes** and **Labels** on or off to compare.

> [!TIP]
> The first run downloads the detection model, so give it a moment.

<details>
<summary><b>See the landing page</b></summary>
<br>
<img src="docs/images/landing.jpg" alt="VisionGuard landing page: a foggy night highway with tracked vehicles" width="100%">
</details>

## How it works

```mermaid
flowchart LR
    subgraph device [Your browser]
        A([Camera, recording<br>or shared tab]) --> B[Video player]
        B --> C[YOLO11<br>in a Web Worker]
        C --> D[One tracker<br>per feed]
        D --> E([Boxes on screen])
        D --> F[History, incidents<br>and reports]
        F --> G[(IndexedDB)]
    end
    F -. optional sync .-> H[(Supabase)]
    classDef accent stroke:#dd6b2f,stroke-width:2px
    class C,D accent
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

## Quick start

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
