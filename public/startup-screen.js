export function createStartupScreen(id='lightsync-startup'){
  const screen=document.querySelector(`#${id}`);
  const status=screen?.querySelector('[data-startup-status]');
  const progress=screen?.querySelector('[data-startup-progress]');
  const action=screen?.querySelector('[data-startup-action]');
  if(!screen||!status||!progress)return null;
  return {
    screenAction:!!action,
    setStatus(message,detail=''){
      status.textContent=message;
      if(detail)progress.setAttribute('aria-label',detail);
    },
    showError(message){
      status.textContent=message;
      progress.classList.add('is-error');
      if(action)action.hidden=false;
    },
    async finish(){
      screen.classList.add('is-leaving');
      await new Promise(resolve=>setTimeout(resolve,window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:260));
      screen.hidden=true;
      screen.setAttribute('aria-busy','false');
    },
  };
}

async function withTimeout(promise,timeoutMs){
  let timer;
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve({timedOut:true}),timeoutMs)});
  const result=await Promise.race([Promise.resolve(promise).then(value=>({value}),error=>({error})),timeout]);
  clearTimeout(timer);
  return result;
}

export async function runStartupSequence({authCheck,assetPaths=[],minimumMs=650}={}){
  const started=performance.now();
  const startup=createStartupScreen();
  startup?.setStatus('Checking your sign-in','Checking account session');
  const authResult=await withTimeout(typeof authCheck==='function'?authCheck():Promise.resolve(true),2200);
  if(authResult.error){
    startup?.showError(authResult.error.message||'Could not check your LightSync account.');
    if(!startup?.screenAction){
      await startup?.finish();
    }
    return {ok:false,error:authResult.error};
  }
  startup?.setStatus('Preparing your workspace','Loading application assets');
  await withTimeout(Promise.allSettled(assetPaths.map(path=>fetch(path,{cache:'no-store'}))),1400);
  if(document.fonts?.ready)await withTimeout(document.fonts.ready,1200);
  startup?.setStatus('Running the final check','Checking server and update state');
  await withTimeout(fetch('/api/app/status',{cache:'no-store'}).then(response=>response.ok?response.json():Promise.reject(new Error('Server check failed'))),1400);
  const elapsed=performance.now()-started;
  if(elapsed<minimumMs)await new Promise(resolve=>setTimeout(resolve,minimumMs-elapsed));
  await startup?.finish();
  return {ok:true,value:authResult.value};
}
