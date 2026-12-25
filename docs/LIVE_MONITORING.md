# Live monitoring

Open **Live monitoring** in the signed-in workspace (/app/monitor). Four muted HLS players start automatically, with independent vehicle tracking. Stop all or individual feeds at any time. Monitoring connections and the worker remain mounted when you switch pages. The grid pauses inference on the separate Live analysis route and reduces background sampling on other pages. The browser/OS may throttle or suspend decoding and JavaScript in the background; the page keeps its session and reconnects if needed when visible. Stop all feeds or the sidebar’s background stop control to release the resources. The single-source Live analysis route remains available and shares the same tracker.

## Display and recovery

- Each camera has one continuous live video with a transparent detection overlay, rather than separate live and sampled-frame modes. The card heading doubles as its camera picker. Labels are optional. Raw candidates stay out of the overlay until the tracker accepts them.
- One inference is in flight at a time. Each feed has its own tracker (`pipeline/tracker/feedTracker.ts`), which alone decides identity, box, type and speed. A box appears after two sightings (or one very confident one), is interpolated between sightings and is drawn at most 0.4 seconds past the last one, because a longer guess slides off the vehicle. The track is kept, so the vehicle has the same identity when it is seen again.
- Each picture is shown up to 1.8 seconds late (`monitoring/delayedView.ts`), usually enough for the next sighting to be known. The footer counts the vehicles drawn, by type.
- Brief HLS fragment-boundary pauses no longer clear the analysis or hide the entire picture. If frames stop advancing, the player attempts live-edge recovery and one reconnect. On terminal failure, the slot attempts up to two different vetted sources automatically, if available. A selector allows manual switching without duplicating a selected camera. Selecting a replacement after Stop all starts only that camera. Start all feeds restores the remaining cameras without interrupting an already running feed. Other channels remain independent. Source outages and AI failures are visible; there are no simulated detections or loops labeled live.

## Sources and permission

The [Iowa DOT 511 data feeds](https://iowadot.gov/travel-tools/iowa-511/511-data-feeds) explicitly publish camera video and images, including credential-free GIS feature services. Its [May 2026 video-system advisory](https://iowadot.gov/news/2026-05-28/media-advisory-iowa-dot-updates-traffic-camera-video-system-data-feed-usersdevelopers) expressly directs integrators to obtain current video URLs from its official dataset. The [traffic camera dataset](https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5) is labeled CC BY 4.0 and links to the [GIS terms](https://iowadot.gov/policies-statements/terms-use). The app credits Iowa DOT, links the catalog and terms, and uses agency-owned IADOT records. The software only requests the agency-published video URL for in-browser traffic viewing and analysis; it does not copy, redistribute, relay, or store footage. The dataset license is not a guarantee of ownership of every linked image, availability, or unrestricted video rights.

## Current camera selection

| Default | Provider | Observed frame |
| --- | --- | --- |
| E 1st St at Franklin St, Waterloo | Iowa DOT | 1920×1080 |
| W Mullan Ave at Commercial St, Waterloo | Iowa DOT | 1920×1080 |
| E Mullan Ave at Almond St, Waterloo | Iowa DOT | 1920×1080 |
| W Mullan Ave at Franklin St, Waterloo | Iowa DOT | 1920×1080 |

The reserves are E 1st St at Lafayette St in Waterloo and Gordon Dr at Court St in Sioux City. They were chosen for light traffic and vehicles large enough to follow, from views at dusk. Traffic, weather, lighting and camera aim can change, and a provider outage can affect all six.

The camera server can be slow to send a piece of video, so the player stays four pieces (about 12 seconds) behind live.

The street grid discards train detections before tracking. A train score alone cannot establish a truck. Single-source analysis retains mixed vehicle classes, including trains. Optional grid labels show vehicle class and an estimated speed when available. Camera and track IDs remain internal.

For a small manual health check, use `python3 scripts/probe-monitor-streams.py` (curl and FFmpeg). Do not automate bulk polling. The conditions require attribution, respect for third-party rights, and availability protection; use for traffic information and research rather than identifying individuals or enforcement. Contact agencies before scaling or broader redistribution.

## Resource boundaries

One existing YOLO11s model and worker, independent tracker state, bounded 640-pixel samples (up to 1280 pixels for a detail pass), one in-flight request, no stream or frame queue, no uploaded video. Held pictures are bounded to 48 per camera and released on channel changes. A frame is limited to 160 detector candidates. Clients pay bandwidth and compute costs. Public streams may buffer, become unavailable, change orientation or resolution, or be affected by glare and darkness. Accuracy is not guaranteed; low-resolution and small or occluded vehicles are harder to detect. This is not a traffic enforcement or safety-critical service.

## Playback, vehicle detail and speed

- Players connect at once without waiting for the model.
- Fullscreen expands the original player and keeps its HLS connection.
- When the device has time, an extra detail pass looks again for small vehicles.
- Speed needs no setup. The road scale is fitted from the sizes of the cars in view and shown as `≈ km/h` after about a second of movement. It is an estimate from one uncalibrated camera and is not suitable for enforcement.
- Models: the standard model is used by default. A small model is offered, and chosen automatically on devices without graphics acceleration, only when `yolo11n.onnx` is hosted beside `yolo11s.onnx`.
