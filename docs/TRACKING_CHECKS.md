# Vehicle tracking checks · 24 December 2026

## What was measured

The browser app uses the existing YOLO11s weights. The runtime receives 640 × 640 inputs with letterboxing. The changes preserve capture times through optical replay, apply same-frame corrections, limit prediction at exits, require repeated evidence before changing class and solve nearby matches together. The detector and overlay selection limit is 160. This is a capacity limit, not an accuracy guarantee.

### Synthetic tracking

Run `npm test -w web -- denseTraffic` from the project root. The synthetic tensor contains separate, high-confidence cars, motorcycles, buses and trucks. The second frame shifts vehicles and reverses the detection order. Tests cover selection, crop fusion, worker IDs, reconciliation, elapsed time, exits and ambiguous associations. These tests exercise the code after inference.

| Input objects | Selected after update |
| ---: | ---: |
| 50 | 50 |
| 100 | 100 |
| 150 | 150 |
| 180 | 160 |

### Real detector smoke test

Five hand-annotated 1280 × 720 highway frames from the [road evaluation](qa/overhaul/after-road.json) cover 7.68–8.16 s. Only boxes with center y ≥ 200 are scored. The same vehicles recur. The test used FFmpeg frames, the existing deployed model through ONNX Runtime WASM, the app's decoder, its crop fusion and the repository evaluator. The inspection comparison used one full view plus four overlapping crops, each 58% of the original width and height. Browser resampling can differ.

| Detector passes | Matched | False positives | Missed |
| --- | ---: | ---: | ---: |
| Full image | 18 | 0 | 7 |
| Full image + one adaptive crop | 22 | 1 | 3 |
| Full image + four overlapping crops | 23 | 2 | 2 |

The extra passes improved recall on this small sample at a cost in false positives and inference time. This comparison measured detection only. It does not measure ID switches, validate all classes or establish dense-scene recall. Do not use these five frames as an independent acceptance set after tuning. Full-frame plus four crops is restricted to explicit paused inspection.

### Browser observations on the previous freeway selection

- In 20 consecutive navigations to the four-camera grid, all four video elements fired their first playing event in all 20 runs. Time from navigation until the last player started had a median of 5.40 s, a nearest-rank p95 of 7.98 s and a maximum of 13.26 s. One Chromium context was reused with Vite, fixture sign-in and model delivery, real public HLS and a network proxy. This includes warm connections. Two separate runs under build load took 15.31 s and 17.56 s. Startup is separate from detection readiness.
- On CPU fallback, four cameras shared approximately 0.7 detector samples per second in a short run. Individual samples took over a second. All four videos advanced, yet many results arrived after reliable optical matching was lost. **Last sample** shows the actual captured still with its own boxes and timestamp when results are late. It is separate from live track and speed counts. The public feeds are never paused to wait for inference.
- Single-camera fullscreen, stopping the grid, selecting a new source while stopped and restarting all four were exercised against live streams. The separate analysis smoke test used a local sample video, real inference, a canvas camera stream and fixture authentication and storage. The short CPU fullscreen check uses half-speed playback.
- Landing, registration and login were checked at widths of 320, 390, 768, 1366, 1920 and 2560 pixels in light and dark themes.

### Street cameras and analysis layout · 25 December 2026

- Reviewed daytime frames from 14 Iowa DOT cameras. The four defaults and two reserves passed playlist progression, cross-origin access and decoding checks. These are narrow observations. Camera direction, lighting and traffic can change.
- In one Chromium run after adjusting HD buffering, the four defaults first played 10.88–12.00 seconds after navigation through the test proxy. All four were playing at ten checks three seconds apart. All four had analysis results at nine of those checks. The test used real HLS, fixture sign-in and the local YOLO11s model on CPU. It does not establish typical startup, continuous tracking accuracy or WebGPU throughput.
- Tested fullscreen, changing one camera after stopping all feeds and resuming all four. Checked the analysis menu and page width at 320, 390, 820, 1024 and 1440 CSS pixels. The workspace smoke test compares the player rectangle before and after opening the menu on mobile.

## Remaining acceptance work

Use an independent camera set with frame-by-frame IDs and true exits. Include close passes, occlusion, distant motorcycles, turns, freight vehicles, buses, dark roads and scenes with more than 100 visible vehicles. Follow [browser evaluation](BROWSER_TRACKING_EVALUATION.md). Report recall and false positives by size and class, visible gaps, switches per 100 tracks, box overlap, centre error and time to clear departures. Do not score screen recordings with existing overlays as clean input.

On the target Surface Laptop in Edge, compare one and four feeds using WebGPU and CPU fallback. Record cold and warm starts separately. Measure per-camera frame drops, sample age, stalls, memory and reacquisition over 30 minutes. Compare a compatible smaller model only with approved weights and the same held-out footage. No replacement model, server inference or automatic footage uploads were introduced.

## Repeated textures and continuity · 25 December 2026

Repeated patterns exposed a tie in the optical search. One stationary fixture moved from (105,112) to (101.5,108.5) in one update. Checking unchanged pixels first and evaluating patches in order of distance from expected motion kept the box at (105,112). With a two-pixel shift and matching velocity it moved to (107,112).

Run the extended regression from the project root.

```sh
VITE_TRACKING_SOAK=1 npm test -w web -- continuity
```

The extended test advances 18,000 ticks per camera at 10 Hz of simulated time. It alternates detector updates among four independent channels, each with one car, truck, motorcycle and bus. After each channel's first update, the run had no missing boxes, ID changes or prediction-only frames. Maximum centre error stayed below two pixels in the synthetic 180 × 100 scenes. The normal test suite runs a shorter sequence.

These are generated textures and perfect detector inputs with repeated reversals. The test does not use a network, video decoder, GPU or model. It cannot establish performance under real camera motion, traffic, occlusion or network delays.
