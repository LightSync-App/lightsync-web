const hostIntroKey='lightsync.host-login-intro.v1';
const loginCheckTransitionKey='lightsync.login-check-transition.v1';
const hostIntroPreview=new URLSearchParams(location.search).get('ui-preview')==='1';
let hostIntroAfterLogin=false,loginCheckTransition=false;
try{
  if(hostIntroPreview){
    sessionStorage.removeItem(hostIntroKey);
    sessionStorage.removeItem(loginCheckTransitionKey);
  }else{
    hostIntroAfterLogin=sessionStorage.getItem(hostIntroKey)==='1';
    sessionStorage.removeItem(hostIntroKey);
    loginCheckTransition=sessionStorage.getItem(loginCheckTransitionKey)==='1';
    sessionStorage.removeItem(loginCheckTransitionKey);
  }
}catch{}
if(!hostIntroPreview&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
  if(loginCheckTransition)document.documentElement.classList.add('login-check-arriving');
  document.documentElement.classList.add('host-login-intro-pending');
  if(!hostIntroAfterLogin)document.documentElement.classList.add('host-login-intro-auto-check');
}
