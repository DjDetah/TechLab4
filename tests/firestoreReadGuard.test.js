import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
function between(start, end) {
  const first=source.indexOf(start);
  assert.ok(first>=0, 'Missing section: '+start);
  const last=source.indexOf(end,first+start.length);
  assert.ok(last>first, 'Missing end section: '+end);
  return source.slice(first,last);
}

test('legacy full-collection getRepairs fails closed on Firebase',()=>{
  const body=between('  async getRepairs() {','  // The ONLY full repair archive path:');
  assert.match(body, /if \(this\.useFirebase\) throw new Error\(/);
  assert.doesNotMatch(body,/getDocs\(/);
});

test('complete archive is explicitly bounded and paginated by document ID',()=>{
  const body=between('  async exportRepairArchive(', '  // Paginazione sul server:');
  assert.match(body, /assertRepairArchiveBudget\(initial/);
  assert.match(body, /orderBy\(documentId\(\)\)/);
  assert.match(body, /firestoreLimit\(REPAIR_ARCHIVE_PAGE_SIZE\)/);
  assert.match(body, /shouldCancel\(\)/);
  assert.match(body, /getCountFromServer\(ref\)/);
});

test('active Mobile screen never calls full archive loader',()=>{
  const body=between('function MobileHome({ onSelectTicket })', '// NOTE: Requires');
  assert.doesNotMatch(body, /getRepairs\(/);
  assert.match(body,/getMobileWorklist\(/);
});

test('Analytics on Firebase only auto-loads aggregated counts',()=>{
  const body=between('function KPIView({ masterData })', '// --- FEATURES: MOBILE OPERATOR MODE');
  assert.match(body, /if \(!service\.useFirebase\)/);
  assert.match(body, /getRepairGlobalCounts\(\)/);
  assert.doesNotMatch(body,/service\.getRepairs\(\)\.then\(setRaw\)/);
  assert.match(body, /parseRepairArchive\(await file\.text\(\)\)/);
});

test('snapshot never fetches all Firestore repairs to compute metrics',()=>{
  const body=between('function SettingsView(', '// --- FEATURES: LEADERBOARD');
  // Main section boundaries vary. All active snapshot code should operate on a loaded archive.
  assert.match(body, /calculateDailyMetrics\(repairArchive\.repairs/);
  assert.doesNotMatch(body,/const data = await service\.getRepairs\(\)/);
});

test('Firebase bulk-delete reset is disabled by the service',()=>{
  const body=between('  async resetRepairDatabase() {','  // --- MAGLASER IMPORT');
  assert.match(body,/throw new Error\('Reset massivo Firebase sospeso/);
  assert.doesNotMatch(body,/getDocs\(/);
});
