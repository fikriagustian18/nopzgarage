import assert from 'node:assert/strict';
import test from 'node:test';

import { availableSlots, MECHANIC_FILTER, queueFilter } from './queue.ts';

test('last slot, full day and lowered limits', () => {
  assert.deepEqual(availableSlots(9), { limit: 10, remaining: 1 });
  assert.equal(availableSlots(10).remaining, 0);
  assert.equal(availableSlots(10, 5).remaining, 0);
  assert.equal(availableSlots(10, 12).remaining, 2);
  for (const value of [0, -1, 1.5, NaN, Infinity, '10', null]) {
    assert.throws(() => availableSlots(0, value));
  }
});

test('WIB midnight, cancellation and legacy walk-ins', () => {
  const range = {
    gte: new Date('2026-12-31T17:00:00Z'),
    lt: new Date('2027-01-01T17:00:00Z'),
  };
  const filter = queueFilter(range.gte);
  assert.deepEqual(filter, {
    status: { not: 'CANCELLED' },
    OR: [{ scheduledAt: range }, { scheduledAt: null, createdAt: range }],
  });
  assert.deepEqual(queueFilter(new Date(range.lt.getTime() - 1)), filter);
  assert.notDeepEqual(queueFilter(range.lt), filter);
});

test('mechanics require active employment and an active linked account', () => {
  assert.equal(MECHANIC_FILTER.isActive, true);
  assert.deepEqual(MECHANIC_FILTER.user, { is: { isActive: true } });
  assert.ok(MECHANIC_FILTER.OR.some(({ role }) => role.contains === 'mekanik'));
});
