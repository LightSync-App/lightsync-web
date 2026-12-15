import test from 'node:test';
import assert from 'node:assert/strict';
import { compileEffectCues } from '../public/effects-studio.js';

const defaults = { screenColor: '#25c3e8', accentColor: '#a855f7', rate: 1.2 };

test('Effects Studio compiles timeline cues into the existing show-plan cue contract', () => {
  const plan = compileEffectCues({ durationSeconds: 30, cues: [
    { atMs: 0, effect: 'pulse', group: null },
    { atMs: 2500, effect: 'sparkle', group: 2 },
  ] }, defaults);
  assert.deepEqual(plan, { durationMs: 30_000, cues: [
    { at: 0, effect: 'pulse', rate: 1.2, screenColor: '#25c3e8', accentColor: '#a855f7', group: null },
    { at: 2500, effect: 'sparkle', rate: 1.2, screenColor: '#25c3e8', accentColor: '#a855f7', group: 2 },
  ] });
});

test('Effects Studio sorts cues by timeline position before compiling', () => {
  const plan = compileEffectCues({ durationSeconds: 10, cues: [
    { atMs: 2000, effect: 'sparkle' },
    { atMs: 0, effect: 'pulse' },
  ] }, defaults);
  assert.deepEqual(plan.cues.map(cue => cue.at), [0, 2000]);
});

test('Effects Studio rejects cue schedules the show protocol cannot represent', () => {
  const invalid = [
    { durationSeconds: 0.5, cues: [{ atMs: 0, effect: 'pulse' }] },
    { durationSeconds: 10, cues: [{ atMs: 1000, effect: 'pulse' }] },
    { durationSeconds: 10, cues: [{ atMs: 0, effect: 'pulse' }, { atMs: 500, effect: 'sparkle' }] },
    { durationSeconds: 10, cues: [{ atMs: 0, effect: 'not-a-real-effect' }] },
    { durationSeconds: 10, cues: [{ atMs: 0, effect: 'pulse', group: 6 }] },
  ];
  for (const effect of invalid) assert.throws(() => compileEffectCues(effect, defaults));
});

test('Effects Studio enforces protocol cue and duration bounds', () => {
  assert.throws(() => compileEffectCues({ durationSeconds: 601, cues: [{ atMs: 0, effect: 'pulse' }] }, defaults), /10 minutes/);
  assert.throws(() => compileEffectCues({ durationSeconds: 30, cues: Array.from({ length: 25 }, (_unused, index) => ({ atMs: index * 1000, effect: 'pulse' })) }, defaults), /24 cues/);
});
