import {addDays,addMonths} from './slots.mjs';

// Allow two minutes of normal scheduling jitter. Check start times rather
// than finish times because the full scan itself takes about 25 minutes.
export function planScan(history={},now=Date.now()){
  const elapsed=key=>Number.isSafeInteger(history[key]) && history[key]<=now
    ? (now-history[key])/60000 : Infinity;
  if(elapsed('startedAt')<28 || elapsed('finishedAt')<2)return 'skip';
  return elapsed('fullStartedAt')>=58?'full':'near';
}

export function scanThrough(from,scope){
  if(scope==='near')return addDays(from,13);
  if(scope==='full')return addMonths(from,2);
  throw Error('Unknown scan scope');
}

// A short check cannot invalidate a later booking. Only replace the keys
// inside a successfully read range, keeping the original site namespace.
export function mergeSeen(oldKeys,currentKeys,from,until){
  const outside=oldKeys.filter(key=>key.split('|')[1]>until);
  const inside=currentKeys.filter(key=>{
    const day=key.split('|')[1];
    return day>=from&&day<=until;
  });
  return [...new Set([...inside,...outside])];
}
