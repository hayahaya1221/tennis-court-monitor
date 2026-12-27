import {addDays, addMonths, MATCH_URLS} from './slots.mjs';
import {setCalendarSelection,SelectionMismatch} from './calendar-selection.mjs';

const NEXT_BUTTON = '次へ進む';
const BACK_BUTTON = '前に戻る';
const CALENDAR_PATH = '/AvailabilityCheckApplySelectDays';
const TIME_PATH = '/AvailabilityCheckApplySelectTime';
const MAX_SELECTED_CELLS = 10;
const SELECTION_SETTLE_MS = 3000;
const NAVIGATION_TIMEOUT_MS = 60000;
const NO_DATE_SELECTED_MESSAGE = '照会または申込をする日を選択してください。';

// Handle both spellings of the loading class. A visible table can still be masked.
const LOADING_MASK='body.loading-indicator, body.Loading-indicator';
async function waitUnmasked(page){
  await page.locator(LOADING_MASK).waitFor({state:'detached',timeout:NAVIGATION_TIMEOUT_MS});
}

async function clickButton(page, label) {
  await waitUnmasked(page);
  // The booking UI keeps buttons for inactive tabs in the DOM. On the Bunkyo
  // home page, five buttons read "検索", but only one is visible. Some visible
  // navigation buttons also have aria-hidden="true", so don't use getByRole.
  await page.locator('button:visible').filter({hasText: label}).first().click();
}

