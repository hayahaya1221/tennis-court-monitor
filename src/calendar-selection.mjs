export class SelectionMismatch extends Error {}

// The site's label click toggles selection. Clicking an already selected
// cell can therefore undo a valid selection. Inspect both representations
// and only click when the cell is in a consistent, opposite state.
export async function setCalendarSelection({read,click,pause},desired,{attempts=2,polls=6}={}){
  for(let attempt=0;attempt<attempts;attempt++){
    let state=await read();
    for(let poll=0;state.active!==state.checked&&poll<polls;poll++){
      await pause();
      state=await read();
    }
    if(state.active!==state.checked)throw new SelectionMismatch('選択状態の表示が一致しません');
    if(state.checked===desired)return;
    if(state.disabled)throw Error('選択対象が無効になりました');
    await click();
    for(let poll=0;poll<=polls;poll++){
      state=await read();
      if(state.active===desired&&state.checked===desired)return;
      if(poll<polls)await pause();
    }
  }
  throw Error('選択操作が反映されません');
}
