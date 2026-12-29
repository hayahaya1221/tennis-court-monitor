import {addMonths} from './slots.mjs';
import {SOTOBORI_URL,monthKey,parseMonthGrid,searchMonths} from './sotobori-calendar.mjs';

const COURTS=[
  {name:'Aコート',label:'Aコート（グラウンド側）'},
  {name:'Bコート',label:'Bコート（児童遊園側）'}
];
const WAIT=30000;
const NEGATIVE=/^(?:×|休館|保守|開放|確認中|-|抽選(?:[（(]\s*(?:\d+|締切)\s*[）)])?)$/;

export function parseDailyGrid(rows) {
  let result=null;
  for(let i=0;i<rows.length-1;i++){
    for(let col=0;col<rows[i].length;col++){
      const time=rows[i][col].text.normalize('NFKC').replace(/\s/g,'');
      if(time!=='18:00-21:00')continue;
      if(result!==null)throw Error('外濠公園: 夜間枠が重複しています');
      const cell=rows[i+1]?.[col];
      if(!cell)throw Error('外濠公園: 夜間枠の状態を取得できません');
      const status=cell.text.trim();
      if(status==='○'||status==='〇'){
        if(!cell.link)throw Error('外濠公園: 先着空きのリンクが確認できません');
        result=true;
      }else if(NEGATIVE.test(status))result=false;
      else throw Error('外濠公園: 未知の夜間枠状態: '+status);
    }
  }
  if(result===null)throw Error('外濠公園: 18:00-21:00の列が見つかりません');
  return result;
}

async function guard(page,heading,court=null){
  // Identify the heading using the visible text rather than a standalone DOM node.
  try {
    await page.waitForFunction(heading=>document.body?.innerText.split(/\n/).map(s=>s.trim()).filter(Boolean)[0]===heading,heading,{timeout:WAIT});
  } catch(error) {
    const first=(await page.locator('body').innerText().catch(()=>'' )).split(/\n/).map(s=>s.trim()).filter(Boolean)[0]||'(empty)';
    throw Error('外濠公園: 画面認識失敗: expected='+heading+' actual='+first.slice(0,80)+' path='+new URL(page.url()).pathname);
  }
  const body=await page.locator('body').innerText();
  if(new URL(page.url()).origin!==new URL(SOTOBORI_URL).origin||
    !((await page.title()).includes('外濠公園総合グラウンド予約システム'))||
    /CAPTCHA|認証に失敗|Verify you are human|Just a moment|アクセス制限/.test(body)||
    await page.locator('iframe[src*="challenges.cloudflare.com"]').count()){
    throw Error('外濠公園: 想定外の画面または認証画面');
  }
  if(court&&!body.includes(court.label))throw Error('外濠公園: 選択中のコートが一致しません');
  return body;
}

async function clickPublic(locator,page){
  if(await locator.count()!==1)throw Error('外濠公園: 公開照会リンクを一意に識別できません');
  await locator.click({timeout:WAIT});
  await page.waitForLoadState('domcontentloaded',{timeout:WAIT});
}

async function enterCourt(page,court){
  const response=await page.goto(SOTOBORI_URL,{waitUntil:'domcontentloaded',timeout:WAIT});
  if(!response?.ok())throw Error('外濠公園: HTTP '+response?.status());
  await guard(page,'トップメニュー');
  await clickPublic(page.getByAltText('空き状況の確認',{exact:true}),page);
  const heading=await page.waitForFunction(()=>{
    const first=document.body?.innerText.split(/\n/).map(s=>s.trim()).filter(Boolean)[0];
    return ['検索方法選択','室場選択'].includes(first)?first:false;
  },null,{timeout:WAIT}).then(h=>h.jsonValue()).catch(async()=>{
    const first=(await page.locator('body').innerText().catch(()=>'' )).split(/\n/).map(s=>s.trim()).filter(Boolean)[0]||'(empty)';
    throw Error('外濠公園: 検索開始画面が想定外: '+first.slice(0,80));
  });
  if(heading==='検索方法選択'){
    await guard(page,'検索方法選択');
    await clickPublic(page.getByAltText('施設で確認',{exact:true}),page);
  }
  await guard(page,'室場選択');
  await clickPublic(page.getByRole('link',{name:new RegExp(court.label.replace(/[（）]/g,'.'))}),page);
  await guard(page,'利用日選択',court);
}

