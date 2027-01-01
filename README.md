<div align="center">

<img src="apps/web/public/brand-mark.svg" alt="" width="64">

# VisionGuard

**Finds, follows and counts vehicles in traffic video. Runs in your browser.**

[**Open the app**](https://visionguard.syednazeerofficial2007.workers.dev/) &nbsp;·&nbsp; [**Try the demo, no account**](https://visionguard.syednazeerofficial2007.workers.dev/demo) &nbsp;·&nbsp; [Run it locally](#getting-started) &nbsp;·&nbsp; [Documentation](docs/README.md)

[![CI status](https://img.shields.io/github/actions/workflow/status/Syed-Nazeer-07/VisionGuard/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/Syed-Nazeer-07/VisionGuard/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-2b2d31?style=flat-square)](LICENSE)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-monitoring-dark.jpg">
  <img src="docs/images/live-monitoring-light.jpg" alt="Live monitoring: four Iowa traffic cameras, with a labelled box on each vehicle and a count under each picture" width="100%">
</picture>

VisionGuard puts a box on every car, truck, bus and motorcycle it finds in live cameras and recorded video, and keeps the same number on each one while it is in the picture. The YOLO11 model runs on your own device through ONNX Runtime Web. There is no analysis server, and your video stays with you unless you choose to save it.

## What it does

| Page | What you get |
| --- | --- |
| **Live monitoring** | Four public traffic cameras side by side, each with its own tracker and count. Any camera opens full screen. |
| **Live analysis** | A video file, your camera or a shared browser tab, with every vehicle listed beside the picture. |
| **History** | Sessions are saved with their counts, so you can open them again. |
| **Incidents** | Events flagged by the app or by you, to review, dismiss or reopen. |
| **Analytics and reports** | Totals and vehicle types, with PDF and CSV export. |
| **Accounts and roles** | Sign-in and role-based access, in a light or dark theme. |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/live-analysis-dark.jpg">
  <img src="docs/images/live-analysis-light.jpg" alt="Live analysis: cars and trucks boxed on a motorway, with counts by type and a list of vehicles" width="100%">
</picture>

<sub>Live analysis with the sample clip. Footage by <a href="https://commons.wikimedia.org/wiki/File:Motorway_A40_-_on_bridge_above_the_traffic.webm">Kathinka Engels</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Camera pictures at the top from <a href="https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5">Iowa DOT</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>). Boxes and labels added by VisionGuard.</sub>

## How it works

```mermaid
flowchart LR
    A[Camera, file or tab] --> B[YOLO11 in a Web Worker]
    B --> C[One tracker per video]
    C --> D[Boxes, types and counts]
    C --> E[(History in your browser)]
    E -. optional .-> F[(Your account)]
```

1. **Detect.** Frames go to a Web Worker that runs YOLO11 on WebGPU, or on WebAssembly where there is no WebGPU. On the camera grid, some passes zoom in on part of a picture to find small vehicles.
2. **Track.** [One tracker per video](apps/web/src/pipeline/tracker/feedTracker.ts) joins the detections into vehicles, and decides each type from all its sightings, not from one frame.
3. **Draw.** The camera grid [runs a second or two behind](apps/web/src/monitoring/delayedView.ts), so a box is placed between two real sightings and moves smoothly.
4. **Save.** Sessions stay in your browser and can be synced to your account.

Choose **Fast** (YOLO11n), **Balanced** (YOLO11s) or **Auto**. On a Snapdragon X Elite laptop, the four-camera grid draws at about 60 frames a second with either model. Balanced checks each camera about four times a second.

## Limits

- Small, distant or partly hidden vehicles can be missed. Fog, glare and shadows can produce boxes where there is no vehicle.
- Cars, trucks and buses can be mistaken for one another, most often on low-resolution cameras.
- Speed is shown only for the sample clip and the live cameras. It is an estimate from lane markings and the size of cars, not a measurement, and is rougher on the live cameras. All other video shows moving or stopped.
- Public cameras can pause, go offline or be re-aimed.
- A flagged incident is something to review, not a confirmed offence.

## Privacy

- Detection runs on your device.
- A copy of the last video file you chose stays in your browser, so it survives a refresh. Switch this off in **Settings → Storage**.
- Video is uploaded only if you choose to save it to cloud storage, which is private.
- Database rules limit records to their owner, with wider access for staff roles.

Report vulnerabilities as described in the [security policy](SECURITY.md).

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

<details>
<summary><strong>Technology and folders</strong></summary>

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

</details>

## Deployment

The hosted application runs on Cloudflare Workers, built with `npm run build:pages` and deployed with `npx wrangler deploy`. To run your own copy, apply the SQL in [`supabase/migrations`](supabase/migrations) to your project in order, deploy the functions in [`supabase/functions`](supabase/functions), and follow the [Cloudflare deployment guide](docs/CLOUDFLARE_PAGES.md).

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

Built with [Ultralytics YOLO11](https://github.com/ultralytics/ultralytics) (AGPL-3.0) and [ONNX Runtime](https://onnxruntime.ai/). Footage credits are listed in [media credits](docs/MEDIA_CREDITS.md).

VisionGuard is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a changed version for others to use over a network, the license requires you to offer them its source. Third-party code, model weights and media remain under their own licenses.

Built and maintained by [Syed Nazeer](https://github.com/Syed-Nazeer-07).
