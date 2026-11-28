import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPAIR_PAGE_SIZE, normalizedPageSize, repairQueryPlan, localDayWindow, pageLabel
} from '../src/repairPagingUtils.js';

test('bounded pages use 25 documents by default and never exceed 50',()=>{
  assert.equal(REPAIR_PAGE_SIZE,25);
  assert.equal(normalizedPageSize(0),25);
  assert.equal(normalizedPageSize(-1),25);
  assert.equal(normalizedPageSize(9999),50);
  assert.equal(normalizedPageSize(30),30);
  assert.equal(normalizedPageSize(12.5),25);
});

test('server filters map to exact database fields',()=>{
  assert.deepEqual(repairQueryPlan(null), {filter:'all',sortField:'dateIn',orderDirection:'desc'});
  assert.deepEqual(repairQueryPlan('Attesa Parti'),{
    filter:'status',status:'Attesa Parti',sortField:'dateIn',orderDirection:'desc'
  });
  assert.deepEqual(repairQueryPlan('URGENT'),{
    filter:'urgent',sortField:'dateIn',orderDirection:'desc'
  });
  assert.deepEqual(repairQueryPlan('TODAY','asc'),{
    filter:'today',sortField:'dateOut',orderDirection:'asc'
  });
  assert.equal(repairQueryPlan(null,'bad').orderDirection,'desc');
});

test('local midnight bounds span consecutive calendar dates',()=>{
  const {start,end}=localDayWindow(new Date(2026,10,28,23,50));
  assert.equal(start.getHours(),0);
  assert.equal(start.getDate(),28);
  assert.equal(end.getDate(),29);
  assert.equal(end.getHours(),0);
  assert.throws(()=>localDayWindow('not a date'), TypeError);
});

test('page labels do not claim global totals',()=>{
  assert.equal(pageLabel({page:1,shown:25,hasNext:true}),
    'Pagina 1 · 25 righe caricate · altre disponibili');
  assert.equal(pageLabel({page:3,shown:4,hasNext:false}),
    'Pagina 3 · 4 righe caricate');
  assert.throws(()=>pageLabel({page:0,shown:0,hasNext:false}), TypeError);
});
