/** Group several slot reports into as few LINE messages as practical. */
export function splitNoticeBatches(notices, maxChars=4500){
  const batches=[];
  let current='';
  for(const notice of notices){
    if(notice.length>maxChars)throw new Error('通知文がLINEの文字数制限を超えました');
    if(current && current.length+2+notice.length>maxChars){
      batches.push(current);
      current='';
    }
    current+=`${current?'\n\n':''}${notice}`;
  }
  if(current)batches.push(current);
  return batches;
}

/** Send a one-to-one message to the user's own LINE account. */
export async function sendLinePush({token,userId,text,request=fetch}){
  if(!token || !userId)throw new Error('LINEの認証情報が設定されていません');
  if(!text || text.length>5000)throw new Error('LINE通知文が空、または文字数制限を超えました');
  const response=await request('https://api.line.me/v2/bot/message/push',{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
    body:JSON.stringify({to:userId,messages:[{type:'text',text}]}),
    signal:AbortSignal.timeout(15000),
  });
  if(!response.ok)throw new Error(`LINE通知に失敗（HTTP ${response.status}）`);
  return true;
}

// One recipient per push. Reserve five messages against reporting delays,
// and give slot notices priority over routine acquisition-error alerts.
export function availablePushes(quota,usage,alert=false){
  const limit=quota?.type==='limited'?quota.value:quota?.type==='none'?200:null;
  if(!Number.isSafeInteger(limit)||limit<0||
     !Number.isSafeInteger(usage?.totalUsage)||usage.totalUsage<0){
    throw Error('LINE通数の応答が不正です');
  }
  return Math.max(0,Math.min(200,limit)-usage.totalUsage-(alert?15:5));
}

export async function readBudget(token,request=fetch){
  if(!token)throw Error('LINEの認証情報が設定されていません');
  async function readQuota(path){
    const response=await request('https://api.line.me/v2/bot/message/quota'+path,{
      method:'GET',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)
    });
    if(!response.ok)throw Error('LINE通数の確認失敗 HTTP '+response.status);
    return response.json();
  }
  const [quota,usage]=await Promise.all([readQuota(''),readQuota('/consumption')]);
  return {slots:availablePushes(quota,usage),alerts:availablePushes(quota,usage,true)};
}

export function guardedLineSender({token,userId,request=fetch}){
  let blocked=false;
  let remaining=Infinity;
  return async (messages,alert=false)=>{
    if(!messages.length)return;
    if(blocked)throw Error('LINE送信は今回の確認中は停止しています');
    let budget;
    try{
      budget=await readBudget(token,request);
    }catch(error){
      blocked=true;
      throw error;
    }
    // Account for earlier pushes even if the usage counter has not caught up.
    remaining=Math.min(remaining,budget.slots);
    if(messages.length>(alert?Math.min(remaining-10,budget.alerts):remaining)){
      throw Error('LINE月間通数の安全枠を確保するため送信を保留しました');
    }
    try{
      for(const text of messages){
        await sendLinePush({token,userId,text,request});
        remaining--;
      }
    }catch(error){
      blocked=true;
      throw error;
    }
  };
}
