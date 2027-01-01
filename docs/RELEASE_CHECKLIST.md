# VisionGuard v1 — release acceptance checklist

The core v1 application may pass CI without being ready for a public
production deployment. Verify these items on the **deployed HTTPS site**
and on the target Windows/Edge computer before promoting the release.

| Test | Pass condition |
| --- | --- |
| Landing, login, signup | Proper styling, mobile layout, no mock telemetry |
| Email confirmation | Account receives mail, opens valid redirect, signs in |
| Password recovery | Expired links show a recovery path; valid links update password |
| Google OAuth | Configured provider redirects successfully on local and deployed URLs |
| Roles | New signup is Viewer; non-admin cannot update roles or access Admin routes |
| Local video | Playback starts and tracking boxes follow road users |
| Fullscreen | Fullscreen player includes video **and** overlay; Escape exits |
| Scene exits | Boxes disappear promptly; quantify lingering frames after annotated exits using [browser QA](BROWSER_TRACKING_EVALUATION.md) |
| YouTube tab | No URL form; select **Analyze tab** and approve an existing YouTube tab; capture survives focus changes |
| Tab stalls and resumes | Muted, paused, frozen captures hide stale boxes; old tracks and incident streaks reset across long gaps; detection reacquires live vehicles |
| Extended live capture | At least 30 minutes on Edge/Chrome without growing GPU memory or leaking browser capture permission; verify actual decoded frames and CPU/GPU usage |
| Capture privacy | Global Stop button ends sharing; webcam releases on page hide |
| Live session history | Tracks persist across dashboard, history, analytics and reports |
| Review flags | Sustained high-speed estimates and stopped vehicles amid moving traffic automatically create review candidates, alongside manual flags; confirm they appear in Incidents and report exports |
| Incident decisions | Mark automatic/manual flags **Reviewed**, **Dismissed**, and **Reopen**. Refresh and verify preserved evidence, IDs, status filter totals and monotonic history revisions |
| Review export consistency | PDF and incident CSV display human-readable statuses, including dismissed items; reviewed never means confirmed traffic enforcement |
| Cross-device metadata | Sign in to two browsers and test concurrent incident decisions; verify stale upserts return old DB revisions, conflicting flags are reconciled and retried, missing acknowledgments surface warnings, and local evidence remains intact |
| Cloud recovery | Simulate offline work and return online; verify unacknowledged data stays in IndexedDB, genuine conflict retries are bounded, and Supabase RLS still restricts accounts |
| Continuous cloud sync | Run inference while a cloud upsert is pending; new frames must NOT cause false conflict exhaustion. Stop playback during the 15-second cloud throttle and verify the last local revision eventually uploads |
| Fast repeated updates | Create incident decisions and optical observations within the same millisecond; revisions stay monotonically increasing so the anti-stale trigger cannot silently discard changes |
| Reload persistence | Saved session data survives reload without duplicating IDs |
| Local video switch off | Unchecked means original bytes are not retained across reloads |
| Local retention (on by default) | Checked writes an actual file Blob to IndexedDB (browser quota applies), scoped to the signed-in account. Legacy Edge file handles with revoked permissions show a reselect explanation; newly saved copies reopen without file-picker permission |
| B2 storage | With credentials: upload completes, appears in History and opens via a signed URL. Without credentials: UI explains B2 is not configured, hides the failed 0% progress bar and offers one-click opt-in local retention |
| B2 re-analysis | Completed originals can be replayed through a signed URL. Missing/failed/in-progress uploads route to the local recovery screen; a matching opted-in file (name + exact size) reopens, otherwise **Choose original video** is shown |
| Archive recovery safety | Two videos with the same name but different sizes must not auto-match. Unknown archive size, no retained file, revoked file-handle permission, and account changes must not silently substitute unrelated footage |
| Local recovery persistence | Opening a retained original or choosing a fresh file starts a local analysis without fabricating B2 storage success. Verify the old broken ?video= link clears after successful local selection and no longer replays the error |
| Offline and reconnect | Metadata and reviewer decisions stay local offline, sync after reconnect, and refresh from cloud on foreground return (throttled) |
| Account switching | Account settings, video/capture state and tracked history do not leak between users |
| Device performance | Sustainable inference speed verified on Surface Laptop 7 / Windows ARM |
| Report clarity | Speeds appear only where the road is known, and are called unverified estimates, with no claim of a verified offence |
| Count consistency | Dashboard, History, Analytics and Reports count repeated track IDs consistently, excluding one-frame noise while preserving raw candidate evidence; inspect ID-switch inflation separately |
| Cloudflare Workers/Pages | Production build guard, Hugging Face model/CORS, version-matched external ONNX Runtime WASM, security headers and 25 MiB limit validated on deployed HTTPS site |
| Deployment | HTTPS, secure server-side B2 credentials, RLS, rate limits and backup/recovery policy verified |

Follow the [Cloudflare Workers deployment guide](CLOUDFLARE_PAGES.md) for the precise GitHub, public Hugging Face model, OAuth and release settings. Deploying the frontend does not enable Google OAuth or guarantee model reachability.

## Known release limitations

- Browser object detection is not a certified traffic-enforcement system.
- Only the sample clip and the live cameras have a known road; other sources show moving or stopped, not km/h. Live camera speeds are rough and unverified.
- The automatic candidate rules cover only long stationary vehicles amid moving traffic and, on measured roads, sustained high speed estimates; they are not confirmed speeding, obstructions or accidents.
- License-plate OCR and verified automatic speeding or helmet violations are
  not part of v1.
- Capturing a YouTube tab requires permission on each new browser session.
- B2 remote playback/analysis needs correct signed URL, GET/Range/CORS and
  browser-decodable video.
- Real-world accuracy, especially truck/bus confusion and motorcycles,
  requires a labeled validation set and hardware testing. The historical
  YOLO11n backend benchmark is not a browser YOLO11s performance result.
  Use the [annotated quality scorecard](BROWSER_TRACKING_EVALUATION.md).

## CI checks

Run from repository root:

```powershell
npm run lint
npm run build
npm run test -w web
npm run test:deploy
npm run test:tracking-eval
```

Enforce that no local analysis server was reintroduced:

```powershell
npm run test:architecture
```

The historical Python processing service was retired. Optional Python
scripts under `scripts/` remain only for model export and validation.

**Release naming:** core v1 release candidate until the unautomated
acceptance tests above pass. Passing CI alone is not enough to represent
production readiness.
