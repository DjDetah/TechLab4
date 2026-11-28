import test from 'node:test';
import assert from 'node:assert/strict';
import {
  METRICS_SCHEMA, romeDay, projectRepair, diffRepairProjection,
  planRepairReconciliation
} from '../src/repairMetricProjection.js';

const V1='2026-11-28T09:00:00.000000001Z';
const V2='2026-11-28T10:00:00.000000002Z';
const V3='2026-11-28T11:00:00.000000003Z';
const entering={status:'Ingresso',category:'PC PORTATILI',model:'ThinkPad T14',dateIn:'2026-11-28T09:00:00Z'};

test('Rome calendar day handles CET, CEST and DST transitions',()=>{
  assert.equal(romeDay('2026-11-28T23:30:00Z'),'2026-11-29');
  assert.equal(romeDay('2026-06-28T22:30:00Z'),'2026-06-29');
  assert.equal(romeDay('2026-10-25T01:30:00Z'),'2026-10-25');
  assert.equal(romeDay({seconds:Date.parse('2026-11-28T09:00:00Z')/1000}),'2026-11-28');
  assert.equal(romeDay('not-a-date'),null);
});

test('projection provides totals, old/new backlog, dimensions and entry event',()=>{
  const p=projectRepair(entering);
  assert.equal(p.total,1);
  assert.equal(p['status|Ingresso'],1);
  assert.equal(p['category|PC%20PORTATILI'],1);
  assert.equal(p['model|ThinkPad%20T14'],1);
  assert.equal(p['backlog|legacy'],1);
  assert.equal(p['backlog|operational'],1);
  assert.equal(p['day|2026-11-28|entered'],1);
  assert.equal(p['month|2026-11|entered'],1);
  assert.equal(p['day|2026-11-28|completed'],undefined);
  assert.equal(JSON.stringify(p).includes('0173298'),false);
});

test('a status transition never double-counts the original arrival',()=>{
  const from=projectRepair(entering);
  const to=projectRepair({...entering,status:'In Lavorazione'});
  const diff=diffRepairProjection(from,to);
  assert.equal(diff['status|Ingresso'],-1);
  assert.equal(diff['status|In%20Lavorazione'],1);
  assert.equal(diff['day|2026-11-28|entered'],undefined);
  assert.equal(diff.total,undefined);
});

test('completed work contributes to daily volume and monthly finite average',()=>{
  const completed={...entering,status:'Riparato',dateOut:'2026-11-29T10:00:00Z'};
  const p=projectRepair(completed);
  assert.equal(p['day|2026-11-29|completed'],1);
  assert.equal(p['day|2026-11-29|completedCategory|PC%20PORTATILI'],1);
  assert.equal(p['month|2026-11|completedDurationCount'],1);
  assert.equal(p['month|2026-11|completedDurationMs'],25*60*60*1000);
  assert.equal(p['backlog|legacy'],undefined);
  assert.equal(p['backlog|operational'],undefined);
});

test('changing a completion date reverses the old day and adds the new one',()=>{
  const before={...entering,status:'Riparato',dateOut:'2026-11-29T10:00:00Z'};
  const after={...before,dateOut:'2026-11-30T10:00:00Z'};
  const delta=diffRepairProjection(projectRepair(before),projectRepair(after));
  assert.equal(delta['day|2026-11-29|completed'],-1);
  assert.equal(delta['day|2026-11-30|completed'],1);
  assert.equal(delta['month|2026-11|completedDurationMs'],24*60*60*1000);
});

test('missing dates or unsupported statuses are flagged, not fabricated',()=>{
  const a=projectRepair({status:'Riparato',dateIn:'oops',dateOut:null});
  assert.equal(a['quality|missing-date-in'],1);
  assert.equal(a['quality|completed-without-date-out'],1);
  const b=projectRepair({status:'Una Categoria Nuova',dateIn:null});
  assert.equal(b['quality|unknown-status'],1);
  assert.equal(b['backlog|operational'],undefined);
});

test('new records apply once, duplicate trigger is ignored',()=>{
  const first=planRepairReconciliation(null,entering,V1);
  assert.equal(first.action,'apply');
  assert.equal(first.nextLedger.schema,METRICS_SCHEMA);
  assert.equal(first.delta.total,1);
  const retry=planRepairReconciliation(first.nextLedger,entering,V1);
  assert.equal(retry.action,'duplicate');
  assert.deepEqual(retry.delta,{});
});

test('out-of-order stale event cannot reverse more recent state',()=>{
  const latest=planRepairReconciliation(null,{...entering,status:'Riparato',dateOut:'2026-11-28T10:00:00Z'},V3);
  const stale=planRepairReconciliation(latest.nextLedger,entering,V2);
  assert.equal(stale.action,'stale');
  assert.deepEqual(stale.nextLedger,latest.nextLedger);
});

test('deletion reverses all prior metric contributions, repeated deletion does not',()=>{
  const original=planRepairReconciliation(null,entering,V1);
  const deleted=planRepairReconciliation(original.nextLedger,null,V2);
  assert.equal(deleted.action,'apply');
  assert.equal(deleted.delta.total,-1);
  assert.equal(deleted.delta['day|2026-11-28|entered'],-1);
  assert.deepEqual(deleted.nextLedger.projection,{});
  assert.equal(planRepairReconciliation(deleted.nextLedger,null,V2).action,'duplicate');
});

test('same-version conflicting data is rejected instead of applied twice',()=>{
  const original=planRepairReconciliation(null,entering,V1);
  assert.throws(()=>planRepairReconciliation(original.nextLedger,{...entering,status:'Riparato'},V1),/consistenza/);
  assert.throws(()=>planRepairReconciliation(original.nextLedger,entering,'2026-11-28T09:00:00Z'),/updateTime/);
});

test('returned and cancelled excluded from operational backlog',()=>{
  for(const status of ['Reso','Annullato']){
    let p=projectRepair({...entering,status});
    assert.equal(p['backlog|operational'],undefined);
    assert.equal(p['day|2026-11-28|completed'],undefined);
  }
  for(const status of ['Diagnosi','In RMA','Rientro RMA']){
    let p=projectRepair({...entering,status});
    assert.equal(p['backlog|operational'],1);
    assert.equal(p['backlog|legacy'],undefined);
  }
});
