import test from 'node:test';
import assert from 'node:assert/strict';
import {monthKey,parseMonthGrid,searchMonths} from '../src/sotobori-calendar.mjs';

function calendar(statuses={}) {
  const rows=[['日','月','火','水','木','金','土']];
  let day=-1;
  for(let w=0;w<5;w++){
    const dates=[],states=[];
    for(let col=0;col<7;col++,day++){
      dates.push(day>=1&&day<=31?String(day):'');
      states.push(day>=1&&day<=31?(statuses[day]??'×'):'');
    }
    rows.push(dates,states);
  }
  return rows;
}
test('month header uses Japanese era and handles year rollover',()=>{
  assert.equal(monthKey('令和 8年12月'),'2026-12');
  assert.equal(monthKey('令和 9年1月'),'2027-01');
  assert.deepEqual(searchMonths('2026-12-15'),['2026-12','2027-01','2027-02']);
  assert.throws(()=>monthKey('予約カレンダー'));
});
test('only circle and triangle are candidates, not lotteries or closures',()=>{
  const grid=calendar({15:'○',16:'△',17:'抽選',18:'確認中',19:'休館',20:'-',21:'開放',22:'保守',14:'○'});
  const result=parseMonthGrid(grid,'2026-12','2026-12-15','2027-02-15');
  assert.deepEqual(result.candidates.map(x=>x.date),['2026-12-15','2026-12-16']);
  assert.equal(result.days.length,17);
});
test('unknown or incomplete grids cannot be reported as empty',()=>{
  assert.throws(()=>parseMonthGrid(calendar({15:'?'}),'2026-12','2026-12-15','2027-02-15'));
  assert.throws(()=>parseMonthGrid(calendar().slice(0,-2),'2026-12','2026-12-15','2027-02-15'));
});

test('closed lotteries do not hide other first-come candidates',()=>{
  const dates=calendar({15:'抽選（締切）',16:'抽選(締切)',17:'○'});
  const result=parseMonthGrid(dates,'2026-12','2026-12-15','2027-02-15');
  assert.deepEqual(result.candidates.map(c=>c.date),['2026-12-17']);
  assert.throws(()=>parseMonthGrid(calendar({15:'抽選（不明）'}),'2026-12','2026-12-15','2027-02-15'));
});