async function visibleModalDetails(page){
  // Read only the public validation message, not form fields or page HTML.
  return page.evaluate(()=>[...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
    .filter(el=>!!(el.offsetWidth || el.offsetHeight || el.getClientRects().length))
    .slice(0,3).map(el=>({
      title:el.querySelector('.modal-title')?.textContent?.trim().slice(0,100)??'',
      message:(el.querySelector('.modal-body')?.textContent??el.textContent??'')
        .trim().slice(0,400)
    }))).catch(()=>[]);
}

function isNoDateSelectedModal(modals){
  return modals.length===1 && modals[0].title==='エラー'
    && modals[0].message===NO_DATE_SELECTED_MESSAGE;
}

function calendarLabel(page,c){
  return page.locator('table').nth(c.tableIndex).locator('tr').nth(c.rowIndex)
    .locator('td').nth(c.cellIndex).locator('label');
}

async function setSelected(page,c,desired){
  await waitUnmasked(page);
  const label=calendarLabel(page,c);
  const read=async()=>{
    const state=await label.evaluate((el,expected)=>{
      const row=el.closest('tr');
      const court=row?.querySelector('td')?.innerText.trim().split('\n')[0].trim();
      if(court!==expected)throw Error('選択対象コートが変化しました');
      const input=el.querySelector('input[type="checkbox"]');
      if(!input)throw Error('選択用チェックボックスが見つかりません');
      return {active:el.classList.contains('active'),checked:input.checked,
        disabled:input.disabled||el.hasAttribute('disabled')||el.classList.contains('disabled')};
    },c.court,{timeout:10000});
    return state;
  };
  try{
    await setCalendarSelection({read,click:async()=>{await waitUnmasked(page);await label.click({timeout:10000});},pause:()=>page.waitForTimeout(500)},desired);
  }catch(error){
    const state=await read().catch(()=>null);
    throw Error('日付・コートの選択操作に失敗: '+c.date+' '+c.court+' desired='+desired+' state='+JSON.stringify(state)+' '+error.message,{cause:error});
  }
}

async function assertOnlyBatchSelected(page,batch,date){
  const selection=await page.evaluate(items=>{
    const labels=[...document.querySelectorAll('table tr td label')].filter(l=>l.querySelector('input[type="checkbox"]'));
    const expected=new Set(items.map(c=>document.querySelectorAll('table')[c.tableIndex]?.querySelectorAll('tr')[c.rowIndex]?.querySelectorAll('td')[c.cellIndex]?.querySelector('label')));
    const active=labels.filter(l=>l.classList.contains('active')||l.querySelector('input[type="checkbox"]').checked);
    return {ready:active.length===items.length&&active.every(l=>expected.has(l)&&l.classList.contains('active')&&l.querySelector('input[type="checkbox"]').checked),selected:active.length};
  },batch);
  if(!selection.ready)throw Error('日付・コートの選択が確定していません: '+date+' ('+batch.length+'件, 選択中 '+selection.selected+'件)');
}

async function reselectAfterNoDateError(page,batch,date){
  // Verified on the public reservation page: this exact validation dialog has
  // a single "閉じる" button. Never dismiss other/unknown dialogs automatically.
  const modal=page.locator('[role="dialog"][aria-modal="true"]:visible').first();
  await modal.locator('button').filter({hasText:'閉じる'}).first().click({timeout:10000});
  await modal.waitFor({state:'hidden',timeout:10000});
  await waitUnmasked(page);

  // The button can be rejected despite active/checked DOM attributes. Generate
  // fresh UI click events by clearing the batch and choosing it again once.
  for(const c of batch)await setSelected(page,c,false);
  await page.waitForTimeout(1000);
  for(const c of batch)await setSelected(page,c,true);
  await page.waitForTimeout(SELECTION_SETTLE_MS);
  await assertOnlyBatchSelected(page,batch,date);
}

async function onPath(page, path) {
  await page.waitForURL(url => url.pathname.endsWith(path), {
    timeout: NAVIGATION_TIMEOUT_MS,
    waitUntil: 'commit'
  });
}

async function waitCalendar(page) {
  await onPath(page, CALENDAR_PATH);
  await page.locator('table').first().waitFor({state:'visible',timeout:NAVIGATION_TIMEOUT_MS});
  await waitUnmasked(page);
}

async function captureSafePageState(page) {
  // Report only page structure in the public Actions log. Never save page HTML,
  // URLs with query strings, form values, cookies, or user credentials.
  try {
    return await page.evaluate(mask => ({
      path: location.pathname,
      title: document.title.slice(0,100),
      readyState: document.readyState,
      tableCount: document.querySelectorAll('table').length,
      visibleTableCount: [...document.querySelectorAll('table')]
        .filter(t => !!(t.offsetWidth || t.offsetHeight || t.getClientRects().length)).length,
      loadingIndicator: !!document.querySelector(mask),
      mainHeading: document.querySelector('h2')?.textContent?.trim().slice(0,80) ?? null
    }),LOADING_MASK);
  } catch(error) {
    return {diagnosticsUnavailable: error instanceof Error ? error.name : 'unknown'};
  }
}

async function selectFacility(page, name) {
  // The reservation systems render a loading mask while building the facility
  // list. Wait for it to disappear before interacting with the visible label.
  // Checking the underlying <input> directly is unreliable because the styled
  // <label> intercepts pointer events on these pages.
  await waitUnmasked(page);
  await page.locator('label.custom-control-label').filter({hasText:name}).first().click({timeout:45000});
}

async function ensureNoChallenge(page) {
  const challenge = page.locator('iframe[src*="challenges.cloudflare.com"]');
  if (await challenge.count() && await challenge.first().isVisible()) {
    throw new Error('Cloudflare認証画面が表示されたため操作を停止');
  }
  const text=await page.locator('body').innerText();
  if (/InvalidTurnstile|CAPTCHAの認証に失敗|認証に失敗しました/.test(text)) {
    throw new Error('サイトの認証に失敗したため操作を停止');
  }
}

/** Only coarse "some/vacant" day-level cells become candidates, never notifications. */
async function dayCandidates(page, site, until, from) {
  return page.evaluate(({site,until,from}) => {
    const matched = [];
    const inspected = new Set();
    for (const [tableIndex, table] of [...document.querySelectorAll('table')].entries()) {
      const rows=[...table.querySelectorAll('tr')];
      const first=rows.find(r=>r.querySelectorAll('td').length>5);
      if(!first) continue;
      const dayCount=first.querySelectorAll('td').length-2;
      const start=table.innerText.match(/(20\d{2})\/(\d{1,2})\/(\d{1,2})/);
      if(!start) continue;
      let year=Number(start[1]);
      const tokens=[...(table.querySelector('thead')?.innerText ?? '').matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)]
        .map(m=>({month:Number(m[1]),day:Number(m[2])})).slice(-dayCount);
      if(tokens.length !== dayCount) throw new Error('カレンダー日付列を解析できない');
      const dates=[];
      let prevMonth=Number(start[2]);
      for(const t of tokens){
        if(t.month < prevMonth) year++;
        dates.push(`${year}-${String(t.month).padStart(2,'0')}-${String(t.day).padStart(2,'0')}`);
        prevMonth=t.month;
      }
      for(const [rowIndex,row] of rows.entries()){
        const tds=[...row.querySelectorAll('td')];
        if(tds.length!==dayCount+2)continue;
        const name=tds[0].innerText.trim().split('\n')[0].trim();
        const match=site==='bunkyo' ? /^第[１-５1-5]コート(?:平日|土日祝)$/.test(name)
          : /^錦糸公園テニスコート[ＡＢＣＤ]面/.test(name);
        if(!match)continue;
        for(let dayIndex=0;dayIndex<dates.length;dayIndex++){
          const date=dates[dayIndex];
          if(date < from || date > until)continue;
          inspected.add(date);
          const label=tds[dayIndex+2].querySelector('label');
          if(!label) continue;
          const classes=label.classList;
          if(!(classes.contains('vacant')||classes.contains('some')))continue;
          if(classes.contains('disabled')||classes.contains('time-over')||classes.contains('lottery')||classes.contains('lot'))continue;
          const input=label.querySelector('input[type="checkbox"]');
          if(input?.disabled || label.hasAttribute('disabled'))continue;
          matched.push({date,tableIndex,rowIndex,cellIndex:dayIndex+2,court:name});
        }
      }
    }
    return {candidates:matched,inspected:[...inspected]};
  }, {site, until, from});
}

