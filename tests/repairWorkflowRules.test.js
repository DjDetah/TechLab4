import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertStatusTransition, getProcessDateFields, evaluateIdentityCollision,
  computeReadyAssets, calculateRepairDurations
} from '../src/repairWorkflowRules.js';

test('DR-01/03: initial start does not create resume and keeps existing dateStart', () => {
  assert.deepEqual(getProcessDateFields({status:'Diagnosi'}, 'In Lavorazione'), ['dateStart']);
  assert.deepEqual(getProcessDateFields({status:'Diagnosi',dateStart:'2026-11-01'}, 'In Lavorazione'), []);
  for(const prev of ['Attesa Parti','Rientro RMA','Staging']) {
    assert.deepEqual(getProcessDateFields({status:prev,dateStart:'2026-11-01'},'In Lavorazione'),['dateResume']);
  }
});
test('DR-04/05/06: completion and repeated transitions update only their process date',()=>{
  assert.deepEqual(getProcessDateFields({status:'In Lavorazione'},'Riparato'),['dateOut']);
  assert.deepEqual(getProcessDateFields({status:'Staging'},'Riparato'),['dateOut']);
  assert.deepEqual(getProcessDateFields({status:'In Lavorazione'},'Attesa Parti'),['datePartsMissing']);
  assert.deepEqual(getProcessDateFields({status:'In RMA'},'Rientro RMA'),['dateRmaReturn']);
});
test('DR-07/08/09/10: no-op and terminal states reject reopening or shipping transition',()=>{
  assert.equal(assertStatusTransition({status:'In Lavorazione'},'In Lavorazione'), false);
  assert.throws(()=>assertStatusTransition({status:'Riparato'},'In Lavorazione'),/conclusa/);
  assert.throws(()=>assertStatusTransition({status:'In Lavorazione'},'Spedito'),/evento logistico/);
  assert.throws(()=>assertStatusTransition({status:'Ingresso'},'Annullato'),/motivazione/);
  assert.equal(assertStatusTransition({status:'Ingresso'},'Annullato','Doppione'),true);
  assert.throws(()=>assertStatusTransition({status:'Spedito'},'In Lavorazione'),/conclusa/);
});
test('DR-11/12: count ready assets uniquely, exclude shipped and new active episodes',()=>{
  const rows=[
    {id:'a',tag:'X001',status:'Riparato',dateIn:'2026-01-01'},
    {id:'b',tag:' x001 ',status:'Riparato',dateIn:'2026-02-01'},
    {id:'c',tag:'Y001',status:'Riparato',dateIn:'2026-01-01',dateShipped:'2026-01-02'},
    {id:'d',tag:'Z001',status:'Riparato',dateIn:'2026-01-01'},
    {id:'e',tag:'z001',status:'Diagnosi',dateIn:'2026-02-01'},
    {id:'f',tag:'LEG',status:'Spedito',dateIn:'2025-01-01'}
  ];
  assert.deepEqual(computeReadyAssets(rows).map(x=>x.tag),['X001']);
});
test('DR-13/14/15: detect active TAG and serial conflicts, preserve history',()=>{
  const r=evaluateIdentityCollision({
    tag:'A123',serial:'SN-NEW',
    tagMatches:[{tag:'a123',serial:'SN-OLD',status:'Riparato'}],
    serialMatches:[{tag:'B789',serial:'SN-NEW',status:'In Lavorazione'}]
  });
  assert.equal(r.activeTag,null);
  assert.equal(r.activeSerial.tag,'B789');
  assert.equal(r.requiresReason,true);
  assert.equal(r.serialDiscordance.serial,'SN-OLD');
});
test('DR-16/17: strict calendar-hour segmentation and rejection of duplicate legacy events',()=>{
  const t='2026-11-01T00:00:00.000Z';
  const timeline=[
    {status:'Diagnosi',date:'2026-11-01T02:00:00.000Z'},
    {status:'In Lavorazione',date:'2026-11-01T04:00:00.000Z'},
    {status:'Attesa Parti',date:'2026-11-01T07:00:00.000Z'},
    {status:'In Lavorazione',date:'2026-11-01T12:00:00.000Z'},
    {status:'Riparato',date:'2026-11-01T14:00:00.000Z'}
  ];
  const result=calculateRepairDurations({dateIn:t,dateOut:'2026-11-01T14:00:00.000Z',status:'Riparato',timeline});
  assert.equal(result.valid,true);
  assert.equal(result.totalHours,14);
  assert.equal(result.operationalHours,7);
  assert.equal(result.waitingPartsHours,5);
  assert.equal(result.otherHours,2);
  assert.equal(result.reconciliationGapHours,0);
  assert.equal(calculateRepairDurations({dateIn:t,dateOut:'2026-11-01T14:00:00.000Z',status:'Riparato',timeline:[timeline[0],timeline[0],...timeline.slice(1)]}).valid,false);
});
