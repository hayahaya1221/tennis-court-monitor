import {addMonths} from './slots.mjs';

export const SOTOBORI_URL='https://yoyaku-sotobori.jp/index.php';

export function monthKey(text) {
  const normalized=text.normalize('NFKC').replace(/\s/g,'');
  const reiwa=normalized.match(/^令和(元|\d+)年(\d{1,2})月$/);
  const gregorian=normalized.match(/^(20\d{2})年(\d{1,2})月$/);
  const year=reiwa?2018+(reiwa[1]==='元'?1:Number(reiwa[1])):gregorian?Number(gregorian[1]):0;
  const month=Number((reiwa||gregorian)?.[2]);
  if(!year||month<1||month>12||!Number.isInteger(month))throw Error('外濠公園: 年月を識別できません');
  return String(year)+'-'+String(month).padStart(2,'0');
}

const statuses=new Set(['○','〇','△','×','抽選','抽選（締切）','抽選(締切)','確認中','開放','保守','休館','-']);

// The public month calendar has one weekday header, then pairs of rows
// containing the day number and the day-level status respectively.
export function parseMonthGrid(rows,month,from,until) {
  if(!/^\d{4}-\d{2}$/.test(month)||rows.length<3||rows.length%2!==1||
     rows[0].join('')!=='日月火水木金土')throw Error('外濠公園: カレンダー構造が想定外です');
  const [year,m]=month.split('-').map(Number);
  const count=new Date(Date.UTC(year,m,0)).getUTCDate();
  const seen=new Set(), candidates=[];
  for(let i=1;i<rows.length;i+=2){
    if(rows[i].length!==7||rows[i+1].length!==7)throw Error('外濠公園: カレンダー列数が想定外です');
    for(let col=0;col<7;col++){
      const d=rows[i][col].trim();
      if(!d)continue;
      const n=Number(d);
      if(!/^\d{1,2}$/.test(d)||n<1||n>count||seen.has(n))throw Error('外濠公園: 日付の欠損または重複');
      seen.add(n);
      const date=month+'-'+String(n).padStart(2,'0');
      if(date<from||date>until)continue;
      const status=rows[i+1][col].trim();
      if(!statuses.has(status))throw Error('外濠公園: 未知の日別状態: '+status);
      if(['○','〇','△'].includes(status))candidates.push({date,row:i+1,col,status});
    }
  }
  if(seen.size!==count)throw Error('外濠公園: 月内の日付がすべて取得できていません');
  return {candidates,days:[...seen].map(n=>month+'-'+String(n).padStart(2,'0')).filter(d=>d>=from&&d<=until)};
}

export function searchMonths(from) {
  return [...new Set([0,1,2].map(n=>addMonths(from,n).slice(0,7)))];
}