function normalizeBunkyoCourt(s) {
  const x=s.match(/第([１-５1-5])コート/);
  return x ? `第${x[1]}コート` : null;
}

function normalizeSumidaCourt(s) {
  const x=s.match(/錦糸公園テニスコート([ＡＢＣＤ])面/);
  return x ? `${x[1]}面` : null;
}

async function timeAvailability(page, site, date, batch) {
  // The time grid can be slow even after the URL changes. Do not wait for
  // unrelated page resources to finish loading before checking its own UI.
  await page.waitForURL(url=>url.pathname.endsWith(TIME_PATH),{
    timeout:NAVIGATION_TIMEOUT_MS,waitUntil:'commit'
  });
  await page.locator('.events-group').first().waitFor({state:'visible',timeout:NAVIGATION_TIMEOUT_MS});
  await ensureNoChallenge(page);
  await waitUnmasked(page);
  const rows=await page.evaluate((site)=>{
    return [...document.querySelectorAll('.events-group')].map(row=>{
      const name=row.querySelector('.room-name')?.innerText.trim() ?? row.innerText.split('\n')[0].trim();
      const cells=[...row.querySelectorAll('.btn-group-toggle')].map((cell,index)=>{
        const label=cell.querySelector('label');
        const letter=site==='bunkyo'? [...(label?.querySelectorAll('span')??[])].find(x=>!x.classList.contains('sr-only'))?.textContent.trim() : undefined;
        const srText=label?.querySelector('.sr-only')?.textContent.trim()??'';
        return {index,letter,srText,bookable:cell.classList.contains('vacant') && !cell.classList.contains('disabled')
          && !!label && !label.classList.contains('disabled') && !label.hasAttribute('disabled')
          && !!label.querySelector('input[type="checkbox"]:not(:disabled)')};
      });
      return {name,cells};
    });
  },site);
  const output=[];
  const pending=new Set(batch.map(c=>c.court));
  for(const r of rows){
    if(site==='bunkyo'){
      if(!/^(第[１-５1-5]コート)(?:平日|土日祝)/.test(r.name)) continue;
      const court=r.name.split('\n')[0].trim();
      if(!pending.delete(court))throw Error('時間帯画面の対象コートが一致しません: '+date+' '+court);
      const f=r.cells.find(x=>x.letter==='Ｆ'||x.letter==='F');
      if(!f) throw new Error(`F区分の列が見つからない: ${date} ${r.name}`);
      if(f.bookable)output.push({date,court:normalizeBunkyoCourt(r.name)});
    } else {
      const court=normalizeSumidaCourt(r.name);
      if(!court)continue;
      if(r.cells.length!==13) throw new Error(`1時間枠の列数が想定外: ${date} ${r.name} (${r.cells.length})`);
      for(const hour of [18,19,20]){
        if(r.cells[hour-8].bookable)output.push({date,court,hour});
      }
    }
  }
  if(site==='bunkyo'&&pending.size)throw Error('時間帯画面に対象コートがありません: '+date+' '+[...pending].join(','));
  return output;
}

