import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPAIR_ARCHIVE_SCHEMA, REPAIR_ARCHIVE_PAGE_SIZE, REPAIR_ARCHIVE_MAX_DOCUMENTS,
  assertRepairArchiveBudget, createRepairArchive, parseRepairArchive, archiveAgeMinutes
} from '../src/repairArchiveUtils.js';

const rows = [{id:'001',status:'Ingresso',dateIn:'2026-11-28T10:00:00.000Z'},
              {id:'002',status:'Riparato',dateOut:'2026-11-28T16:00:00.000Z'}];

test('archive fetch pages capped at 200 and total at 6000', () => {
  assert.equal(REPAIR_ARCHIVE_PAGE_SIZE,200);
  assert.equal(REPAIR_ARCHIVE_MAX_DOCUMENTS,6000);
  assert.equal(assertRepairArchiveBudget(0),0);
  assert.equal(assertRepairArchiveBudget(6000),6000);
  assert.throws(()=>assertRepairArchiveBudget(6001), /limite di sicurezza/);
  assert.throws(()=>assertRepairArchiveBudget(-1), /non valido/);
});

test('archive roundtrip preserves complete records and timestamp', () => {
  const date='2026-11-28T20:00:00.000Z';
  const archive=createRepairArchive(rows,2,date);
  assert.equal(archive.schema,REPAIR_ARCHIVE_SCHEMA);
  assert.deepEqual(parseRepairArchive(JSON.stringify(archive)).repairs,rows);
});

test('archive rejects partial, duplicated, invalid and forged counts', () => {
  assert.throws(()=>createRepairArchive(rows,3), /non completo/);
  const valid=createRepairArchive(rows,2,'2026-11-28T20:00:00Z');
  assert.throws(()=>parseRepairArchive({...valid,recordCount:3}),/incompleto/);
  assert.throws(()=>parseRepairArchive({...valid,repairs:[rows[0],rows[0]]}),/duplicati/);
  assert.throws(()=>parseRepairArchive('{broken'),SyntaxError);
  assert.throws(()=>parseRepairArchive({schema:'other',repairs:rows}),/non valido/);
});

test('archive age blocks stale report snapshots', () => {
  const archive=createRepairArchive(rows,2,'2026-11-28T20:00:00Z');
  assert.equal(archiveAgeMinutes(archive,new Date('2026-11-28T20:06:00Z')),6);
  assert.equal(archiveAgeMinutes(archive,new Date('2026-11-29T20:06:00Z')),1446);
  assert.equal(archiveAgeMinutes(archive,new Date('2026-11-28T19:58:00Z')),Infinity);
});
