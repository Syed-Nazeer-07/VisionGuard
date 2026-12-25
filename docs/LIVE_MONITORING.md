# Live monitoring

Open **Live monitoring** in the signed-in workspace (/app/monitor). Four muted HLS players start automatically, with independent vehicle tracking. Stop all or individual feeds at any time. Monitoring connections and the worker remain mounted when you switch pages. The grid pauses inference on the separate Live analysis route and reduces background sampling on other pages. The browser/OS may throttle or suspend decoding and JavaScript in the background; the page keeps its session and reconnects if needed when visible. Stop all feeds or the sidebar’s background stop control to release the resources. The single-source Live analysis route remains available and shares the same tracker.

## Display and recovery

- Each camera has one continuous live video with a transparent detection overlay, rather than separate live and sampled-frame modes. The card heading doubles as its camera picker. Labels are optional. Raw candidates stay out of the overlay until the tracker accepts them.
- One inference is in flight at a time. Each feed has its own tracker (`pipeline/tracker/feedTracker.ts`), which alone decides identity, box, type and speed. A box appears after two sightings (or one very confident one), is interpolated between sightings and is drawn at most 0.4 seconds past the last one, because a longer guess slides off the vehicle. Each label has one spot above its box and is left out, not moved, when it would cover another. The track is kept, so the vehicle has the same identity when it is seen again.
- Each picture is shown one to 2.2 seconds late (`monitoring/delayedView.ts`), usually enough for two more checks, so a vehicle missed once keeps its box. The footer counts the vehicles drawn, by type.
- Brief HLS fragment-boundary pauses no longer clear the analysis or hide the entire picture. If frames stop advancing, the player attempts live-edge recovery and one reconnect. On terminal failure, the slot attempts up to two different vetted sources automatically, if available. A selector allows manual switching without duplicating a selected camera. Selecting a replacement after Stop all starts only that camera. Start all feeds restores the remaining cameras without interrupting an already running feed. Other channels remain independent. Source outages and AI failures are visible; there are no simulated detections or loops labeled live.

## Sources and permission

The cameras are public streams of the Delaware Department of Transportation, listed in its [camera catalog](https://tmc.deldot.gov/json/videocamera.json) and shown on its [traffic map](https://deldot.gov/map/). The app plays them directly in the browser and credits Delaware DOT. It does not relay, record or store footage. No published licence for reusing these streams was found, so ask DelDOT before redistributing them or using them beyond a demonstration.

## Current camera selection

| Default | Provider |
| --- | --- |
| DE 2 at Harmony Road, Newark | Delaware DOT |
| Lancaster Avenue at Jackson Street, Wilmington | Delaware DOT |
| US 301 at Levels Road, Middletown | Delaware DOT |
| US 40 at DE 896, Glasgow | Delaware DOT |

The reserves are Lancaster Avenue at Lincoln Street, Pennsylvania Avenue at Greenhill Avenue, DE 4 at DE 2 and DE 7 at DE 72. They are local roads and city streets, chosen for light traffic. Operators can re-aim these cameras at any time.

The servers list only a few long pieces of video and sometimes restart a stream, so the player stays two pieces behind live and reconnects when needed. Short pauses still happen.

The street grid discards train detections before tracking. A train score alone cannot establish a truck. Single-source analysis retains mixed vehicle classes, including trains. Optional grid labels show vehicle class and an estimated speed when available. Camera and track IDs remain internal.

Use the feeds for traffic information and research, not to identify individuals or for enforcement.

## Resource boundaries

One existing YOLO11s model and worker, independent tracker state, bounded 640-pixel samples (up to 1280 pixels for a detail pass), one in-flight request, no stream or frame queue, no uploaded video. Held pictures are bounded to 60 per camera and released on channel changes. A frame is limited to 160 detector candidates. Clients pay bandwidth and compute costs. Public streams may buffer, become unavailable, change orientation or resolution, or be affected by glare and darkness. Accuracy is not guaranteed; low-resolution and small or occluded vehicles are harder to detect. This is not a traffic enforcement or safety-critical service.

## Playback, vehicle detail and speed

- Players connect at once without waiting for the model.
- Fullscreen expands the original player and keeps its HLS connection.
- When the device has time, an extra detail pass looks again for small vehicles.
- Speed needs no setup. The road scale is fitted from the sizes of the cars in view and shown as `≈ km/h` after about a second of movement. It is an estimate from one uncalibrated camera and is not suitable for enforcement.
- Models: the standard model is used by default. A small model is offered, and chosen automatically on devices without graphics acceleration, only when `yolo11n.onnx` is hosted beside `yolo11s.onnx`.