async function selectAndInspectDate(page,site,candidates,date,delayMs){
  const selected=candidates.filter(c=>c.date===date);
  const results=[];
  // The reservation system rejects more than ten selected date/court cells.
  // Keep the working, date-based selection flow, splitting only when needed.
  for(let offset=0;offset<selected.length;offset+=MAX_SELECTED_CELLS){
    const batch=selected.slice(offset,offset+MAX_SELECTED_CELLS);
    for(const c of batch)await setSelected(page,c,true);
    await page.waitForTimeout(SELECTION_SETTLE_MS);
    await assertOnlyBatchSelected(page,batch,date);

    await clickButton(page,NEXT_BUTTON);
    try{
      await page.waitForURL(url=>url.pathname.endsWith(TIME_PATH),{
        timeout:NAVIGATION_TIMEOUT_MS,waitUntil:'commit'
      });
    }catch(error){
      const currentPath=new URL(page.url()).pathname;
      if(currentPath.endsWith(CALENDAR_PATH)){
        // A known transient validation error means the server did not see the
        // chosen day, even if the DOM reports it checked. Close, reselect and
        // retry exactly once. Unknown dialogs are never dismissed.
        let modals=await visibleModalDetails(page);
        if(!modals.length){
          // Preserve the longer wait for genuinely slow navigations.
          await page.waitForTimeout(3000);
          modals=await visibleModalDetails(page);
        }
        if(modals.length && !isNoDateSelectedModal(modals)){
          throw new Error(`予約サイトが画面遷移を中断するダイアログを表示: ${date} (${batch.length}件), ${JSON.stringify(modals)}`);
        }
        if(modals.length)await reselectAfterNoDateError(page,batch,date);
        try{
          await clickButton(page,NEXT_BUTTON);
        }catch(clickError){
          const retryModals=await visibleModalDetails(page);
          throw new Error(`再試行ボタンを押せません: ${date}, modal=${JSON.stringify(retryModals)}, 原因=${clickError.message}`);
        }
        try{
          await page.waitForURL(url=>url.pathname.endsWith(TIME_PATH),{
            timeout:NAVIGATION_TIMEOUT_MS,waitUntil:'commit'
          });
        }catch(retryError){
          const diagnostic=await page.evaluate(mask=>({
            path:location.pathname,
            loading:!!document.querySelector(mask),
            activeSelections:document.querySelectorAll('table label.active').length,
            checkedSelections:document.querySelectorAll('table label input[type="checkbox"]:checked').length,
            alerts:[...document.querySelectorAll('[role="alert"],.alert-danger')]
              .slice(0,3).map(el=>el.textContent.trim().slice(0,150))
          }),LOADING_MASK).catch(()=>({path:new URL(page.url()).pathname,diagnosticsUnavailable:true}));
          const retryModals=await visibleModalDetails(page);
          throw new Error(`時間帯画面への遷移に失敗: ${date} (${batch.length}件), 1回再試行済み (日付未選択エラー時は選択し直し), 状態=${JSON.stringify(diagnostic)}, modal=${JSON.stringify(retryModals)}, 原因=${retryError.message}`);
        }
      }else if(!currentPath.endsWith(TIME_PATH)){
        throw new Error(`想定外の画面へ遷移しました: ${date}, 現在 ${currentPath}`);
      }
    }
    results.push(...await timeAvailability(page,site,date,batch));
    await clickButton(page,BACK_BUTTON);
    await waitCalendar(page);
    // Only a fully read date may survive a stale selection on the return trip.
    // Never relax the checks before opening the time grid.
    try{
      if(site==='bunkyo' && offset+batch.length>=selected.length){
        // A half-restored selection cannot be toggled safely. Redraw the
        // next date instead of waiting for each stale checkbox in turn.
        const inconsistent=await page.evaluate(()=>[...document.querySelectorAll('table td label')]
          .some(l=>{
            const box=l.querySelector('input[type="checkbox"]');
            return box && box.checked!==l.classList.contains('active');
          }));
        if(inconsistent)throw new SelectionMismatch('戻り時の選択状態不一致');
      }
      for(const c of batch)await setSelected(page,c,false);
      await assertOnlyBatchSelected(page,[],date);
    }catch(error){
      if(site!=='bunkyo'||!(error instanceof SelectionMismatch||error.cause instanceof SelectionMismatch)||
         offset+batch.length<selected.length)throw error;
      await ensureNoChallenge(page);
      if((await visibleModalDetails(page)).length)throw error;
      console.log('Calendar reset after completed date: '+date);
      return {results,reset:true};
    }
    if(delayMs)await page.waitForTimeout(delayMs);
  }
  return {results,reset:false};
}

