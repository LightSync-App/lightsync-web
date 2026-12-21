import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIENCE_PHASES,
  bindHoldToConfirm,
  canAudienceOutput,
  canReturnToAudienceRoom,
  completeAudienceDeparture,
  createAudienceLifecycle,
  createHoldToConfirm,
} from '../public/audience-lifecycle.js';

function createFakeTimers() {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  return {
    setTimer(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(duration) {
      const deadline = now + duration;
      while (true) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= deadline).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        timers.delete(id);
        now = timer.at;
        timer.callback();
      }
      now = deadline;
    },
  };
}

function dispatch(target, type, properties = {}) {
  const event = new Event(type, { cancelable: true });
  Object.entries(properties).forEach(([key, value]) => Object.defineProperty(event, key, { value }));
  target.dispatchEvent(event);
  return event;
}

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

test('hold-to-confirm cancels on early release and confirms once after the full hold', () => {
  const timers = createFakeTimers();
  const progress = [];
  let cancelled = 0;
  let confirmed = 0;
  const hold = createHoldToConfirm({
    durationMs: 1200,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onProgress: value => progress.push(value),
    onCancel: () => cancelled++,
    onConfirm: () => confirmed++,
  });

  assert.equal(hold.start(), true);
  assert.equal(hold.start(), false);
  timers.advance(600);
  assert.equal(progress.at(-1), 50);
  assert.equal(hold.cancel(), true);
  timers.advance(1000);
  assert.equal(confirmed, 0);
  assert.equal(cancelled, 1);
  assert.equal(hold.active, false);

  assert.equal(hold.start(), true);
  timers.advance(1200);
  assert.equal(confirmed, 1);
  assert.equal(hold.cancel(), false);
  assert.equal(hold.active, false);
  assert.deepEqual(progress, [0, 50, 0, 0, 50, 100]);
});

test('pointer and keyboard bindings cancel release, cancellation, exit, and blur', () => {
  const timers = createFakeTimers();
  const button = new EventTarget();
  const windowTarget = new EventTarget();
  let canStart = true;
  let cancelled = 0;
  let confirmed = 0;
  const hold = createHoldToConfirm({
    durationMs: 1200,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    onCancel: () => cancelled++,
    onConfirm: () => confirmed++,
  });
  bindHoldToConfirm(button, hold, { canStart: () => canStart, windowTarget });

  dispatch(button, 'pointerdown', { button: 0 });
  assert.equal(hold.active, true);
  dispatch(button, 'pointerup');
  assert.equal(hold.active, false);

  dispatch(button, 'pointerdown', { button: 0 });
  dispatch(button, 'pointercancel');
  dispatch(button, 'pointerdown', { button: 0 });
  dispatch(button, 'pointerleave');
  assert.equal(hold.active, false);

  assert.equal(dispatch(button, 'keydown', { code: 'Space', repeat: false }).defaultPrevented, true);
  dispatch(button, 'keyup', { code: 'Space' });
  dispatch(button, 'keydown', { code: 'Enter', repeat: false });
  dispatch(windowTarget, 'blur');
  assert.equal(hold.active, false);
  assert.equal(cancelled, 5);
  dispatch(button, 'keydown', { code: 'Space', repeat: false });
  dispatch(button, 'blur');
  assert.equal(hold.active, false);
  assert.equal(cancelled, 6);

  dispatch(button, 'keydown', { code: 'Enter', repeat: false });
  timers.advance(1200);
  assert.equal(confirmed, 1);
  dispatch(button, 'keyup', { code: 'Enter' });
  assert.equal(cancelled, 6);

  canStart = false;
  dispatch(button, 'pointerdown', { button: 0 });
  dispatch(button, 'keydown', { code: 'Enter', repeat: false });
  assert.equal(hold.active, false);
});

test('held departure requests output off before participation teardown', () => {
  const sequence = [];
  completeAudienceDeparture(
    () => sequence.push('output-off'),
    () => sequence.push('teardown'),
  );
  assert.deepEqual(sequence, ['output-off', 'teardown']);
  assert.throws(() => completeAudienceDeparture(null, () => {}), /Invalid audience departure callbacks/);
});

test('a participant-left completion only offers rejoin for a room known available', () => {
  assert.equal(canReturnToAudienceRoom('participant-left', true), true);
  assert.equal(canReturnToAudienceRoom('participant-left', false), false);
  assert.equal(canReturnToAudienceRoom('unavailable', false), true);
  assert.equal(canReturnToAudienceRoom('operator-ended', true), false);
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
