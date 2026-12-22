# Live monitoring

Open **Live monitoring** in the signed-in workspace (/app/monitor). Four muted HLS players start automatically, with independent vehicle tracking. Stop all or individual feeds at any time. Hidden tabs suspend streaming and resume on return unless the user stopped monitoring. The original single-source Live analysis route is unchanged.

## Display and recovery

- Each camera has one continuous live video with a transparent detection overlay, rather than separate live and sampled-frame modes. The detector returns both real vehicle detections and confirmed tracker IDs. Unconfirmed detections have a class and confidence but no persistent ID.
- At most one model inference is in flight. A bounded, approximately 10 Hz grayscale history lets a returned detection follow the actual consecutive decoded frames using conservative pixel-feature matching. Boxes expire without matching pixels, after two seconds without new AI evidence, on a discontinuity, or when the feed stops. This does not imply full-frame-rate neural inference.
- Video displays its full aspect ratio and actual source resolution. Per-camera counts, vehicle classes, latency and sample rate describe the most recent inference, not cumulative traffic volume or speed.
- Brief HLS fragment-boundary pauses no longer clear the analysis or hide the entire picture. If frames stop advancing, the player attempts live-edge recovery and one reconnect. On terminal failure, the slot attempts up to two different vetted sources automatically, if available. A selector allows manual switching without duplicating a selected camera. Other channels remain independent. Source outages and AI failures are visible; there are no simulated detections or loops labeled live.

## Sources and permission

Caltrans' [CWWP2 camera documentation](https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html) provides free, HTTPS, application-integratable camera data, subject to conditions against degrading availability. Its [CWWP2 overview](https://dot.ca.gov/programs/traffic-operations/traveler-information/cwwp) encourages third-party distribution of traveler information. The [February 2026 Traffic Operations Manual, Chapter 110, section 3](https://dot.ca.gov/-/media/dot-media/programs/traffic-operations/documents/trafficops/202602-tom-ch-110-transportation-mgmt-centers-a11y.pdf) describes third-party application and research use without an MOU. [General conditions](https://dot.ca.gov/conditions-of-use) note exceptions for third-party copyrighted material.

The [Iowa DOT 511 data feeds](https://iowadot.gov/travel-tools/iowa-511/511-data-feeds) explicitly publish camera video and images, including credential-free GIS feature services. Its [May 2026 video-system advisory](https://iowadot.gov/news/2026-05-28/media-advisory-iowa-dot-updates-traffic-camera-video-system-data-feed-usersdevelopers) expressly directs integrators to obtain current video URLs from its official dataset. The [traffic camera dataset](https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5) is labeled CC BY 4.0 and links to the [GIS terms](https://iowadot.gov/policies-statements/terms-use). The app credits Iowa DOT, links the catalog and terms, and uses agency-owned IADOT records. The software only requests the agency-published video URL for in-browser traffic viewing and analysis; it does not copy, redistribute, relay, or store footage. The dataset license is not a guarantee of ownership of every linked image, availability, or unrestricted video rights.

The following public HLS master/media/segment chains were checked on December 22, 2026, including CORS and advancing live media sequence. Iowa fragmented MP4 initialization segments were also fetched and checked. One real YOLO11s preview inference per captured frame helped select useful camera angles (not an accuracy study or guaranteed count):

| Default camera | Catalog | Decoded resolution | Vehicles detected in sample | Media sequence |
| --- | --- | --- | --- | --- |
| I-5 south of I-8, San Diego | [Caltrans D11](https://cwwp2.dot.ca.gov/data/d11/cctv/cctvStatusD11.json) | 640×480 | 1 | 24797 → 24799 |
| SR-22 at Fairview, Garden Grove | [Caltrans D12](https://cwwp2.dot.ca.gov/data/d12/cctv/cctvStatusD12.json) | 768×432 | 10 | 57991 → 57993 |
| SR-55 at Del Mar Avenue, Costa Mesa | [Caltrans D12](https://cwwp2.dot.ca.gov/data/d12/cctv/cctvStatusD12.json) | 768×432 | 4 | 32924 → 32926 |
| I-5 at Broadway, Santa Ana | [Caltrans D12](https://cwwp2.dot.ca.gov/data/d12/cctv/cctvStatusD12.json) | 768×432 | 6 | 32923 → 32925 |

Additional vetted sources: SR-57 at Ball Road (1280×720, 1 detection; moved to reserve after browser buffering), I-235 at 5th Avenue (480×270, 8 detections), I-380 at H Avenue (480×270, 4 detections), I-35/80 at Hickman Road (480×270, 3), I-80 at 60th Street (480×270, 2) and I-235 west of downtown (480×270, 1). Unavailable candidates and poorly positioned views were excluded. Iowa provided daytime views while California was still predawn; neither guarantees daylight, a fixed camera position or continuous operation. The Iowa short live playlist window caused buffering in a slow test transport, so all four defaults use the more stable Caltrans views; Iowa remains available as a selectable daylight alternative and fallback. No API keys or new paid services are required.

For a small manual health check, use `python3 scripts/probe-monitor-streams.py` (curl and FFmpeg). Do not automate bulk polling. The conditions require attribution, respect for third-party rights, and availability protection; use for traffic information and research rather than identifying individuals or enforcement. Contact agencies before scaling or broader redistribution.

## Resource boundaries

One existing YOLO11s model and worker, independent tracker state, bounded 640-pixel samples, one in-flight request, no stream or frame queue, no uploaded video. Grayscale history is bounded to 24 samples per camera and reset on channel changes. The optical overlay is capped at 24 vehicles per camera; counts report actual complete worker outputs. Clients pay bandwidth and compute costs. Public streams may buffer, become unavailable, change orientation or resolution, or be affected by glare and darkness. Accuracy is not guaranteed; low-resolution and small or occluded vehicles are harder to detect. This is not a traffic enforcement or safety-critical service.