async function displayRange(page,site,startDate){
  await waitCalendar(page);
  const view=site==='bunkyo'?'1ヶ月':'3ヶ月';
  await page.getByText(view,{exact:true}).first().click();
  const date=page.locator('#SearchCondition_StartDate');
  if(await date.count())await date.fill(startDate);
  await clickButton(page,'表示');
  // The AJAX render is not synchronous with the display-button click.
  await page.waitForFunction((startDate)=>{
    const tables=[...document.querySelectorAll('table')];
    if(!tables.length)return false;
    const m=startDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const expected=`${m[1]}/${Number(m[2])}/${Number(m[3])}`;
    return tables.some(t=>t.innerText.startsWith(expected));
  },startDate,{timeout:NAVIGATION_TIMEOUT_MS});
  await waitUnmasked(page);
  await ensureNoChallenge(page);
}

async function enterCalendarOnce(page,site){
  // Sumida can respond slowly from hosted runners. Wait for the HTTP response
  // first, then for the JavaScript UI to render, rather than demanding the
  // full DOMContentLoaded event within one short navigation timeout.
  await page.goto(MATCH_URLS[site],{waitUntil:'commit',timeout:75000});
  await page.locator('#divSearch').waitFor({state:'visible',timeout:45000});
  await ensureNoChallenge(page);
  if(site==='bunkyo'){
    await page.getByRole('tab',{name:'施設名から探す'}).click();
    await page.locator('#divSearch').getByRole('textbox').first().fill('竹早');
    await clickButton(page,'検索');
    await page.waitForURL(url=>url.pathname.endsWith('/AvailabilityCheckApplySelectFacility'));
    await selectFacility(page,'竹早テニスコート（土日祝）');
    await selectFacility(page,'竹早テニスコート（平日）');
  }else{
    await clickButton(page,'屋外スポーツ施設');
    // "公園運動場" is a checkbox on the facility-selection screen, not a button.
    await page.waitForURL(url=>url.pathname.endsWith('/AvailabilityCheckApplySelectFacility'),{timeout:45000});
    await selectFacility(page,'公園運動場');
  }
  await clickButton(page,NEXT_BUTTON);
  await waitCalendar(page);
}


async function enterCalendar(page,site){
  try {
    await enterCalendarOnce(page,site);
  } catch(error) {
    // Only retry the known incomplete calendar-render case. Do not retry
    // authentication challenges, unexpected dialogs, or other navigation errors.
    const message=error instanceof Error?error.message:String(error);
    const path=new URL(page.url()).pathname;
    if(!path.endsWith(CALENDAR_PATH) ||
       !message.includes("locator.waitFor: Timeout") ||
       !message.includes("locator('table').first()"))throw error;
    await ensureNoChallenge(page);
    // Start a fresh facility-selection flow once; do not treat a blank
    // calendar as zero availability.
    await enterCalendarOnce(page,site);
  }
}

