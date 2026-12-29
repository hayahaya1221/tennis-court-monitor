import {test} from 'node:test';
import assert from 'node:assert/strict';
import {splitNoticeBatches,sendLinePush,guardedLineSender,availablePushes} from '../src/notify.mjs';

test('multiple notices are combined when they fit',()=>{
  assert.deepEqual(splitNoticeBatches(['slot1','slot2']),['slot1\n\nslot2']);
});

test('long lists are split without dropping notices',()=>{
  assert.deepEqual(splitNoticeBatches(['a'.repeat(6),'b'.repeat(6),'c'],12),['a'.repeat(6),'b'.repeat(6)+'\n\nc']);
});

test('LINE push uses a direct recipient and never includes the token in JSON',async()=>{
  let url,options;
  const request=async(u,o)=>{url=u;options=o;return {ok:true,status:200};};
  assert.equal(await sendLinePush({token:'secret-token',userId:'U123',text:'空き枠を検出',request}),true);
  assert.equal(url,'https://api.line.me/v2/bot/message/push');
  assert.equal(options.headers.Authorization,'Bearer secret-token');
  assert.deepEqual(JSON.parse(options.body),{to:'U123',messages:[{type:'text',text:'空き枠を検出'}]});
  assert.ok(!options.body.includes('secret-token'));
});

test('failed delivery rejects and does not expose credentials',async()=>{
  const request=async()=>({ok:false,status:429});
  await assert.rejects(sendLinePush({token:'secret-token',userId:'U123',text:'slot',request}),/HTTP 429/);
});


function fakeLine(totalUsage,status=200,pushStatus=200){
  const calls=[];
  const request=async(url,options)=>{
    calls.push(options.method);
    assert.equal(options.headers.Authorization,'Bearer fake');
    if(options.method==='POST')return {ok:pushStatus===200,status:pushStatus};
    assert.match(url,/^https:\/\/api\.line\.me\/v2\/bot\/message\/quota(\/consumption)?$/);
    return {ok:status===200,status,json:async()=>url.endsWith('/consumption')?
      {totalUsage}:{type:'limited',value:200}};
  };
  return {send:guardedLineSender({token:'fake',userId:'U123',request}),calls};
}
test('empty scans use no LINE API calls, combined notices need a single push',async()=>{
  const {send,calls}=fakeLine(0);
  await send([]);
  assert.deepEqual(calls,[]);
  await send(splitNoticeBatches(['one','two']));
  assert.deepEqual(calls,['GET','GET','POST']);
});
test('quota reserves room for vacancies and covers delayed usage counts',async()=>{
  const {send,calls}=fakeLine(194);
  await assert.rejects(send(['error'],true),/安全枠/);
  await assert.rejects(send(['one','two']),/安全枠/);
  await send(['one']);
  await assert.rejects(send(['two']),/安全枠/);
  assert.equal(calls.filter(m=>m==='POST').length,1);
});
test('no push on unknown, exhausted or unreachable budget',async()=>{
  for(const args of [[195],[201],[null],[0,429],[0,500]]){
    const {send,calls}=fakeLine(...args);
    await assert.rejects(send(['vacancy']));
    assert.equal(calls.includes('POST'),false);
  }
  assert.equal(availablePushes({type:'limited',value:90},{totalUsage:84}),1);
  assert.equal(availablePushes({type:'none'},{totalUsage:195}),0);
  assert.equal(availablePushes({type:'limited',value:5000},{totalUsage:195}),0);
});
test('a rate limit prevents another request or error notification in the same scan',async()=>{
  const {send,calls}=fakeLine(0,200,429);
  await assert.rejects(send(['slot']),/429/);
  await assert.rejects(send(['alert'],true));
  assert.deepEqual(calls,['GET','GET','POST']);
});
