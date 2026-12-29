import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {chromium} from 'playwright';
import {bunkyoNotifications,sumidaNotifications,sotoboriNotifications,SITE_NAMES,novelSlots,slotKey,formatNotice,japanNow} from './slots.mjs';
import {scanSite} from './sites.mjs';
import {scanSotobori} from './sotobori.mjs';
import {splitNoticeBatches,guardedLineSender} from './notify.mjs';
import {scanThrough,mergeSeen} from './cadence.mjs';

const startedAt=Date.now();
const scope=process.env.SCAN_SCOPE||'full';
const statePath=resolve(process.env.STATE_PATH || './state/seen.json');
const checked=japanNow();
const until=scanThrough(checked.date,scope);
const options={until,delayMs:Number(process.env.BETWEEN_DAY_REQUESTS_MS||800)};
const currentState=await readFile(statePath,'utf8').then(JSON.parse).catch(e=>{
  if(e.code==='ENOENT')return {version:1,sites:{}};
  throw e;
});
currentState.sites ||= {};

// Run only Bunkyo by default. Other sites are scanned only when explicitly requested.
const targetSites=(process.env.TARGET_SITES ?? 'bunkyo').split(',').map(s=>s.trim()).filter(Boolean);
const supportedSites=new Set(['bunkyo','sumida','sotobori']);
if(!targetSites.length || new Set(targetSites).size!==targetSites.length || targetSites.some(s=>!supportedSites.has(s))){
  throw new Error('TARGET_SITES は bunkyo、sumida または sotobori を重複なしで指定してください');
}

const lineToken=process.env.LINE_CHANNEL_ACCESS_TOKEN;
const lineUserId=process.env.LINE_USER_ID;
if(Boolean(lineToken)!==Boolean(lineUserId))throw new Error('LINE_CHANNEL_ACCESS_TOKEN と LINE_USER_ID は両方指定してください');
const lineConfigured=Boolean(lineToken&&lineUserId);
if(process.env.REQUIRE_LINE==='1' && !lineConfigured){
  throw new Error('LINE通知が必須ですが、GitHub Secrets の LINE_CHANNEL_ACCESS_TOKEN / LINE_USER_ID が未設定です');
}
const transport=lineConfigured?'line':'stdout-only';

const send=guardedLineSender({token:lineToken,userId:lineUserId});
async function notify(messages,alert=false){
  if(!lineConfigured){for(const text of messages)console.log(text);return false;}
  await send(messages,alert);
  return true;
}

let browser;
const resultSummary=[];
try{
  browser=process.env.PLAYWRIGHT_CDP_URL
    ? await chromium.connectOverCDP(process.env.PLAYWRIGHT_CDP_URL)
    : await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{})});
  for(const site of targetSites){
    const state=currentState.sites[site]??{seen:[],lastErrorDay:null};
    let sending=false;
    try{
      const found=site==='sotobori' ? await scanSotobori(browser,checked.date,options) : await scanSite(browser,site,checked.date,options);
      const matched=site==='bunkyo'?bunkyoNotifications(found.raw):site==='sotobori'?sotoboriNotifications(found.raw):sumidaNotifications(found.raw);
      // Adjacent display ranges can overlap. One unique slot yields one notice.
      const matches=[...new Map(matched.map(slot=>[slotKey(slot),slot])).values()];
      const newMatches=novelSlots(matches,state.seen??[]);
      // A silent/console-only run does not consume the notification's "unseen" state.
      let delivered=true;
      if(newMatches.length){
        const notices=newMatches.map(slot=>formatNotice(slot,checked.time));
        // LINE text messages are limited to 5,000 characters.
        sending=true;
        delivered=await notify(splitNoticeBatches(notices));
        sending=false;
      }
      if(delivered){
        state.seen=mergeSeen(state.seen??[],matches.map(slotKey),checked.date,until);
      }
      state.lastSuccess=checked.time;
      state.lastScope=scope;
      if(scope==='full')state.lastFullSuccess=checked.time;
      // Retain today's error-alert marker across intermittent recovery, so
      // another failure later the same day does not send a duplicate alert.
      state.daysInspected=found.daysInspected;
      resultSummary.push({site,status:'ok',daysInspected:found.daysInspected,matching:matches.length,new:newMatches.length,delivered});
    }catch(error){
      // Never replace old slots with an empty list after a failed/partial scan.
      const reason=error instanceof Error?error.message:String(error);
      if(!sending&&state.lastErrorDay!==checked.date){
        try{
          await notify([`【監視取得エラー】${SITE_NAMES[site]}\n${checked.time}\n空きなしとは判定していません。原因：${reason.slice(0,320)}`],true);
          state.lastErrorDay=checked.date;
        }catch(e){console.error('Error notification failed:',e.message);}
      }
      resultSummary.push({site,status:'error',reason});
    }
    currentState.sites[site]=state;
  }
}finally{
  if(browser)await browser.close();
  if(lineConfigured){
    const cadence=currentState.cadence??={};
    cadence.startedAt=startedAt;
    cadence.finishedAt=Date.now();
    if(scope==='full')cadence.fullStartedAt=startedAt;
  }
  await mkdir(dirname(statePath),{recursive:true});
  await writeFile(statePath,JSON.stringify(currentState,null,2)+'\n','utf8');
  console.log(JSON.stringify({checked:checked.time,scope,until,transport,resultSummary},null,2));
  // A completed script is not a successful monitoring run if any site failed.
  // Set the exit status after persisting lastErrorDay to avoid repeated alerts.
  if(resultSummary.some(result=>result.status==='error'))process.exitCode=1;
}