async function monthGrid(page,court,expected,from,until){
  await guard(page,'利用日選択',court);
  const month=monthKey(await page.locator('.month-cal-head:visible').innerText({timeout:WAIT}));
  if(month!==expected)throw Error('外濠公園: 表示月の不一致: '+month+' / '+expected);
  const data=await page.evaluate(()=>{
    const tables=[...document.querySelectorAll('table')];
    const matches=tables.map((t,index)=>({index,rows:[...t.rows].map(r=>[...r.cells].map(c=>c.innerText.trim()))}))
      .filter(t=>t.rows[0]?.join('')==='日月火水木金土');
    return matches;
  });
  if(data.length!==1)throw Error('外濠公園: 月別表を一意に識別できません');
  return {...parseMonthGrid(data[0].rows,month,from,until),table:data[0].index};
}

async function daily(page,court,date){
  const body=await guard(page,'利用時間選択',court);
  const [y,m,d]=date.split('-').map(Number);
  const reiwa='令和'+String(y-2018)+'年'+m+'月'+d+'日';
  const gregorian=y+'年'+m+'月'+d+'日';
  const normalized=body.normalize('NFKC').replace(/\s/g,'');
  if(!normalized.includes(reiwa)&&!normalized.includes(gregorian))throw Error('外濠公園: 日別画面の日付が一致しません: '+date);
  const rows=await page.evaluate(()=>[...document.querySelectorAll('table')].flatMap(t=>{
    const grid=[...t.rows].map(r=>[...r.cells].map(c=>({text:c.innerText.trim(),link:!!c.querySelector('a[href*="op=daily"]')})));
    return grid.some(r=>r.some(c=>c.text.replace(/\s/g,'')==='18:00-21:00'))?grid:[];
  }));
  return parseDailyGrid(rows);
}

export async function scanSotobori(browser,from,{delayMs=1000,until=addMonths(from,2)}={}){
  const raw=[],days=new Set();
  const months=searchMonths(from).filter(month=>month<=until.slice(0,7));
  for(const court of COURTS){
    const page=await browser.newPage({locale:'ja-JP',timeZoneId:'Asia/Tokyo'});
    try{
      await enterCourt(page,court);
      for(const month of months){
        const current=monthKey(await page.locator('.month-cal-head:visible').innerText({timeout:WAIT}));
        if(current!==month){
          const name=String(Number(month.slice(5)))+'月';
          await clickPublic(page.getByRole('link',{name,exact:true}),page);
        }
        let grid=await monthGrid(page,court,month,from,until);
        for(const day of grid.days)days.add(day);
        // Only click day-level links that explicitly show possible first-come vacancies.
        for(const candidate of grid.candidates){
          const link=page.locator('table').nth(grid.table).locator('tr').nth(candidate.row)
            .locator('td').nth(candidate.col).locator('a[href*="op=daily"]');
          await clickPublic(link,page);
          if(await daily(page,court,candidate.date))raw.push({date:candidate.date,court:court.name});
          // Use the site's own return link, not browser history.
          await clickPublic(page.getByRole('link',{name:'戻る',exact:true}),page);
          const returned=await monthGrid(page,court,month,from,until);
          if(returned.table!==grid.table)throw Error('外濠公園: カレンダーの構造が途中で変化しました');
          if(delayMs)await page.waitForTimeout(delayMs);
        }
      }
    }finally{await page.close();}
  }
  if(!days.size)throw Error('外濠公園: 確認日数が0件です');
  return {site:'sotobori',from,until,daysInspected:days.size,raw};
}
