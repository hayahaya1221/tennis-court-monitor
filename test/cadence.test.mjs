import test from 'node:test';
import assert from 'node:assert/strict';
import {planScan,mergeSeen,scanThrough} from '../src/cadence.mjs';
import {novelSlots} from '../src/slots.mjs';

test('delayed triggers scan the full window, clustered triggers are coalesced',()=>{
  const t=Date.UTC(2026,11,29), minute=60000;
  assert.equal(planScan(undefined,t),'full');
  const last={startedAt:t,finishedAt:t+24*minute,fullStartedAt:t};
  assert.equal(planScan(last,t+27*minute),'skip');
  assert.equal(planScan(last,t+30*minute),'near');
  assert.equal(planScan(last,t+7*60*minute),'full');
  assert.equal(planScan({...last,startedAt:t+30*minute,finishedAt:t+35*minute},t+60*minute),'full');
});
test('a slow full scan cannot be followed by an immediate second visit',()=>{
  assert.equal(planScan({startedAt:0,finishedAt:39*60000},40*60000),'skip');
});
test('short checks cover 14 dates across months, full checks include the two-month endpoint',()=>{
  assert.equal(scanThrough('2026-12-29','near'),'2027-01-11');
  assert.equal(scanThrough('2026-12-29','full'),'2027-02-28');
  assert.throws(()=>scanThrough('2026-12-29','other'));
});
test('a short check retains distant keys but allows a disappeared nearby slot to reappear',()=>{
  const far='bunkyo|2027-02-20|18-21|第３コート';
  const near='bunkyo|2027-01-02|18-21|第３コート';
  const seen=mergeSeen([near,far],[],'2026-12-29','2027-01-11');
  assert.deepEqual(seen,[far]);
  const slots=['2027-01-02','2027-02-20'].map(date=>({site:'bunkyo',date,from:18,to:21,courts:['第３コート']}));
  assert.deepEqual(novelSlots(slots,seen),[slots[0]]);
  assert.deepEqual(mergeSeen(seen,[near],'2026-12-29','2027-01-11'),[near,far]);
  assert.deepEqual(mergeSeen([near,far],[],'2026-12-29','2027-02-28'),[]);
});
