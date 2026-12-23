import test from 'node:test';
import assert from 'node:assert/strict';
import { createStartupScreen, runStartupSequence } from '../public/startup-screen.js';

test('startup screen exposes one status and bounded finalization',async()=>{
  const status={textContent:''};
  const progress={classList:{add(){},remove(){}},setAttribute(){},hidden:false};
  const action={hidden:true};
  const screen={hidden:false,setAttribute(){},querySelector(selector){return selector==='[data-startup-status]'?status:selector==='[data-startup-progress]'?progress:action},classList:{add(){}}};
  globalThis.document={querySelector:()=>screen,fonts:null};
  globalThis.window={matchMedia:()=>({matches:true})};
  const startup=createStartupScreen();
  startup.setStatus('Preparing your workspace','Loading assets');
  assert.equal(status.textContent,'Preparing your workspace');
  assert.equal(startup.finish instanceof Function,true);
});

test('startup sequence checks sign-in, assets, and app status once',async()=>{
  let authChecks=0;
  let assetRequests=0;
  let statusRequests=0;
  globalThis.fetch=async url=>{
    if(url.startsWith('/assets/')){
      assetRequests++;
      return {ok:true};
    }
    if(url==='/api/app/status'){
      statusRequests++;
      return {ok:true,json:async()=>({ok:true,github:{status:'current'}})};
    }
    throw new Error(`Unexpected request ${url}`);
  };
  globalThis.document={querySelector:()=>({hidden:false,setAttribute(){},querySelector(){return null},classList:{add(){}}}),fonts:null};
  globalThis.window={matchMedia:()=>({matches:true})};
  const result=await runStartupSequence({
    minimumMs:0,
    assetPaths:['/assets/startup-screen.js','/assets/styles.css'],
    authCheck:async()=>{authChecks++;return true},
  });
  assert.equal(result.ok,true);
  assert.equal(result.value,true);
  assert.equal(authChecks,1);
  assert.equal(assetRequests,2);
  assert.equal(statusRequests,1);
});
