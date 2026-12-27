import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDailyGrid} from '../src/sotobori.mjs';
import {sotoboriNotifications,formatNotice,novelSlots} from '../src/slots.mjs';

const c=(text,link=false)=>({text,link});
const grid=night=>[
  [c('8:00-10:00'),c('10:00-12:00'),c('12:00-14:00'),c('14:00-16:00')],
  [c('○',true),c('○',true),c('×'),c('×')],
  [c('16:00-18:00'),c('18:00-21:00'),c(''),c('')],
  [c('×'),night,c(''),c('')]
];
test('daytime availability does not trigger a night notification',()=>assert.equal(parseDailyGrid(grid(c('×'))),false));
test('only confirmed bookable night circle triggers a match',()=>{
  assert.equal(parseDailyGrid(grid(c('○',true))),true);
  assert.equal(parseDailyGrid(grid(c('抽選(3)',true))),false);
  assert.throws(()=>parseDailyGrid(grid(c('○'))));
  assert.throws(()=>parseDailyGrid(grid(c('?'))));
  assert.throws(()=>parseDailyGrid([]));
});
test('Sotobori notices are distinct from Bunkyo and contain correct URL',()=>{
  const slots=sotoboriNotifications([{date:'2026-12-18',court:'Aコート'}]);
  const notice=formatNotice(slots[0],'test');
  assert.match(notice,/外濠公園テニスコート/);
  assert.match(notice,/https:\/\/yoyaku-sotobori\.jp\/index\.php/);
  assert.equal(novelSlots(slots,['bunkyo|2026-12-18|18-21|Aコート']).length,1);
  assert.equal(novelSlots(slots,['sotobori|2026-12-18|18-21|Aコート']).length,0);
});

test('closed lottery is not a vacancy, unknown lottery labels still fail',()=>{
  for(const status of ['抽選（締切）','抽選(締切)']){
    assert.equal(parseDailyGrid(grid(c(status,true))),false);
  }
  assert.throws(()=>parseDailyGrid(grid(c('抽選（不明）'))));
});
