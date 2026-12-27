import test from 'node:test';
import assert from 'node:assert/strict';
import {setCalendarSelection,SelectionMismatch} from '../src/calendar-selection.mjs';

function fake(initial,{ignoredClicks=0,disabled=false}={}){
  let active=initial,checked=initial,clicks=0;
  return {read:async()=>({active,checked,disabled}),click:async()=>{clicks++;if(clicks>ignoredClicks){active=!active;checked=!checked;}},pause:async()=>{},count:()=>clicks};
}
test('already checked cell is not toggled off',async()=>{
  const f=fake(true);await setCalendarSelection(f,true);assert.equal(f.count(),0);
});
test('unchecked cell is selected once and returned selected cells are cleared once',async()=>{
  const f=fake(false);await setCalendarSelection(f,true);await setCalendarSelection(f,true);await setCalendarSelection(f,false);await setCalendarSelection(f,false);assert.equal(f.count(),2);
});
test('ignored click is retried once, persistent failure is rejected',async()=>{
  const f=fake(false,{ignoredClicks:1});await setCalendarSelection(f,true);assert.equal(f.count(),2);
  const bad=fake(false,{ignoredClicks:10});await assert.rejects(setCalendarSelection(bad,true));assert.equal(bad.count(),2);
});
test('inconsistent or disabled selection fails closed',async()=>{
  let clicks=0;
  await assert.rejects(setCalendarSelection({read:async()=>({active:true,checked:false}),click:async()=>clicks++,pause:async()=>{}},true));
  assert.equal(clicks,0);
  const f=fake(false,{disabled:true});await assert.rejects(setCalendarSelection(f,true));assert.equal(f.count(),0);
});

test('a stale active label during cleanup is never clicked',async()=>{
  let clicks=0;
  await assert.rejects(setCalendarSelection({
    read:async()=>({active:true,checked:false,disabled:false}),
    click:async()=>clicks++, pause:async()=>{}
  },false),SelectionMismatch);
  assert.equal(clicks,0);
});

test('transient mismatch settles without resetting the completed date',async()=>{
  let polls=0;
  await setCalendarSelection({
    read:async()=>({active:polls<3,checked:false,disabled:false}),
    click:async()=>assert.fail('already cleared'),pause:async()=>polls++
  },false);
  assert.equal(polls,3);
});
