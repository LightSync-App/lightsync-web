import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperatorDiagnosticsRecorder } from '../public/operator-diagnostics.js';

test('diagnostics report keeps only bounded, privacy-safe show data', () => {
  let wallTime = Date.parse('2026-03-01T12:00:00.000Z');
  let monotonicTime = 500;
  const recorder = createOperatorDiagnosticsRecorder({
    now: () => wallTime,
    monotonicNow: () => monotonicTime,
  });

  assert.equal(recorder.recordActivity('ignored before recording'), false);
  assert.equal(recorder.start(), true);
  assert.equal(recorder.start(), false);
  assert.equal(recorder.recordConnection('connected'), true);
  assert.equal(recorder.recordConnection('connected'), false);

  const roomState = {
    id: '123456',
    name: 'Pep Rally',
    token: 'sensitive-room-token-0123456789abcdef0123456789',
    sequence: 10,
    status: 'running',
    audience: 875,
    waiting: 4,
    groups: [{ name: 'Student names are excluded' }],
    syncTest: { active: true, passes: 2 },
  };
  assert.equal(recorder.recordState(roomState), true);
  assert.equal(recorder.recordState(roomState), false);
  assert.equal(recorder.recordTiming(24.567, -125.432), true);
  assert.equal(
    recorder.recordActivity(
      'Problem for 123456 at https://private.example/path from 192.168.1.8 and 2001:db8::1: foo@example.com sensitive-room-token-0123456789abcdef0123456789',
    ),
    true,
  );

  wallTime += 1000;
  monotonicTime += 1000;
  const report = recorder.finish();
  assert.equal(report.format, 'lightsync-operator-diagnostics');
  assert.equal(report.durationMs, 1000);
  assert.equal(report.events.at(-1).type, 'recording-ended');
  assert.deepEqual(report.events.find(event => event.type === 'room-state'), {
    at: '2026-03-01T12:00:00.000Z',
    elapsedMs: 0,
    type: 'room-state',
    status: 'running',
    sequence: 10,
    audienceCount: 875,
    waitingCount: 4,
    groupCount: 1,
    syncActive: true,
    syncPasses: 2,
  });

  const serialized = JSON.stringify(report);
  for (const privateValue of [
    '123456',
    'Pep Rally',
    'sensitive-room-token-0123456789abcdef0123456789',
    '192.168.1.8',
    '2001:db8::1',
    'foo@example.com',
    'https://private.example',
    'Student names are excluded',
  ]) {
    assert.equal(serialized.includes(privateValue), false);
  }
  assert.match(serialized, /\[room-code\]/);
  assert.match(serialized, /\[credential\]/);
  assert.equal(recorder.active, false);
  assert.equal(recorder.finish(), null);
});

test('diagnostics recorder caps memory and reports discarded events', () => {
  const recorder = createOperatorDiagnosticsRecorder({ now: () => 0, monotonicNow: () => 0 });
  recorder.start();
  for (let index = 0; index < 5002; index += 1) recorder.recordActivity('sample');

  const report = recorder.finish();
  assert.equal(report.events.length, 5000);
  assert.equal(report.droppedEvents, 4);
});
