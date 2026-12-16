import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidSectionName } from '../public/section-validation.js';

test('accepts ordinary section names containing digits', () => {
  assert.equal(isValidSectionName('Section 1'), true);
});

test('rejects empty, overlong, and control-character section names', () => {
  assert.equal(isValidSectionName(''), false);
  assert.equal(isValidSectionName('x'.repeat(25)), false);
  assert.equal(isValidSectionName('North\nWing'), false);
});
