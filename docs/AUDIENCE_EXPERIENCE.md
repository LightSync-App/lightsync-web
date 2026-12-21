# Audience lifecycle and output boundaries

The audience page uses four client phases. The server protocol remains authoritative and continues to report room states as `idle`, `running`, and `paused`.

| Client phase | Entry condition | Output behavior |
|---|---|---|
| JOINING | Room lookup, consent/output/section choice, admission, lost connection, or clock re-alignment | All output is off. Admission and resumed output wait for at least three valid room-clock samples from the current socket generation. |
| STANDBY | Participant is admitted, the current socket and clock are ready, and the room is idle or paused | Output is off. A pause preserves the torch track so a later valid resume does not need another permission gesture. |
| PERFORMING | Participant is admitted and synchronized on the current connection, and the authoritative room is running | Existing screen and torch samplers evaluate room-clock cues locally. Output still requires the page to be visible, immersive mode to be active, local opt-in, and applicable room output to be enabled. |
| FINISHED | Operator ends or closes the room, the room is unavailable, the participant leaves, or the page closes | Output is shut down, pending torch permission is invalidated, the torch track is stopped, and transient animation, clock, reconnect, toast, and hold-confirmation work is cleared. This participation cannot resume from stale messages. A participant who leaves sees a completion panel and can return through a fresh room check, consent, and output choice. |

## Joining, sync, and reconnect

The six-digit room lookup is checked before consent can continue. Expired or unavailable rooms are reported in the page; a temporary lookup network failure has an explicit retry. The photosensitivity notice, Terms of Use, Privacy Policy, local output choice, and optional section selection remain part of joining.

A connected WebSocket is not treated as synchronization readiness. The client accepts room snapshots only through the room/instance/epoch/sequence gate, and waits for three valid room-clock samples before sending admission confirmation. A temporary disconnect moves the client to JOINING, cancels current clock work, and immediately requests output off. Reconnect uses bounded backoff and a fresh socket generation; output remains off until fresh clock samples arrive. The room itself is not ended by a temporary client disconnect.

## Leaving and rejoining

The Leave control requires a 1.2-second hold using pointer/touch or Space/Enter. Releasing early, pointer cancellation/exit, keyboard release, focus loss, or hiding/leaving the page cancels the hold; a progress bar and polite status text announce instruction and progress. On confirmation, output is requested off before participation teardown and the reconnect token is cleared. The participant sees a clear completion panel. “Return to room” is offered when the last room lookup succeeded, and activating it performs a fresh room lookup before exposing the consent and output-choice flow again.

## Output, permissions, and shutdown

Screen output uses the operator's selected colors and does not request camera permission. Torch control is requested only after the participant chooses flashlight; it requires a secure context, `getUserMedia`, and a track exposing the browser's `torch` capability. The video track is used only for torch constraints and is never displayed, sampled, saved, or sent. Permission denial or unsupported torch capability is reported, and the participant can use synchronized screen output instead.

Both output modes are gated by the client lifecycle and the existing per-device torch governor. The fixed torch limit remains three rising edges per rolling second with at least a 333 ms gap; optional enhanced protection further limits torch patterns to 1.5 edges per second. Room pause, disconnect, hidden-page suspension, local opt-out, leave, room end, and page close request output off. Pause and a temporary disconnect retain the track only while the page remains active; local opt-out, mode change, finish, and page close stop it. Stale permission results are stopped, and the serialized torch actuator applies a newer off request after any in-flight activation.

Fullscreen entry requires a user gesture where the browser supports it; otherwise LightSync uses its immersive-view fallback. Screen wake lock is best-effort. Browsers can deny, release, or omit these features. Exiting immersive mode turns output off; the participant must intentionally turn the local light back on where applicable.

## Motion and privacy

The audience implementation contains no DeviceMotion or DeviceOrientation sensor handling, sensor permission request, or Motion-Aware Torch Protection. It collects no audience motion data and displays no sensor-protection status. Accelerometer or gyroscope readings alone cannot establish where a torch beam is aimed, and LightSync cannot guarantee that a torch will not point at a person. The timing governor reduces flash rates; it does not determine beam direction or provide a medical guarantee.

Audience participation remains anonymous. No audience microphone, camera image, analytics, or raw sensor stream is added by this experience. The browser camera track used for torch control is not used as camera imagery.

## Verification boundary

Automated coverage includes lifecycle gating, pause/resume phase changes, disconnect/re-synchronization, terminal cleanup state, stale snapshots, clock-probe generations, and torch activation/off races. These tests do not establish device compatibility. Physical-phone torch operation, permission behavior, browser background scheduling, fullscreen, and wake lock require verification on the actual event devices and are not claimed as tested here. See [SAFETY.md](SAFETY.md) and [ARCHITECTURE.md](ARCHITECTURE.md).
