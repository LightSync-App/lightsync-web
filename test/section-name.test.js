import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidSectionName } from '../public/section-name.js';

test('section names allow ordinary text including digits', () => {
  assert.equal(isValidSectionName('Section 1'), true);
  assert.equal(isValidSectionName('VIP / Floor A'), true);
});

test('section names must contain non-whitespace text and be at most 24 characters', () => {
  assert.equal(isValidSectionName(''), false);
  assert.equal(isValidSectionName('   '), false);
  assert.equal(isValidSectionName('x'.repeat(24)), true);
  assert.equal(isValidSectionName('x'.repeat(25)), false);
});

test('section names reject control characters and non-string values', () => {
  assert.equal(isValidSectionName('Section\n1'), false);
  assert.equal(isValidSectionName('Section\u001f1'), false);
  assert.equal(isValidSectionName(null), false);
});
