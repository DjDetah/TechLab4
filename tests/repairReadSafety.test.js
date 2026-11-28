import test from 'node:test';
import assert from 'node:assert/strict';
import { MOBILE_PAGE_SIZE, mobileIdentities, mergeMobileWorklist } from '../src/repairReadSafety.js';

test('mobile page is bounded to 25', () => assert.equal(MOBILE_PAGE_SIZE, 25));

test('mobile identities ignore blanks and duplicate email/username', () => {
  assert.deepEqual(mobileIdentities(' mario ', 'mario'), ['mario']);
  assert.deepEqual(mobileIdentities('', 'user@company.test'), ['user@company.test']);
  assert.deepEqual(mobileIdentities(null, null), []);
});

test('mobile worklist deduplicates overlap across groups', () => {
  const rows = mergeMobileWorklist([
    [{ id: 'A', dateIn: '2026-11-28T00:00:00Z' }],
    [{ id: 'A', dateIn: '2026-11-28T00:00:00Z' }, { id: 'B', dateIn: '2026-11-29T00:00:00Z' }]
  ]);
  assert.deepEqual(rows.map(r => r.id), ['B', 'A']);
});

test('mobile worklist handles empty groups and missing date fields', () => {
  assert.deepEqual(mergeMobileWorklist([null, [], [{ id: 2 }]]).map(r => r.id), [2]);
});
