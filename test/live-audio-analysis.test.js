import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveAudioAnalyzer } from '../public/live-audio-analysis.js';

test('live audio analysis emits quantized band levels at a bounded cadence', () => {
  const sampleRate = 48_000, analyzer = createLiveAudioAnalyzer(sampleRate);
  let samples = 0, emitted = 0, previousAt = 0;
  for (let frame = 0; frame < sampleRate * 2 / 128; frame++) {
    const time = samples / sampleRate, active = time % 0.5 < 0.12;
    const block = new Float32Array(128);
    for (let index = 0; index < block.length; index++) {
      block[index] = active ? 0.12 * Math.sin(2 * Math.PI * 90 * (samples + index) / sampleRate) : 0;
    }
    samples += block.length;
    const update = analyzer.process(block);
    if (update) {
      const at = samples / sampleRate;
      assert.ok(Number.isInteger(update.bass) && update.bass >= 0 && update.bass <= 15);
      assert.ok(at - previousAt >= 0.1999, 'updates are rate limited to five per second');
      previousAt = at;
      emitted++;
    }
  }
  assert.ok(emitted >= 4, 'changing synthetic bass produces compact updates');
  assert.ok(emitted <= 10, 'analysis never emits more than five updates per second');
});

test('silent input does not invent a beat', () => {
  const analyzer = createLiveAudioAnalyzer();
  let firstUpdate = null;
  for (let frame = 0; frame < 48_000 / 128; frame++) {
    const update = analyzer.process(new Float32Array(128));
    if (update && !firstUpdate) firstUpdate = update;
    assert.notEqual(update?.beat, true);
  }
  assert.deepEqual(firstUpdate, { bass: 0, mid: 0, treble: 0, beat: false });
});

test('live audio analysis distinguishes bass, midrange and treble energy', () => {
  const sampleRate = 48_000;
  const measureTone = (frequency) => {
    const analyzer = createLiveAudioAnalyzer(sampleRate);
    let samples = 0, latest = null;
    for (let frame = 0; frame < sampleRate / 128; frame++) {
      const block = new Float32Array(128);
      for (let index = 0; index < block.length; index++) block[index] = 0.2 * Math.sin(2 * Math.PI * frequency * (samples + index) / sampleRate);
      samples += block.length;
      latest = analyzer.process(block) || latest;
    }
    return latest;
  };
  const bassTone = measureTone(80), midTone = measureTone(1_000), trebleTone = measureTone(8_000);
  assert.ok(bassTone.bass > bassTone.mid && bassTone.bass > bassTone.treble);
  assert.ok(midTone.mid > midTone.bass && midTone.mid > midTone.treble);
  assert.ok(trebleTone.treble > trebleTone.bass && trebleTone.treble > trebleTone.mid);
});

test('live audio analysis detects synthetic low-frequency beat onsets', () => {
  const sampleRate = 48_000, analyzer = createLiveAudioAnalyzer(sampleRate);
  let samples = 0, beats = 0;
  for (let frame = 0; frame < sampleRate * 2 / 128; frame++) {
    const time = samples / sampleRate, active = time % 0.5 < 0.12;
    const block = new Float32Array(128);
    for (let index = 0; index < block.length; index++) {
      block[index] = active ? 0.2 * Math.sin(2 * Math.PI * 70 * (samples + index) / sampleRate) : 0;
    }
    samples += block.length;
    if (analyzer.process(block)?.beat) beats++;
  }
  assert.ok(beats >= 2 && beats <= 5, `expected recurring beats, received ${beats}`);
});

test('live audio analyzer rejects unsupported sample rates', () => {
  assert.throws(() => createLiveAudioAnalyzer(1000), RangeError);
});
