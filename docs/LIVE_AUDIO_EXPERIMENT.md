# Experimental live DJ audio reactions

This controller beta is off by default. In Settings, open **Experimental Beta Tools**, enable **Live audio reactions**, select an **Audio source**, then press **Start live reactions** while the show is running. Enabling the setting does not start capture; the source picker opens only after the explicit start action. **Stop** ends analysis without pausing or ending the show. Capture does not auto-start after a refresh or reconnect.

## Choose an audio source

- **USB / microphone input:** Connect the DJ mixer/interface to the controller computer, use **Refresh inputs** to grant audio-input permission and discover devices, select the input, then start. Browser, OS, driver, and interface routing differ; an output-only device or application feed may not appear as an input.
- **Browser tab, window, or system audio:** Start opens the browser's native display-capture picker and requests system audio where the browser supports that hint. Choose a surface and enable its audio option if offered. Audio source availability is controlled by the browser and OS; the selected surface may produce no audio track.

The browser Screen Capture API does not provide an audio-only request: it requires a video track and a fresh user gesture. When the picker returns, LightSync immediately stops/discards that video track and retains only the audio track for local analysis. LightSync never renders, transmits, records, or persists the display pixels or raw audio. The browser may show a capture indicator while audio capture remains active. This is not a guarantee that the browser never locally creates or briefly processes video frames.

## Local analysis and lighting behavior

An `AudioWorklet` analyzes bounded 200 ms windows locally for beat/onset and bass, midrange, and treble energy. Each band is quantized to four bits. The controller sends only those levels, a bounded beat period, a room-clock phase anchor, and whether beat detection has locked. Beat pulses the palette, bass controls screen brightness, and midrange/treble bias the color toward the accent. Audio reactions affect screen output only; torch output remains binary and unchanged.

The room message is operator-authenticated and separate from operator command IDs/control queues. It is schema- and range-validated, capped at five updates per rolling second, and sent only when its compact values change. The controller coalesces to the newest value under backpressure; the server keeps only one newest pending update per audience client and drops stale data. Audience devices reconstruct beat timing locally. Guests keep their own screen/torch selection and local off control.

If permission is denied, the selected source provides no audio, a track ends or is muted, analysis is suspended, or the controller connection is lost, the operator is alerted, reactions stop, and audience screens return to their base color while the show continues. Pause, stop, blackout, opt-out, or room end also clears reactions; blackout remains the authoritative immediate output shutdown.

## Measured local load

The latest localhost load run connected 1,000 simulated audience WebSockets and delivered five 220 ms-spaced live updates to all 1,000 recipients (5,000/5,000 deliveries). Measured end-to-end live-update p50 was 7.63 ms and p95 was 14.29 ms. After blackout, there were zero queued live-update recipients and zero buffered bytes. Blackout fan-out p95 was 30.17 ms; maximum observed server event-loop delay during the complete load run was 33.03 ms.

These are localhost process-level measurements, not controlled-LAN, mobile-browser, display-audio, USB-interface, or physical-device results. Browser UI/event-loop responsiveness and audio-to-light latency on real devices have not been measured. The 200 ms controlled-LAN p95 remains a test target, not a user-facing guarantee; this beta is not a readiness or venue-capacity certification.

## Browser and fallback limits

Display-audio capture requires a secure context (HTTPS or localhost), `getDisplayMedia`, and a fresh browser picker/permission decision for every capture. The API requires `video: true`; browsers vary in which tab/window/system audio they offer and may return no audio track. USB/microphone mode requires `getUserMedia`; both modes require `AudioWorklet`. If a source is unavailable or behaves poorly, stop it and choose the other source, use existing screen/torch controls, or prepare a local beat-cue score. No external DJ software control, MIDI/OSC input, or audio streaming is implemented.
