import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRepairArchive } from '../src/repairArchiveUtils.js';
import { createCompleteRepairsCsv, createCompleteTimelineCsv, countTimelineEvents } from '../src/repairExportUtils.js';

const repairs = [
  {id:'A-001',tag:'0173298',category:'PC PORTATILI',status:'Riparato',
   dateIn:'2026-11-28T08:01:02.000Z',dateOut:'2026-11-28T11:03:07.000Z',
   techNotes:'Test; "quote"\nseconda riga',replacedParts:['Batteria'],photos:['data:image/jpeg;base64,FAKE'],
   assignmentHistory:[{assignedTo:'Mario',date:'2026-11-28T09:00:00.000Z'}],
   timeline:[
     {status:'Ingresso',date:'2026-11-28T08:01:02.000Z'},
     {status:'In Lavorazione',date:'2026-11-28T09:00:00.000Z',note:'Avvio'},
     {status:'In Lavorazione',date:'2026-11-28T09:01:00.000Z',note:'Ripetizione originale'},
     {status:'Riparato',date:'2026-11-28T11:03:07.000Z'}]},
  {id:'A-002',status:'Annullato',timeline:[]},
  {id:'A-003',status:'Reso',timeline:[{status:'Reso',date:'2026-11-27T13:00:00.000Z'}]},
  {id:'A-004',status:'Stato legacy non previsto',timeline:[{status:'Custom',date:'2026-11-26T10:00:00.000Z'}]}
];
const archive=createRepairArchive(repairs,4,'2026-11-28T21:00:00.000Z');

test('complete repair CSV includes every state, including annulled and unknown',()=>{
  const csv=createCompleteRepairsCsv(archive);
  for(const record of repairs) assert.ok(csv.includes('"'+record.id+'"'));
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"Stato legacy non previsto"'));
  assert.ok(csv.includes('"2026-11-28T08:01:02.000Z"'));
});

test('CSV preserves delimiters, quotes, multiline technical notes',()=>{
  const csv=createCompleteRepairsCsv(archive);
  assert.ok(csv.includes('"Test; ""quote""\nseconda riga"'));
});

test('timeline CSV keeps all six events, including repeated consecutive statuses',()=>{
  const csv=createCompleteTimelineCsv(archive);
  assert.equal(countTimelineEvents(archive),6);
  assert.equal(csv.split('\r\n').length,8);
  assert.ok(csv.includes('"A-001";"2";"In Lavorazione"'));
  assert.ok(csv.includes('"A-001";"3";"In Lavorazione"'));
  assert.ok(csv.includes('Ripetizione originale'));
});

test('complete timeline CSV retains event details JSON and UTC timestamp',()=>{
  const csv=createCompleteTimelineCsv(archive);
  assert.ok(csv.includes('""note"":""Avvio""'));
  assert.ok(csv.includes('"2026-11-28T11:03:07.000Z"'));
});

test('photos stay in master JSON but are never included in CSV',()=>{
  assert.equal(archive.repairs[0].photos[0],'data:image/jpeg;base64,FAKE');
  assert.ok(!createCompleteRepairsCsv(archive).includes('data:image'));
  assert.ok(!createCompleteTimelineCsv(archive).includes('data:image'));
});

test('partial, duplicated, malformed timeline documents are rejected',()=>{
  assert.throws(()=>createCompleteRepairsCsv({...archive,recordCount:3}),/incompleto/);
  assert.throws(()=>createCompleteTimelineCsv({...archive,repairs:[repairs[0],repairs[0],repairs[2],repairs[3]]}),/duplicati/);
  assert.throws(()=>createCompleteTimelineCsv({...archive,repairs:[{...repairs[0],timeline:{}},...repairs.slice(1)]}),/Cronologia non valida/);
});

test('CSV download code has no data URI/encodeURI and retains page vs full labels',()=>{
  const source=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/data:text\/csv/);
  assert.doesNotMatch(source,/encodeURI\(csvContent\)/);
  assert.match(source,/createCompleteRepairsCsv\(repairArchive\)/);
  assert.match(source,/createCompleteTimelineCsv\(repairArchive\)/);
  assert.match(source,/techlab_dashboard_pagina_.*pageNumber/);
  assert.match(source,/techlab_export_.*nowStr/);
});
