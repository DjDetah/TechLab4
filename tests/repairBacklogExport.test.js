import test from 'node:test';
import assert from 'node:assert/strict';
import { createRepairArchive } from '../src/repairArchiveUtils.js';
import { selectTotalBacklog, createTotalBacklogCsv } from '../src/repairBacklogExport.js';

const generatedAt = '2026-12-11T09:00:00.000Z';
const makeArchive = rows => createRepairArchive(rows.map((status, i) => ({
  id: 'rep-' + (i + 1), status, tag: 'TAG' + (i + 1),
  serial: 'SN' + (i + 1), category: 'PC PORTATILI', dateIn: '2026-12-10T09:00:00Z'
})), rows.length, generatedAt);

test('all seven known open statuses appear in total backlog, independent of dashboard paging', () => {
  const statuses = ['Ingresso','Diagnosi','In Lavorazione','Attesa Parti','In RMA','Rientro RMA','Staging'];
  const selected = selectTotalBacklog(makeArchive([...statuses,'Riparato','Spedito','Reso','Annullato']));
  assert.equal(selected.sourceRecordCount, 11);
  assert.equal(selected.backlogRecordCount, 7);
  assert.deepEqual(selected.archive.repairs.map(r => r.status), statuses);
  assert.equal(selected.archive.generatedAt, generatedAt);
  assert.deepEqual(selected.unknownStatuses, []);
});

test('unknown or missing statuses stay visible and are flagged for data quality', () => {
  const selected = selectTotalBacklog(makeArchive(['In Lavorazione','Anomalo',null]));
  assert.equal(selected.backlogRecordCount, 3);
  assert.deepEqual(selected.unknownStatuses, ['(stato assente)','Anomalo']);
});

test('CSV contains all active rows and no closed rows, with timestamp preserved', () => {
  const {csv,backlogRecordCount,archive} = createTotalBacklogCsv(makeArchive(['Diagnosi','Riparato','In RMA','Annullato']));
  assert.equal(backlogRecordCount,2);
  assert.equal(archive.generatedAt,generatedAt);
  assert.match(csv,/rep-1/);
  assert.match(csv,/rep-3/);
  assert.doesNotMatch(csv,/rep-2/);
  assert.doesNotMatch(csv,/rep-4/);
  assert.ok(csv.startsWith('\uFEFF'));
});

test('CSV does not execute formula-like data in Excel', () => {
  const archive = createRepairArchive([{id:'r1',status:'Diagnosi',tag:'=2+2',serial:'@SUM(A1:A2)',dateIn:generatedAt}],1,generatedAt);
  const {csv} = createTotalBacklogCsv(archive);
  assert.match(csv,/"'=2\+2"/);
  assert.match(csv,/"'@SUM\(A1:A2\)"/);
});
