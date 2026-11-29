import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeRepairArchive, TECHLAB_RAW_FORMAT } from '../src/repairRawExportAdapter.js';
import { createCompleteRepairsCsv, createCompleteTimelineCsv, countTimelineEvents } from '../src/repairExportUtils.js';

const entry=(status,date,note) => ({mapValue:{fields:{
  status:{stringValue:status},date:{timestampValue:date},
  note:{stringValue:note}
}}});
const raw={
  format:TECHLAB_RAW_FORMAT,
  meta:{scopeComplete:true,collection:'repairs',generatedUTC:'2026-11-28T13:48:25Z',documents:2,pages:1},
  documents:[
    {id:'A1',fields:{
      status:{stringValue:'Riparato'}, tag:{stringValue:'0173298'},
      dateIn:{timestampValue:'2026-11-28T07:00:00.123456Z'},
      timeline:{arrayValue:{values:[
        entry('Ingresso','2026-11-28T07:00:00.123456Z','Entrata'),
        entry('Ingresso','2026-11-28T07:01:00.123456Z','Duplicato storico'),
        entry('Riparato','2026-11-28T12:00:00.000000Z','Completato')
      ]}},
      photos:{arrayValue:{values:[{stringValue:'data:image/jpeg;base64,FAKE'}]}},
      staging:{mapValue:{fields:{os:{stringValue:'Windows'},completed:{booleanValue:true}}}}
    }},
    {id:'A2',fields:{status:{stringValue:'Annullato'},timeline:{arrayValue:{}}}}
  ]
};

test('verified RAW structure is normalized with all original work items and history',()=>{
  const before=JSON.stringify(raw);
  const archive=normalizeRepairArchive(raw);
  assert.equal(archive.recordCount,2);
  assert.equal(archive.generatedAt,'2026-11-28T13:48:25Z');
  assert.equal(countTimelineEvents(archive),3);
  assert.equal(archive.repairs[0].dateIn,'2026-11-28T07:00:00.123456Z');
  assert.equal(archive.repairs[0].staging.os,'Windows');
  assert.equal(archive.repairs[0].photos[0],'data:image/jpeg;base64,FAKE');
  assert.equal(JSON.stringify(raw),before);
});

test('RAW full CSV retains repeated events and all statuses',()=>{
  const archive=normalizeRepairArchive(JSON.stringify(raw));
  assert.ok(createCompleteRepairsCsv(archive).includes('"Annullato"'));
  const csv=createCompleteTimelineCsv(archive);
  assert.ok(csv.includes('"A1";"2";"Ingresso"'));
  assert.ok(csv.includes('Duplicato storico'));
  assert.ok(!csv.includes('data:image/jpeg'));
});

test('incomplete raw exports or forged counts cannot be accepted',()=>{
  assert.throws(()=>normalizeRepairArchive({...raw,meta:{...raw.meta,scopeComplete:false}}),/non completo/);
  assert.throws(()=>normalizeRepairArchive({...raw,meta:{...raw.meta,documents:1}}),/non completo/);
  assert.throws(()=>normalizeRepairArchive({...raw,documents:[raw.documents[0],raw.documents[0]]}),/duplicati/);
});

test('unknown typed Firestore data or malformed arrays are rejected',()=>{
  const bad={...raw,documents:[{...raw.documents[0],fields:{...raw.documents[0].fields,bad:{unknownValue:1}}},raw.documents[1]]};
  assert.throws(()=>normalizeRepairArchive(bad),/non riconosciuto/);
  const missing={...raw,documents:[{...raw.documents[0],fields:{...raw.documents[0].fields,timeline:{arrayValue:{values:{}}}}},raw.documents[1]]};
  assert.throws(()=>normalizeRepairArchive(missing),/non valido/);
});

test('V1 normalized JSON remains supported without requery',()=>{
  const first=normalizeRepairArchive(raw);
  assert.deepEqual(normalizeRepairArchive(JSON.stringify(first)),first);
});

test('all three file importers accept yesterday RAW format',()=>{
  const source=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
  assert.equal((source.match(/normalizeRepairArchive\(await file\.text\(\)\)/g)||[]).length,3);
});
