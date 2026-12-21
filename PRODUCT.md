# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Show operators control a LightSync room. Audience participants join from their phones and choose how to contribute light.

## Product Purpose

LightSync is an open-source, self-hostable synchronized audience light-show app. Operators run a show while guests join its room and participate with synchronized phone screens or flashlights.

## Positioning

LightSync coordinates each participant's local light from the shared room clock and operator-controlled show state; it does not stream continuous output commands to phones.

## Operating Context

An operator shares a room's QR code, join URL, or six-digit code. Guests accept the photosensitivity notice, choose screen or torch output, and may select an audience section. The browser aligns to the room clock automatically and reconnects when the network returns.

## Capabilities and Constraints

- The operator controls room, section, and output state. Active rooms and participant connections are ephemeral and held in process memory.
- Guests can choose screen or torch output, use a local off control, change sections, and leave. A room-wide screen-output setting can override torch mode.
- Screen output follows the operator's colors. Torch output is binary and subject to fixed and optional enhanced device-side flash limits.
- Torch support and immersive browser features vary by device and browser. The app does not guarantee precise synchronization, torch hardware behavior, or a particular medical outcome.
- Audience participation is anonymous. Audience devices do not use a microphone or transmit raw sensor data.
- The audience experience has explicit joining, standby, performing, and finished lifecycle states. A temporary disconnect is not a show end.

## Evidence on Hand

The repository README, architecture, safety, and security/privacy documentation describe the implemented room protocol and constraints. Physical-phone torch compatibility has not been independently verified in this worktree.

## Product Principles

- Keep room membership and output decisions under server-authoritative, room-scoped control.
- Make participation and local opt-out explicit.
- Keep personal, audio, video, and sensor data off the audience network path.
- Fail safely when connection, synchronization, browser, or torch capabilities are unavailable.

## Accessibility & Inclusion

Preserve the photosensitivity notice and consent, local output opt-out, screen-light alternative, conservative torch safeguards, accessible control names and focus states, and reduced-motion behavior. Do not present safeguards as a medical guarantee.