/** If any date fails, throw: incomplete scans must never be treated as "no availability". */
export async function scanSite(browser,site,from,{delayMs=800}={}){
  const until=addMonths(from,2);
  const newPage=()=>browser.newPage({locale:'ja-JP',timeZoneId:'Asia/Tokyo'});
  let page=await newPage();
  let calendarRestarts=0;
  let needsReset=false;
  async function reopen(){
    await page.close();
    page=await newPage();
    await page.waitForTimeout(Math.max(1500,delayMs));
    await enterCalendar(page,site);
    needsReset=false;
  }
  async function showCleanRange(start){
    if(needsReset&&delayMs)await page.waitForTimeout(delayMs);
    await displayRange(page,site,start);
    if(!needsReset)return;
    // The public Display action rebuilds the table. Reuse it only if both
    // representations of every selection have been cleared by the site.
    if((await visibleModalDetails(page)).length)throw Error('カレンダー再表示時にダイアログを検出');
    const dirty=await page.locator('table td label.active, table td label input[type="checkbox"]:checked').count();
    if(dirty){
      console.log('Calendar reopen after stale redraw: '+start);
      await reopen();
      await displayRange(page,site,start);
    }
    await assertOnlyBatchSelected(page,[],start);
    needsReset=false;
  }
  const raw=[];
  const inspected=new Set();
  const completedDates=new Set();
  try{
    await enterCalendar(page,site);
    // The initial calendar can show just a week while the month loads.
    // Advance only over dates actually returned, never by a fixed 30 days.
    let next=from;
    while(next<=until){
      const start=next;
      await showCleanRange(start);
      const result=await dayCandidates(page,site,until,start);
      for(const day of result.inspected)inspected.add(day);
      if(site==='bunkyo'){
        if(!inspected.has(start))throw Error('カレンダーの対象日が取得できません: '+start);
        do{next=addDays(next,1);}while(next<=until&&inspected.has(next));
      }else{
        next=addDays(until,1);
      }
      const dates=[...new Set(result.candidates.map(x=>x.date))].sort();
      console.log('Scan range '+site+' '+start+' days='+result.inspected.length+' candidates='+dates.length);
      for(const date of dates){
        if(completedDates.has(date))continue;
        // Earlier dates may have changed the calendar's DOM or availability.
        // Resolve the current coordinates again before inspecting each date.
        const inspect=async()=>{
          if(needsReset)await showCleanRange(date);
          let fresh=await dayCandidates(page,site,date,date);
          if(site==='bunkyo'&&!fresh.inspected.includes(date)){
            // The site's back button can restore a different date range.
            await displayRange(page,site,date);
            fresh=await dayCandidates(page,site,date,date);
          }
          if(!fresh.inspected.includes(date))throw Error('カレンダーから対象日が消失: '+date);
          const {results,reset}=await selectAndInspectDate(page,site,fresh.candidates,date,delayMs);
          needsReset=reset;
          completedDates.add(date);
          console.log('Scan complete '+site+' '+date+' dates='+completedDates.size);
          return results;
        };
        try{
          raw.push(...await inspect());
        }catch(error){
          // Recover only from recognized calendar-selection errors, once for
          // this date, with at most three restarts in one scan. Never modify
          // the site's DOM or bypass authentication or unexpected dialogs.
          const reason=error instanceof Error?error.message:String(error);
          if(site!=='bunkyo'||calendarRestarts>=3||
             !new URL(page.url()).pathname.endsWith(CALENDAR_PATH)||
             !/^(日付・コートの選択操作に失敗:|日付・コートの選択が確定していません:|エラー後の再選択が確定していません:)/.test(reason))throw error;
          await ensureNoChallenge(page);
          if((await visibleModalDetails(page)).length)throw error;
          calendarRestarts++;
          console.log('Calendar recovery '+calendarRestarts+'/3: '+reason);
          await reopen();
          await displayRange(page,site,start);
          raw.push(...await inspect());
        }
      }
    }
    // A site may only expose part of its booking window. We report actual checked dates.
    // At least one date must have been checked to classify the run as successful.
    if(!inspected.size)throw new Error('対象施設の空きカレンダーを読み取れない');
    return {site,from,until,daysInspected:inspected.size,raw,calendarRestarts};
  }catch(error){
    const diagnostics=await captureSafePageState(page);
    const message=error instanceof Error?error.message:String(error);
    throw new Error(`${message}\nPage diagnostics: ${JSON.stringify(diagnostics)}`);
  }finally{await page.close();}
}
