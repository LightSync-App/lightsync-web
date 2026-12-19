import test from 'node:test';
import assert from 'node:assert/strict';
import { compileEffectCues, serializeEffect, snapClipStart } from '../public/effects-studio.js';
import { sampleScreen, sampleTorch, showStateAt } from '../public/safety.js';

const defaults = { screenColor: '#25c3e8', accentColor: '#a855f7', rate: 1.2 };

test('Effects Studio move snapping aligns to clip edges and playhead, while Shift bypasses snapping', () => {
  const clips = [
    { id: 'moving', at: 100, endAt: 1100 },
    { id: 'target', at: 3000, endAt: 4500 },
  ];
  const options = { durationMs: 1000, clipId: 'moving', clips, playheadMs: 6000, pxPerMs: 0.1 };

  assert.equal(snapClipStart({ ...options, time: 2940 }), 3000, 'clip start aligns to another clip start');
  assert.equal(snapClipStart({ ...options, time: 2040 }), 2000, 'clip end aligns to another clip start');
  assert.equal(snapClipStart({ ...options, time: 3506 }), 3500, 'clip end aligns to another clip end');
  assert.equal(snapClipStart({ ...options, time: 4990 }), 5000, 'clip end aligns to the playhead');
  assert.equal(snapClipStart({ ...options, time: 1549 }), 1500, '100 ms grid remains the fallback');
  assert.equal(snapClipStart({ ...options, time: 2040, bypassSnapping: true }), 2040, 'Shift bypasses both edge and grid snapping');
  assert.equal(snapClipStart({ ...options, time: 1549, bypassSnapping: true }), 1549, 'Shift preserves the unsnapped position');
  assert.equal(snapClipStart({ ...options, clips: [{ id: 'moving', at: 1100, endAt: 2100 }], time: 2040 }), 2000, 'the moving clip does not snap to itself');
});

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

test('Effects Studio compiles overlapping duration clips into an extended score', () => {
  const plan = compileEffectCues({ durationMs: 3_600_000, clips: [
    { id: 'first', at: 0, endAt: 30_000, effect: 'pulse', rate: 1.2, screenColor: '#ff0000', accentColor: '#aa0000', group: null },
    { id: 'second', at: 20_000, endAt: 40_000, effect: 'sparkle', rate: 1.2, screenColor: '#0000ff', accentColor: '#0000aa', group: 2 },
  ] }, defaults);
  assert.equal(plan.durationMs, 3_600_000);
  assert.deepEqual(plan.clips.map(({ at, endAt, group }) => ({ at, endAt, group })), [
    { at: 0, endAt: 30_000, group: null },
    { at: 20_000, endAt: 40_000, group: 2 },
  ]);
  assert.equal('id' in plan.clips[0], false);
});

test('Effects Studio marks saved clip plans as looping and exports portable JSON', () => {
  const effect = { name: 'Warm welcome', durationMs: 20_000, clips: [
    { id: 'private-id', at: 0, endAt: 8_000, effect: 'pulse', rate: 1.2, screenColor: '#ff315a', accentColor: '#ffd21f', group: null },
  ] };
  const plan = compileEffectCues(effect, { ...defaults, loop: true });
  assert.equal(plan.loop, true);
  assert.equal(plan.durationMs, 8_500, 'loop restarts 500 ms after the final clip, not at the empty timeline tail');
  const exported = JSON.parse(serializeEffect(effect));
  assert.deepEqual(exported, {
    format: 'lightsync-effect-v1',
    name: 'Warm welcome',
    durationMs: 8_500,
    loop: true,
    clips: [{ at: 0, endAt: 8_000, effect: 'pulse', rate: 1.2, screenColor: '#ff315a', accentColor: '#ffd21f', group: null }],
  });
  assert.throws(() => compileEffectCues({ durationSeconds: 10, cues: [{ atMs: 0, effect: 'pulse' }] }, { ...defaults, loop: true }), /duration-based/);
});

test('Effects Studio output targets preserve screen-only clips while retaining legacy compatibility', () => {
  const plan = compileEffectCues({ durationMs: 10_000, clips: [
    { at: 0, endAt: 10_000, effect: 'pulse', rate: 1.2, screenColor: '#ff315a', accentColor: '#ffd21f', group: null, output: 'screen' },
  ] }, defaults);
  const state = showStateAt({ status: 'running', startedAt: 0, torchEnabled: true, showPlan: plan }, 25);
  assert.equal(sampleTorch(state, 25), false);
  assert.equal(sampleScreen(state, 25), true);

  const legacyPlan = compileEffectCues({ durationMs: 10_000, clips: [
    { at: 0, endAt: 10_000, effect: 'pulse', rate: 1.2, screenColor: '#ff315a', accentColor: '#ffd21f', group: null },
  ] }, defaults);
  const legacyState = showStateAt({ status: 'running', startedAt: 0, torchEnabled: true, showPlan: legacyPlan }, 25);
  assert.equal(sampleTorch(legacyState, 25), true);
  assert.equal(sampleScreen(legacyState, 25), true);
  assert.throws(() => compileEffectCues({ durationMs: 10_000, clips: [
    { at: 0, endAt: 10_000, effect: 'pulse', rate: 1.2, screenColor: '#ff315a', accentColor: '#ffd21f', group: null, output: 'network' },
  ] }, defaults));
});
