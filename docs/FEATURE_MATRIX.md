# Feature and verification matrix

| Capability | State | Evidence / boundary |
|---|---|---|
| Operator room creation and private room token | Implemented | Existing HTTP integration coverage |
| Join URL and QR generation | Implemented | Existing integration checks URL and PNG data URL |
| Saved show room-code reuse | Implemented | Saved codes remain reserved after close/expiry; reopening restores the same code in a fresh idle room. PostgreSQL is required to retain saved codes across server restarts. |
| Home screen host/join paths and six-digit code | Implemented | Room code is also used in QR and join URL |
| Automatic audience admission and clock alignment | Implemented | Guests join after selecting output and receiving valid clock samples; correction continues in the background |
| Audience consent and output selection | Implemented | Guests choose screen or torch in Settings; unavailable/denied torch can fall back to screen |
| Participant Settings tab | Implemented | Screen/Torch selection stays in settings |
| WebSocket room presence and synchronized clock | Implemented | Integration source covers automatic admission, reconnect, presence, and clock samples |
| 17 synchronized light patterns | Implemented | Includes steady solid light and rapid crowd sparkles; screen colors are controller-configurable |
| Controller screen override | Implemented | A room-wide switch forces screen output and the primary/accent palette on every guest device |
| Simulated crowd preview | Implemented | 96 locally simulated audience lights use the shared effect sampler and safety governor; preview is visual only |
| Manual timed light score | Implemented | Add, reorder and remove bounded cues, optionally targeting anonymous audience sections |
| Local music cue designer | Implemented | Controller browser detects audio beat transients and encodes discrete keyframes for up to 10 minutes; per-device flash limits still apply |
| Local track playback | Implemented | Audio stays on the controller device and is scheduled against the room clock; no upload or server-side audio analysis |
| Saved light scores | Implemented | Up to 20 cue sheets saved in that controller browser's local storage; audio files are not saved |
| Anonymous audience sections | Implemented | Configure 2–6 sections before guests join; guests choose during sync and cues may target a section |
| Enhanced accessibility protection | Implemented | Defaults on; 1.5 flash/s cap; disabling requires controller acknowledgment |
| Fixed device-light governor | Implemented | Rolling second cap of 3 on-edges and 333 ms minimum gap; not configurable |
| Audience local off and room-wide Stop | Implemented | Stop immediately disables audience output, resets the run, preserves the room output setting for Start, and bypasses ordinary command throttling |
| Torch transition reconciliation | Implemented | Serialized on/off constraints apply the latest desired output; stale permission prompts are discarded and their returned tracks stopped. Unit regression coverage added; physical torch still needs phone testing. |
| Immersive control auto-hide | Implemented | Show-state DOM updates refresh the immersion gate without resetting the five-second control hide timer; regression test covers pseudo-immersive state changes. |
| Audience message | Implemented | Bounded plain text; message does not affect the torch |
| Physical torch | Implemented, user-reported working | Browser/device support varies; this revision not physically verified |
| Production desk diagnostics | Implemented | Live connection status, best RTT, rolling browser-to-room monotonic clock alignment, snapshot sequence, participant count, and bounded tab-local activity feed; optional one-second Settings hold downloads a privacy-filtered local JSON recording when the show ends |
| Snapshot sequencing and duplicate command handling | Implemented | Monotonic room sequence; room-scoped operator command IDs reject replay across reconnects |
| Presence broadcast coalescing | Implemented | Join/leave snapshots are coalesced for 50 ms |
| WebSocket origin and protocol checks | Implemented | Exact origin allowlist, 5-second auth deadline, strict command fields, text-only payloads, 8 KiB cap |
| Controller session expiry and revocation | Implemented | HMAC role/room/instance/expiry checks; room closure and expiry close existing sockets |
| Reconnect replay defense | Implemented | Monotonic room-scoped command IDs persist in the controller tab session |
| Controller show lease | Implemented | A 30-second heartbeat lease pauses running output after controller loss |
| Browser security headers | Implemented | CSP, framing, MIME, referrer, resource and permissions policies; production HSTS; only explicitly versioned static assets receive one-year immutable browser caching, so bump their `?v=` token when content changes |
| WebSocket resource bounds | Implemented | 5,000 connections, 200 messages per 10 seconds per socket, 1 MiB queued-output cap, ping/pong cleanup |
| Capacity harness | Implemented | `npm run load`; localhost WebSocket burst, cue fan-out, and Stop fan-out |
| Audience video capture or retention | Not implemented | No recording, upload, media storage, or review feature |
| Room close and expiration | Implemented | Live room credentials end on close or 12-hour expiration; a saved show’s code can be reactivated by its owner |
| Uploaded audio, server-side audio processing, durable live-room persistence, OSC/MIDI | Not implemented | Audio selection/playback and saved scores are browser-local; live room state remains ephemeral |
| Production HTTPS deployment | Documented, not exercised | Requires reverse proxy and external configuration |
| Real-device accessibility and torch behavior | Not verified | Requires testing on supported phone/browser combinations |

