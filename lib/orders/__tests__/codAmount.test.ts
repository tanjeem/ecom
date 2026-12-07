import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codAmount, isCodOf } from '../codAmount';

test('cash to collect rounds to the nearest 10, 5 going up', () => {
  assert.deepEqual([1655, 2179, 2149, 2142, 959.2, 960, 0].map(codAmount), [1660, 2180, 2150, 2140, 960, 960, 0]);
});

test('a parcel matches its order exactly or rounded', () => {
  assert.ok(isCodOf(1660, 1655));
  assert.ok(isCodOf(1655, 1655));
  assert.ok(!isCodOf(1650, 1655));
});
