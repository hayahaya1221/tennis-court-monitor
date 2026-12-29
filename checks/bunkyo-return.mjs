// Run with "node checks/bunkyo-return.mjs" after installing Playwright Chromium.
// Every request is fulfilled in memory. No reservation site or LINE access.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {scanSite} from '../src/sites.mjs';
import {addDays} from '../src/slots.mjs';

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH});
const calendar='/user/AvailabilityCheckApplySelectDays';
const times='/user/AvailabilityCheckApplySelectTime';
const facility='/user/AvailabilityCheckApplySelectFacility';
const from='2026-12-28';
const court='第１コート平日';

function table(start,stale,length=30){
  const dates=Array.from({length},(_,i)=>addDays(start,i));
  const headers=dates.map(d=>'<th>'+d.slice(5).replace('-','/')+'</th>').join('');
  const cells=dates.map(d=>d<=addDays(from,1)
    ? '<td><label class="some '+(stale?'active':'')+'" onchange="this.classList.toggle(\'active\')"><input type="checkbox"></label></td>'
    : '<td>×</td>').join('');
  return '<table><caption>'+start.split('-').map(Number).join('/')+'</caption>'+
    '<thead><tr><th></th><th></th>'+headers+'</tr></thead>'+
    '<tbody><tr><td>'+court+'</td><td></td>'+cells+'</tr></tbody></table>';
}

async function simulate(incomplete,sticky=false,near=false){
  let pages=0;
  const visits=[];
  const adapter={newPage:async opts=>{
    const page=await browser.newPage(opts);
    const id=++pages;
    let returned=false;
    await page.route('**/*',async route=>{
      const path=new URL(route.request().url()).pathname;
      let html;
      if(path==='/user/Home'){
        html=`<div id="divSearch"><button role="tab">施設名から探す</button><input>
          <button onclick="location.href='${facility}'">検索</button></div>`;
      }else if(path===facility){
        html=`<label class="custom-control-label">竹早テニスコート（土日祝）</label>
          <label class="custom-control-label">竹早テニスコート（平日）</label>
          <button onclick="location.href='${calendar}'">次へ進む</button>`;
      }else if(path===calendar){
        // A seven-day initial grid followed by month grids must cover all 63 days.
        const ranges=Object.fromEntries([0,1,7,37].map(n=>[
          addDays(from,n),table(addDays(from,n),sticky&&returned,n===0?7:30)
        ]));
        html=`<body class="loading-indicator"><button>1ヶ月</button>
          <input id="SearchCondition_StartDate">
          <button onclick="grid.innerHTML=ranges[SearchCondition_StartDate.value]">表示</button>
          <div id="grid">${table(from,returned)}</div>
          <button onclick="location.href='${times}'">次へ進む</button>
          <script>const ranges=${JSON.stringify(ranges)};
          setTimeout(()=>document.body.className='',150);
          </script></body>`;
      }else if(path===times){
        visits.push(id);
        returned=true;
        html=`<div class="events-group"><div class="room-name">${incomplete?'不明':court}</div>
          <div class="btn-group-toggle vacant"><label><span>Ｆ</span><input type="checkbox"></label></div>
          </div><button onclick="location.href='${calendar}'">前に戻る</button>`;
      }else return route.abort();
      await route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html>'+html});
    });
    return page;
  }};
  const result=await scanSite(adapter,'bunkyo',from,{delayMs:0,until:near?addDays(from,13):undefined});
  assert.deepEqual(visits,sticky?[1,2]:[1,1]);
  assert.deepEqual(result.raw,[{date:from,court:'第１コート'},{date:addDays(from,1),court:'第１コート'}]);
  assert.equal(result.daysInspected,near?14:63);
}
try{
  await simulate(false);
  await simulate(false,true);
  await simulate(false,false,true);
  await assert.rejects(simulate(true),/時間帯画面に対象コートがありません/);
  console.log('Bunkyo return and incomplete-grid checks passed.');
}finally{await browser.close();}