## Capacity harness

Run `npm run load` for the 50, 100, 250, and 500 client scenarios. Use `$env:LOAD_CLIENTS='1000'; npm run load; Remove-Item Env:\LOAD_CLIENTS` in PowerShell for the stretch scenario. The harness covers concurrent WebSocket joins, clock replies, a room state cue, sync admission, show start, an active heartbeat-effect state, and emergency Stop fan-out. It measures connection burst, timing/fan-out percentiles, server RSS and CPU time, and event-loop delay. It uses loopback only and does not include TLS, reverse proxy, venue Wi-Fi, packet loss, phone browsers, physical lights, sustained show traffic, or media uploads. These measurements are local process results, not a production capacity guarantee.

The redundant Blackout command has been removed. Stop is the single room-wide output shutdown and resets the show; Start begins a fresh run without requiring another sync test. The blackout fan-out values below are historical measurements from the previous command and are not measurements of current Stop behavior.

A current-code 1,000-client localhost run connected all clients, delivered 5,000/5,000 live-audio updates, measured Stop fan-out p95 at 31.94 ms, and ended with zero pending live-audio recipients and zero buffered bytes. See [the live audio experiment notes](LIVE_AUDIO_EXPERIMENT.md) for the full results and limitations.

Measured 2026-12-11 in one run on the current development machine after release-hardening changes:

| Clients | Connected | Join burst | Clock p95 | Cue p95 | Confirmed | Effect state p95 | Historical blackout p95 | RSS | CPU, one-core equivalent | Max event-loop delay |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 50 | 50/50 | 19.23 ms | 2.73 ms | 2.26 ms | 50 | 1.63 ms | 1.20 ms | 74.29 MiB | 21.96% | 21.02 ms |
| 100 | 100/100 | 32.74 ms | 4.49 ms | 2.81 ms | 100 | 1.95 ms | 1.61 ms | 79.93 MiB | 21.23% | 29.07 ms |
| 250 | 250/250 | 74.09 ms | 9.39 ms | 4.14 ms | 250 | 3.70 ms | 3.85 ms | 82.34 MiB | 27.54% | 26.71 ms |
| 500 | 500/500 | 129.64 ms | 13.22 ms | 6.37 ms | 500 | 6.48 ms | 8.25 ms | 88.25 MiB | 40.59% | 29.11 ms |
| 1,000 | 1,000/1,000 | 277.65 ms | 26.08 ms | 11.45 ms | 1,000 | 12.20 ms | 13.17 ms | 104.79 MiB | 48.08% | 37.13 ms |

These are single runs and vary between runs. The measured CPU percentage is child-process CPU time divided by wall time (100% means one fully used logical core). The server and simulated clients shared the local machine, so client-side processing contributes to scheduling pressure. No Render plan or school network was tested.

See [PEP_RALLY_QA_REPORT.md](PEP_RALLY_QA_REPORT.md) for complete test scope, exact run details, limitations, and the release recommendation.
