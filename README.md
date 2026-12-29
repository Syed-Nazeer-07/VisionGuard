<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/banner-dark.jpg">
  <img src="docs/images/readme/banner-light.jpg" alt="VisionGuard: real-time traffic video analysis that runs in your browser" width="100%">
</picture>

<p>
  <a href="https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/Syed-Nazeer-07/VisionGuard/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white"></a>
  <img alt="React 19" src="https://img.shields.io/badge/React-19-2b2d31?style=flat-square&logo=react&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-2b2d31?style=flat-square&logo=typescript&logoColor=white">
  <img alt="ONNX Runtime Web" src="https://img.shields.io/badge/ONNX_Runtime-Web-2b2d31?style=flat-square&logo=onnx&logoColor=white">
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-2b2d31?style=flat-square&logo=supabase&logoColor=white">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-2b2d31?style=flat-square&logo=cloudflare&logoColor=white">
</p>

<p>
  <a href="https://visionguard.syednazeerofficial2007.workers.dev/"><strong>Live application</strong></a>
  &nbsp;&nbsp;|&nbsp;&nbsp; <a href="https://visionguard.syednazeerofficial2007.workers.dev/demo"><strong>Try without an account</strong></a>
  &nbsp;&nbsp;|&nbsp;&nbsp; <a href="#getting-started">Getting started</a>
  &nbsp;&nbsp;|&nbsp;&nbsp; <a href="docs/ARCHITECTURE.md">Architecture</a>
  &nbsp;&nbsp;|&nbsp;&nbsp; <a href="docs/README.md">Documentation</a>
  &nbsp;&nbsp;|&nbsp;&nbsp; <a href="https://github.com/Syed-Nazeer-07/VisionGuard/issues/new">Report an issue</a>
</p>

</div>

## Overview

VisionGuard detects, tracks and counts **cars, trucks, buses and motorcycles** in live camera feeds and recorded video. The YOLO11 model runs inside the browser through ONNX Runtime Web, so there is no inference server to deploy and video does not have to leave your machine to be analysed.

Around the detector is a complete web application: accounts and roles, saved sessions, review of flagged events, analytics and report export.

<details>
<summary><strong>Contents</strong></summary>

