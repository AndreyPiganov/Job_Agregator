import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicCapacity, createPublicPool } from '../src/public-pool.js';

test('reserve two interactive slots, respect CPU and memory ceilings', () => {
  const GiB = 1024 ** 3;
  assert.equal(publicCapacity(16, 7851606016, 0), 4);
  assert.equal(publicCapacity(16, 32 * GiB, 4 * GiB), 2);
  assert.equal(publicCapacity(5, 32 * GiB, 0), 3);
  assert.equal(publicCapacity(32, 64 * GiB, 0), 8);
  assert.equal(publicCapacity(1, GiB, 0), 1);
});

test('public slots cannot spill over and release is idempotent', () => {
  const pool = createPublicPool(4);
  const releases = Array.from({ length: 4 }, () => pool.acquire());
  assert.equal(pool.acquire(), null);
  releases[0]();
  releases[0]();
  assert.equal(typeof pool.acquire(), 'function');
  assert.equal(pool.acquire(), null);
});
