# Live monitoring

Open **Live monitoring** in the signed-in workspace (/app/monitor). Four muted HLS players connect shortly after the app opens, on any page, so the feeds are already playing when you get here. Each has independent vehicle tracking. Stop all or individual feeds at any time. Monitoring connections and the worker remain mounted when you switch pages. Detection runs only while the page is on screen. The browser/OS may throttle or suspend decoding and JavaScript in the background; the page keeps its session and reconnects if needed when visible. After three minutes on other pages the feeds stop loading, and resume on return. Stop all feeds releases the resources. The single-source Live analysis route remains available and shares the same tracker.

## Display and recovery

- Each camera has one continuous live video with a transparent detection overlay, rather than separate live and sampled-frame modes. The card heading doubles as its camera picker. Labels are optional. Raw candidates stay out of the overlay until the tracker accepts them.
- One inference is in flight at a time. Two cameras share one 640-pixel detector picture (`monitoring/pairFrame.ts`), so all four are checked equally often; a full-screen camera gets passes to itself. On a graphics processor, every fourth pass is instead a close-up of part of two cameras at about twice the size (`monitoring/closeUp.ts`). It goes first to where the tracker is unsure of a vehicle, and otherwise visits each part in turn. Each feed has its own tracker (`pipeline/tracker/feedTracker.ts`), which alone decides identity, box, type and motion. A box appears after two sightings (or one very confident one). Something that stands still and mostly scores faintly, such as a road sign, needs clear sightings in close-ups too. The box is interpolated between sightings and eased on screen. A moving vehicle that is missed is carried on along its path for up to 0.9 seconds, a standing one for 3. Each label has one spot above its box and is left out, not moved, when it would cover another. A large vehicle is called a truck unless it has clearly looked like a bus. The track is kept, so the vehicle has the same identity when it is seen again.
- Each picture is shown 0.45 to 2.2 seconds late (`monitoring/delayedView.ts`), depending on the device and usually enough for two more checks, so a vehicle missed once keeps its box. The footer counts the vehicles drawn, by type.
- Brief HLS fragment-boundary pauses no longer clear the analysis or hide the entire picture. If frames stop advancing, the player attempts live-edge recovery and one reconnect. On terminal failure, the slot attempts up to two different vetted sources automatically, if available. A selector allows manual switching without duplicating a selected camera. Selecting a replacement after Stop all starts only that camera. Start all feeds restores the remaining cameras without interrupting an already running feed. Other channels remain independent. Source outages and AI failures are visible; there are no simulated detections or loops labeled live.

## Sources and permission

The cameras are public streams from the Iowa DOT [traffic camera dataset](https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5), labelled CC BY 4.0 under the [GIS terms](https://iowadot.gov/policies-statements/terms-use). The app plays them directly in the browser, credits Iowa DOT, and does not relay, record or store footage.

## Current camera selection

| Default | Size |
| --- | --- |
| Locust St at Locust Connector, Dubuque | 480×270 |
| Nebraska Ave at 35th St, Council Bluffs | 480×270 |
| S Lewis Blvd at Singing Hills Blvd, Sioux City | 480×270 |
| Gordon Dr at Virginia St, Sioux City | 480×270 |

The reserves are two more Sioux City views and two full HD Waterloo views. The server is slow to reach from far away: four HD streams at once stalled for most of a test from India, while the 480×270 ones kept playing. The player stays about 12 seconds behind live to absorb a slow piece. Small and distant vehicles are harder to detect at this size.

The street grid discards train detections before tracking. A train score alone cannot establish a truck. Single-source analysis retains mixed vehicle classes, including trains. Optional labels show vehicle class and number.

Use the feeds for traffic information and research, not to identify individuals or for enforcement.

## Resource boundaries

One existing YOLO11s model and worker, independent tracker state, bounded 640-pixel samples, one in-flight request, no stream or frame queue, no uploaded video. Held pictures are bounded to 75 per camera and released on channel changes. A frame is limited to 160 detector candidates. Clients pay bandwidth and compute costs. Public streams may buffer, become unavailable, change orientation or resolution, or be affected by glare and darkness. Accuracy is not guaranteed; low-resolution and small or occluded vehicles are harder to detect. This is not a traffic enforcement or safety-critical service.

## Playback, vehicle detail and motion

- Players connect at once without waiting for the model.
- Fullscreen expands the original player and keeps its HLS connection.
- When the device has time, close-ups look again for small and partly hidden vehicles.
- Speeds are rough estimates, rounded to 5 km/h, and can be off by a quarter or more. Each camera's road (`apps/web/src/monitoring/sources.ts`) was fitted once to lane dashes, where it has them, and to the size of recorded cars. Nothing has checked them against a real speed.
- A camera shows speeds after about 15 clear sightings of cars, and only while cars have the size its road predicts. If it is re-aimed or zoomed, speeds disappear and vehicles show without one; its road then has to be fitted again. A small change can go unnoticed.
- A distant vehicle shows no speed.
- Models: the standard model is used by default. A small model is offered, and chosen automatically on devices without graphics acceleration, only when `yolo11n.onnx` is hosted beside `yolo11s.onnx`.