- [Screenshots](#screenshots)
- [Features](#features)
- [How it works](#how-it-works)
- [Technology](#technology)
- [Getting started](#getting-started)
- [Development](#development)
- [Deployment](#deployment)
- [Security and privacy](#security-and-privacy)
- [Limitations](#limitations)
- [Documentation](#documentation)

</details>

## Screenshots

### Live analysis

Every tracked vehicle gets an identity and a type, and shows as moving or stopped, with running counts beside the video. The sample clip also shows estimated speeds.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-analysis-dark.jpg">
  <img src="docs/images/live-analysis-light.jpg" alt="Live analysis: cars and trucks boxed on a motorway, with counts by type and a vehicle list" width="100%">
</picture>

### Live monitoring

Four public traffic cameras analysed side by side, each with its own tracker.

<img src="docs/images/live-monitoring.jpg" alt="Live monitoring: four Iowa traffic cameras with vehicles boxed and counted per camera" width="100%">

<sub>Sample footage by <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Camera images from <a href="https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5">Iowa DOT</a> (CC BY 4.0). Detections added by VisionGuard.</sub>

<details>
<summary><strong>Landing page</strong></summary>
<br>
<img src="docs/images/landing.jpg" alt="VisionGuard landing page" width="100%">
</details>

## Features

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/images/readme/analysis.svg" width="40" alt=""><br>
<b>Live analysis</b><br>
Video files, device cameras or a shared browser tab, with boxes, type labels, motion and counts.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/monitor.svg" width="40" alt=""><br>
<b>Live monitoring</b><br>
A four-camera grid with per-feed counts, a camera picker and pause controls.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/history.svg" width="40" alt=""><br>
<b>History</b><br>
Analysis sessions saved to your account and ready to open again.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/images/readme/incident.svg" width="40" alt=""><br>
<b>Incidents</b><br>
Automatic review candidates and manual flags that can be reviewed, dismissed or reopened.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/reports.svg" width="40" alt=""><br>
<b>Analytics and reports</b><br>
Vehicle totals and class mix, with PDF and CSV export.
</td>
<td width="33%" valign="top">
<img src="docs/images/readme/private.svg" width="40" alt=""><br>
<b>Accounts and roles</b><br>
Sign-in, role-based access and owner-scoped records, in light or dark theme.
</td>
</tr>
</table>

Three model settings are available: **Auto**, **Fast** (YOLO11n) and **Balanced** (YOLO11s).

## How it works

```mermaid
flowchart TD
    A([Camera, recording or shared tab]) --> B[YOLO11 in a Web Worker]
    B --> C[One tracker per feed]
    C --> D([Boxes, types, motion and counts])
    C --> E[(History in your browser)]
    E -. optional sync .-> F[(Supabase)]
    classDef accent stroke:#dd6b2f,stroke-width:2px
    class B,C accent
```

| Stage | What happens |
| --- | --- |
| **Detect** | Frames go to a Web Worker running YOLO11 on WebGPU, with a WebAssembly fallback. |
| **Track** | Each feed has [its own tracker](apps/web/src/pipeline/tracker/feedTracker.ts), so a vehicle keeps one identity between detections. |
| **Classify** | The type is decided from all sightings of a vehicle. Close, fully visible views count for more. |
| **Display** | The camera grid [holds the picture back](apps/web/src/monitoring/delayedView.ts), usually 1 to 2.2 seconds, so each box can be placed between two real sightings. |
| **Record** | Sessions are kept in the browser and can be synced to your account. |

## Technology

| Layer | Choice |
| --- | --- |
| Interface | React 19, TypeScript, Vite |
| Inference | YOLO11, ONNX Runtime Web, Web Workers |
| Video | HLS through hls.js |
| Accounts and data | Supabase Auth and PostgreSQL, IndexedDB |
| Video storage (optional) | Backblaze B2 through Supabase Edge Functions |
| Hosting | Cloudflare Workers |
| Quality | Vitest, Oxlint, browser smoke tests, GitHub Actions |

```text
VisionGuard/
├── apps/web/     Browser application, detector worker and tests
├── worker/       Cloudflare Worker
├── supabase/     Database migrations, edge functions, email templates
├── scripts/      Build checks, evaluation and model tools
└── docs/         Architecture, setup and operations
```

## Getting started

**Requirements:** Git, Node.js 22, and a recent Chrome or Edge.

**1. Install**

```bash
git clone https://github.com/Syed-Nazeer-07/VisionGuard.git
cd VisionGuard
npm ci
```

**2. Add a model.** Weights are not committed to the repository. Place a compatible YOLO11s ONNX export at `apps/web/public/models/yolo11s.onnx`, or set `VITE_YOLO_MODEL_URL`. See [model setup](docs/MODEL_SETUP.md).

**3. Run**

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000). Without cloud settings, the app runs on a local demo adapter with sample records.

**4. Connect Supabase (optional).** Add public values to `apps/web/.env.local` and restart. [The environment template](apps/web/.env.example) explains each one.

| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Your project URL |
| `VITE_SUPABASE_ANON_KEY` | The public publishable key |
| `VITE_YOLO_MODEL_URL` | Public HTTPS address of the model, if it is not bundled |
| `VITE_VIDEO_STORAGE_PROVIDER` | Set to `b2` for cloud video storage |

> [!WARNING]
> Everything prefixed `VITE_` is visible in the browser. Never put service-role keys, OAuth secrets or B2 keys there.

## Development

| Command | Checks |
| --- | --- |
| `npm run lint` | Static analysis |
| `npm run build` | Type check and production build |
| `npm run test -w web` | Application tests |
| `npm run test:architecture` | Inference stays in the browser |
| `npm run test:tracking-eval` | The tracking evaluation tool |
| `npm run test:deploy` | Deployment scripts and the Worker |

## Deployment

The hosted application runs on Cloudflare Workers, built with `npm run build:pages` and deployed with `npx wrangler deploy`. To run your own copy, apply the SQL in [`supabase/migrations`](supabase/migrations) to your project in order, deploy the functions in [`supabase/functions`](supabase/functions), and follow the [Cloudflare deployment guide](docs/CLOUDFLARE_PAGES.md).

## Security and privacy

- Detection runs on your device.
- A copy of the last video file you chose stays in your browser so it survives a refresh. You can switch this off under **Storage & privacy**.
- Video is uploaded only if you choose to save it to cloud storage.
- Database row-level security limits records to their owner, with wider access for staff roles.
- Storage buckets are private.

Please report vulnerabilities as described in the [security policy](SECURITY.md).

## Limitations

VisionGuard is a portfolio project, not a traffic enforcement system.

- Small, distant, dark or glare-lit vehicles are often missed, so night results are much weaker than daytime ones.
- Fog, glare and shadows can produce boxes where there is no vehicle.
- Cars, trucks and buses can be mistaken for one another, especially on low-resolution cameras.
- A single camera cannot measure distance on its own, so speed is shown only for the sample clip, estimated from its lane markings; live cameras and your own video show moving or stopped. Even the sample figures are unverified estimates.
- Public streams can pause, go offline or change direction. The bundled sample works regardless.
- Review flags are not confirmed offences.

## Documentation

| Guide | Covers |
| --- | --- |
| [Architecture](docs/ARCHITECTURE.md) | Runtime boundaries and data flow |
| [Live analysis](docs/LIVE_ANALYSIS.md) | Video, camera and tab workflows |
| [Live monitoring](docs/LIVE_MONITORING.md) | The public traffic feeds |
| [Model setup](docs/MODEL_SETUP.md) | Compatible weights and validation |
| [Operations and privacy](docs/OPERATIONS.md) | Retention, recovery and cloud sync |
| [Tracking evaluation](docs/BROWSER_TRACKING_EVALUATION.md) | How tracking is measured |

## Contributing

Found a tracking problem? [Open an issue](https://github.com/Syed-Nazeer-07/VisionGuard/issues/new) with the source, timestamp, browser and what you expected to see. Keep private footage and account details out of public reports. See the [contributing guide](CONTRIBUTING.md).

## Acknowledgements and license

Built with [Ultralytics YOLO11](https://github.com/ultralytics/ultralytics) (AGPL-3.0) and [ONNX Runtime](https://onnxruntime.ai/). Footage and icon credits are listed in [media credits](docs/MEDIA_CREDITS.md).

VisionGuard is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a changed version for others to use over a network, the license requires you to offer them its source. Third-party code, model weights and media remain under their own licenses.

---

<div align="center">
  Built and maintained by <a href="https://github.com/Syed-Nazeer-07">Syed Nazeer</a>
</div>
