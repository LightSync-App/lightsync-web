import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIENCE_PHASES, canAudienceOutput, createAudienceLifecycle } from '../public/audience-lifecycle.js';

test('joining requires a live connection, clock samples, and confirmed membership', () => {
  const lifecycle = createAudienceLifecycle();
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.JOINING);

  lifecycle.update({ connected: true, roomStatus: 'running' });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.JOINING);
  lifecycle.update({ synchronized: true });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.JOINING);
  lifecycle.update({ joined: true });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.PERFORMING);
  assert.equal(lifecycle.canIlluminate, true);
});

test('idle and paused rooms are standby, while a running room performs', () => {
  const lifecycle = createAudienceLifecycle();
  lifecycle.update({ connected: true, synchronized: true, joined: true, roomStatus: 'idle' });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.STANDBY);
  assert.equal(lifecycle.canIlluminate, false);

  lifecycle.update({ roomStatus: 'running' });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.PERFORMING);
  lifecycle.update({ roomStatus: 'paused' });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.STANDBY);
  lifecycle.update({ roomStatus: 'running' });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.PERFORMING);
});

test('a disconnect suspends output until the new connection synchronizes', () => {
  const lifecycle = createAudienceLifecycle();
  lifecycle.update({ connected: true, synchronized: true, joined: true, roomStatus: 'running' });
  assert.equal(lifecycle.canIlluminate, true);

  lifecycle.update({ connected: false });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.JOINING);
  assert.equal(lifecycle.current.synchronized, false);
  assert.equal(lifecycle.canIlluminate, false);

  lifecycle.update({ connected: true });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.JOINING);
  lifecycle.update({ synchronized: true });
  assert.equal(lifecycle.current.phase, AUDIENCE_PHASES.PERFORMING);
});

test('screen and torch output share the same live-state and participant safety gate', () => {
  const lifecycle = createAudienceLifecycle();
  const activeOutput = { requested: true, pageVisible: true, immersive: true, roomEnabled: true, optedOut: false };
  assert.equal(canAudienceOutput(lifecycle, activeOutput), false);

  lifecycle.update({ connected: true, synchronized: true, joined: true, roomStatus: 'running' });
  assert.equal(canAudienceOutput(lifecycle, activeOutput), true);

  for (const blocked of [
    { pageVisible: false },
    { immersive: false },
    { roomEnabled: false },
    { optedOut: true },
    { requested: false },
  ]) {
    assert.equal(canAudienceOutput(lifecycle, { ...activeOutput, ...blocked }), false);
  }

  lifecycle.update({ connected: false });
  assert.equal(canAudienceOutput(lifecycle, activeOutput), false);
  lifecycle.finish('participant-left');
  lifecycle.update({ connected: true, synchronized: true, joined: true, roomStatus: 'running' });
  assert.equal(canAudienceOutput(lifecycle, activeOutput), false);
});

test('finished is terminal and idempotent until a new explicit join', () => {
  const lifecycle = createAudienceLifecycle();
  lifecycle.update({ connected: true, synchronized: true, joined: true, roomStatus: 'running' });
  const finished = lifecycle.finish('operator-ended');

  assert.equal(finished.phase, AUDIENCE_PHASES.FINISHED);
  assert.equal(finished.finishReason, 'operator-ended');
  assert.equal(lifecycle.canIlluminate, false);
  assert.equal(lifecycle.finish('operator-ended'), finished);
  assert.equal(lifecycle.update({ connected: true, synchronized: true, joined: true, roomStatus: 'running' }), finished);

  const nextParticipation = lifecycle.reset();
  assert.equal(nextParticipation.phase, AUDIENCE_PHASES.JOINING);
  assert.equal(nextParticipation.generation, finished.generation + 1);
});

test('invalid room and finish states are rejected', () => {
  const lifecycle = createAudienceLifecycle();
  assert.throws(() => lifecycle.update({ roomStatus: 'ended' }), /Invalid audience lifecycle state/);
  assert.throws(() => lifecycle.update({ status: 'running' }), /Invalid audience lifecycle update/);
  assert.throws(() => lifecycle.finish('unknown'), /Invalid audience finish reason/);
});
