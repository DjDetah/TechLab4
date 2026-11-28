import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalTag, legacyTagVariants, matchTagCaseInsensitive, uniqueRepairsById
} from '../src/repairQueryHelpers.js';

test('normalizes TAGs without modifying source values', () => {
  assert.equal(canonicalTag(' az-123 '), 'AZ-123');
  assert.equal(canonicalTag(undefined), '');
});

test('queries bounded legacy spelling variants with no duplicates', () => {
  assert.deepEqual(legacyTagVariants(' aBc '), ['aBc', 'ABC', 'abc']);
  assert.deepEqual(legacyTagVariants('ABC'), ['ABC', 'abc']);
  assert.deepEqual(legacyTagVariants(' '), []);
});

test('matches legacy records ignoring casing', () => {
  assert.equal(matchTagCaseInsensitive({tag:'abc'}, 'ABC'), true);
  assert.equal(matchTagCaseInsensitive({tag:'xyz'}, 'ABC'), false);
  assert.equal(matchTagCaseInsensitive({}, ''), true);
});

test('de-duplicates indexed and legacy query matches by Firestore ID', () => {
  const same={id:'r1',tag:'abc'};
  const rows=uniqueRepairsById([same,{id:'r2',tag:'ABC'},{id:'r1',tag:'Abc'},null]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(x=>x.id==='r1').tag,'Abc');
});
