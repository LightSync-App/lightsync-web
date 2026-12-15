import test from 'node:test';
import assert from 'node:assert/strict';
import { pushSavedColor } from '../public/custom-color-picker.js';

test('saved custom colors retain at most seven entries and evict the oldest', () => {
  const initial = ['#110000', '#220000', '#330000', '#440000', '#550000', '#660000', '#770000'];
  assert.deepEqual(pushSavedColor(initial, '#880000'), ['#880000', ...initial.slice(0, 6)]);
});

test('saving an existing custom color moves it to newest without duplicating it', () => {
  const colors = ['#110000', '#220000', '#330000'];
  assert.deepEqual(pushSavedColor(colors, '#220000'), ['#220000', '#110000', '#330000']);
});

test('invalid saved color values do not enter the custom swatch list', () => {
  assert.deepEqual(pushSavedColor(['red', '#220000'], 'not-a-color'), ['#220000']);
});
