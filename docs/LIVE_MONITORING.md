# Live monitoring

Open **Live monitoring** in the signed-in workspace (/app/monitor), then select **Start monitoring**. Four muted HLS players connect directly to Caltrans; the existing single-source Live analysis route remains unchanged.

- **Live video** plays continuously. Boxes are visible only if the detector result is within 220 ms of the last decoded frame.
- **AI frames** shows the exact real sampled frame with vehicle-class, confidence and camera-prefixed track IDs. The underlying video keeps playing. This is not full-frame-rate inference or a recording.
- Each slot has its own health, reconnection, generation, timestamps, tracking state and statistics. Model initialization or inference failure does not stop the video players.
- Stop individual feeds or all feeds. At most two automatic reconnects per camera start (5 s and 10 s waits); manual reconnect resets the budget. The page stops streaming when hidden or unmounted (including sign-out).
- Counts are from the latest valid frame for each camera; they are not cumulative vehicle counts or measured speeds. No plate OCR, identity recognition, cross-camera matching, storage, incident generation or enforcement is performed by this view.

## Source and authorization

Caltrans' [CWWP2 camera documentation](https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html) publishes free, HTTPS, application-integratable CCTV data with a condition against degrading availability. Its [CWWP2 overview](https://dot.ca.gov/programs/traffic-operations/traveler-information/cwwp) encourages third-party distribution of traveler information. The [February 2026 Traffic Operations Manual, Chapter 110, section 3](https://dot.ca.gov/-/media/dot-media/programs/traffic-operations/documents/trafficops/202602-tom-ch-110-transportation-mgmt-centers-a11y.pdf) expressly discusses publicly available CWWP2 data for third-party apps and research without an MOU. [General conditions](https://dot.ca.gov/conditions-of-use) note exceptions for third-party copyrighted material. This integration uses only Caltrans-published HLS fields for traffic observation, credits Caltrans, and does not claim an unrestricted license, provider endorsement or guaranteed service. Do not bulk-poll, record, redistribute video through a relay, identify people, or use the system for unrelated surveillance. Contact Caltrans before scaling or changing the use case.

The provider's district catalogs explicitly listed these cameras as in service, with a streamingVideoURL (not a still-image URL). The following bounded checks on December 22, 2026 obtained a master manifest, media playlist, one H.264 segment, and a later advancing sequence. All listed master, media and segment responses had Access-Control-Allow-Origin: *.

| Camera | Official catalog | Decoded dimensions during probe | Media sequence advanced |
| --- | --- | --- | --- |
| I-5 at Pocket Road, Sacramento | [District 3](https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.json) | 640×480 | 38946 → 38948 |
| I-110 at Avenue 26, Cypress Park | [District 7](https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json) | 1280×720 | 16638 → 16639 |
| I-5 north of Lathrop Road, Lathrop | [District 10](https://cwwp2.dot.ca.gov/data/d10/cctv/cctvStatusD10.json) | 720×480 | 847 → 848 |
| I-10 at LA County Line, Montclair | [District 8](https://cwwp2.dot.ca.gov/data/d8/cctv/cctvStatusD08.json) | 352×288 | 70078 → 70079 |

The candidate I-580 west of SR-24 in District 4 returned HTTP 404 and was excluded. These are measurements, not a guarantee of future availability or native frame-pixel access on every browser. Re-run the small optional probe with `python3 scripts/probe-monitor-streams.py` (curl and FFmpeg required); avoid periodic bulk probes.

## Inference and resource boundaries

The same YOLO11s worker/model used by Live analysis is loaded once for this page on start. Round-robin scheduling admits at most one in-flight frame, drops unsampled frames, and skips unavailable feeds. Images are bounded to 640 pixels on the longest edge. Runtime outputs are disposed by the existing worker; output tracks, ByteTrack state, motion and two-wheeler associations are isolated by a 0–3 stream slot. Camera resets invalidate only that channel. Model startup has a timeout; a wedged inference engine can be retried independently. Video resolution/camera direction can change, and low sampling rates can fragment IDs. The grid uses no paid service, relay, new dependency, or server compute. Client bandwidth, electricity and the existing model host still matter. The existing model's license requirements remain applicable; see [model setup](MODEL_SETUP.md).

## Verification · December 22, 2026

- Four master/media/segment chains fetched, decoded with FFmpeg and confirmed advancing. Approximately 0.92 Mbps combined advertised bitrate at probe time (varies, not a sustained throughput measurement).
- Local Chromium (WASM/CPU, no GPU) initialized the real 36.2 MiB deployed ONNX model. Direct headless network requests timed out in the execution environment. A test-only transport adapter retrieved the exact official HLS URLs via curl and supplied their bytes to Chromium; no adapter is shipped. With bounded recovery, all four actual streams played simultaneously, all four returned real inference samples and all four sample canvases were nonblank. An initial District 10 segment 404 recovered; the other slots stayed active. At the final observation combined sample throughput was 1.3 FPS; per-feed rate was about 0.2–0.5 FPS and the latest per-feed inference times were 498–1407 ms. Stop cleared every video element's source and paused it. 390px layout had no horizontal overflow. Four-feed live video + AI throughput on the public deployment or Surface Laptop 7 is not yet measured.
- Low-light video was a major accuracy limitation: headlights/glare and poor resolution produced zero detections on several samples despite visible traffic; one camera produced real tracks with a rendered box. No accuracy score can be claimed without annotated footage.
- Separate controlled model check using the bundled daylight motorway clip: 12 real model runs across four independently timed logical channels, median inference 530 ms. Detections by slot over three observations: 5/5/7, 7/7/7, 8/7/7, 8/8/8. Respectively 3, 6, 6, 6 track IDs persisted across all three samples. This demonstrates isolation and tracking against a real video fixture, not four distinct live daytime streams.
- Unit/regression tests cover round-robin selection, skipped offline sources, stale result expiry, independent trackers/two-wheelers, reset isolation, original single-source reset behavior, navigation, explicit start, one camera failure, reconnect, and stop/worker release.

Known limitations: public feeds can be unavailable, redirected, bandwidth-limited, or reoriented. No 24/7 uptime guarantee; direct streaming and browser CORS must be rechecked on the deployed origin. Low-light/tiny targets, occlusion, modest sample FPS and the existing YOLO model limit detection/tracking accuracy. This is a research/traffic-information workspace, not a traffic enforcement or safety-critical service.

Local regression run: 439 frontend tests passed across 65 files. Production-style Cloudflare package validation succeeded with external model configuration, and deployment, tracking-evaluation and architecture checks passed. Lint completed with warnings (including existing project-wide React hook/unused-variable warnings).
