import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRepairFieldPatch } from '../src/repairFieldUpdates.js';

test('TAG edit also normalizes TAG but leaves workflow fields untouched',()=>{
  const patch=buildRepairFieldPatch({tag:' abC-123 ',techNotes:'Nota'});
  assert.equal(patch.tag,' abC-123 ');
  assert.equal(patch.tagNormalized,'ABC-123');
  assert.equal(patch.techNotes,'Nota');
  assert.equal(patch.status,undefined);
  assert.equal(patch.timeline,undefined);
  assert.equal(patch.dateOut,undefined);
});

test('serial edit keeps operational dates untouched',()=>{
  const patch=buildRepairFieldPatch({serial:' sn-123 '});
  assert.equal(patch.serialNormalized,'SN-123');
  assert.equal(patch.dateStart,undefined);
  assert.equal(patch.dateResume,undefined);
});

test('existing notes, flags, template, parts remain ordinary edits',()=>{
  const patch=buildRepairFieldPatch({
    techNotes:'Nota tecnico',priorityClaim:true,template:false,replacedParts:['Batteria']
  });
  assert.equal(Object.keys(patch).length,4);
  assert.deepEqual(patch.replacedParts,['Batteria']);
});

test('status, timeline and every historical date cannot enter a metadata edit',()=>{
  for(const field of ['status','timeline','dateIn','dateOut','dateStart','dateResume','datePartsMissing','dateRmaReturn','lastUpdate']){
    assert.throws(()=>buildRepairFieldPatch({[field]:'x'}),/non modificabile/);
  }
  assert.throws(()=>buildRepairFieldPatch(null),TypeError);
  assert.throws(()=>buildRepairFieldPatch([]),TypeError);
  assert.throws(()=>buildRepairFieldPatch({}),/Nessun campo/);
});

test('UI metadata buttons use updateRepairFields and status transitions still use updateStatus',()=>{
  const source=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/service\.updateStatus\(repair\.id,\s*repair\.status,/);
  assert.match(source,/await service\.updateRepairFields\(repair\.id, \{ techNotes \}\)/);
  assert.match(source,/await service\.updateStatus\(repair\.id, newStatus, extra\)/);
});


test('reassignment remains metadata and cannot rewrite workflow dates',()=>{
  const patch=buildRepairFieldPatch({
    assignedTo:'Tecnico B',
    assignmentHistory:[{assignedTo:'Tecnico B',date:'2026-11-29T00:00:00Z',by:'manager'}]
  });
  assert.equal(patch.assignedTo,'Tecnico B');
  assert.equal(patch.assignmentHistory.length,1);
  for(const field of ['status','timeline','dateStart','dateResume','dateOut','datePartsMissing','dateRmaReturn']) {
    assert.equal(patch[field],undefined);
  }
});

test('reassignment and same-status buttons cannot generate new timeline entries',()=>{
  const source=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/handleStatusUpdate\(repair\.status,/);
  assert.match(source,/await service\.updateRepairFields\(repair\.id, \{\s*assignedTo:/);
  assert.match(source,/if \(newStatus === repair\.status\) return;/);
});
