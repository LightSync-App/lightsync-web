import { createLightSyncAuthClient } from './managed-auth.js';
import { readVerifiedAuth, verifyEmailOtp } from './auth-session.js';
import { lucide } from './lucide.js';
import { setButtonProgress } from './ui-motion.js';

const $=(selector)=>document.querySelector(selector);
let authClient=null,authMode='signin',verificationEmail='',initialNotice='',navigatingToHost=false;
const loginCheckStartedAt=performance.now();
const loginCheckMinimumMs=2000;
const loginCheckTransitionDurationMs=260;
const THEME_KEY='crowdsync.controller.theme.v1';
const LEGACY_THEME_KEY='crowdsync.home.theme';
const HOST_LOGIN_INTRO_KEY='lightsync.host-login-intro.v1';
const LOGIN_CHECK_TRANSITION_KEY='lightsync.login-check-transition.v1';
function setHostLoginIntroPending(pending){
  try{if(pending)sessionStorage.setItem(HOST_LOGIN_INTRO_KEY,'1');else sessionStorage.removeItem(HOST_LOGIN_INTRO_KEY)}catch{}
}
function setLoginCheckTransitionPending(){
  try{sessionStorage.setItem(LOGIN_CHECK_TRANSITION_KEY,'1')}catch{}
}
function setTheme(theme){
  document.body.dataset.theme=theme;
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.content=theme==='light'?'#f1f0eb':'#090909';
}
let savedTheme='dark';
try{savedTheme=localStorage.getItem(THEME_KEY)||localStorage.getItem(LEGACY_THEME_KEY)||'dark'}catch{}
setTheme(savedTheme==='light'?'light':'dark');
if(['localhost','127.0.0.1','::1'].includes(location.hostname))$('#local-ui-preview-link').classList.remove('hidden');
$('#google-icon').innerHTML=lucide('globe',18);

function authFailureMessage(error,fallback){
  const message=typeof error?.message==='string'?error.message.trim():'';
  return message&&!/^(?:HTTP\s+\d{3}\b|failed to fetch|network error)/i.test(message)?message:fallback;
}
function setAuthMode(mode){
  authMode=mode;
  const signingUp=mode==='signup';
  $('#login-title').textContent=signingUp?'Create your LightSync account':'Sign in to LightSync';
  $('#auth-name-label').classList.toggle('hidden',!signingUp);
  $('#auth-name').classList.toggle('hidden',!signingUp);
  $('#auth-name').required=signingUp;
  $('#auth-name').disabled=!signingUp;
  $('#auth-password').autocomplete=signingUp?'new-password':'current-password';
  $('#auth-submit').textContent=signingUp?'Create account':'Sign in with email';
  $('#auth-mode-toggle').textContent=signingUp?'Already have an account? Sign in':'New to LightSync? Create an account';
  $('#auth-message').textContent=signingUp?'Create an account with your email, or continue with Google.':'Sign in with your email and password, or continue with Google.';
}
function showVerification(email){
  verificationEmail=email;
  $('#auth-options').classList.add('hidden');
  $('#verify-email-form').classList.remove('hidden');
  $('#auth-message').textContent=`Enter the verification code sent to ${email}.`;
}
async function fadeLoginCheckOut(){
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const accountCheck=$('#login-account-check');
  document.documentElement.classList.add('login-check-exit');
  await new Promise(resolve=>{
    let timeout;
    const finish=()=>{
      clearTimeout(timeout);
      accountCheck.removeEventListener('transitionend',onTransitionEnd);
      resolve();
    };
    const onTransitionEnd=event=>{
      if(event.target===accountCheck&&event.propertyName==='opacity')finish();
    };
    accountCheck.addEventListener('transitionend',onTransitionEnd);
    timeout=setTimeout(finish,loginCheckTransitionDurationMs+80);
  });
}
async function revealLoginPage(){
  const accountCheck=$('#login-account-check'),loginPage=$('#login-page'),root=document.documentElement;
  accountCheck.setAttribute('aria-busy','false');
  loginPage.hidden=false;
  await fadeLoginCheckOut();
  accountCheck.hidden=true;
  root.classList.remove('login-checking','login-check-exit');
}
async function waitForLoginCheckAnimation(){
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const remaining=loginCheckMinimumMs-(performance.now()-loginCheckStartedAt);
  if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining));
}
async function requireAuthClient(){
  if(authClient)return authClient;
  const response=await fetch('/api/auth/config',{cache:'no-store'});
  if(!response.ok)throw new Error('Could not check authentication configuration.');
  const config=await response.json();
  if(!config.enabled||typeof config.authUrl!=='string')throw new Error('LightSync sign-in is not configured on this server yet.');
  authClient=createLightSyncAuthClient(config.authUrl);
  return authClient;
}
function showSignInPrompt(emailVerified){
  $('#verify-email-form').classList.add('hidden');
  $('#auth-options').classList.remove('hidden');
  setAuthMode('signin');
  $('#auth-message').textContent=emailVerified?'Your email is verified. Sign in to continue.':'We could not confirm your sign-in. Please sign in again.';
}
async function redirectIfSignedIn({promptSignIn=false,emailVerified=false,showIntro=false,waitForCheck=false}={}){
  const client=await requireAuthClient();
  const auth=await readVerifiedAuth(client);
  if(auth.status==='unverified'){showVerification(auth.user.email||'');return false}
  if(auth.status!=='authenticated'){
    if(promptSignIn)showSignInPrompt(emailVerified);
    return false;
  }
  const response=await fetch('/api/auth/me',{headers:{Authorization:`Bearer ${auth.token}`},cache:'no-store'});
  if(!response.ok)throw new Error('Could not confirm your LightSync account.');
  const account=await response.json();
  if(!account.user){
    if(promptSignIn)showSignInPrompt(emailVerified);
    return false;
  }
  if(waitForCheck){
    await waitForLoginCheckAnimation();
    await fadeLoginCheckOut();
    if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)setLoginCheckTransitionPending();
  }
  if(showIntro)setHostLoginIntroPending(true);
  navigatingToHost=true;
  location.replace('/host');
  return true;
}
async function initialize(){
  try{
    await requireAuthClient();
    const signedIn=await redirectIfSignedIn({waitForCheck:true});
    if(signedIn)return;
    if($('#verify-email-form').classList.contains('hidden')){
      $('#auth-options').classList.remove('hidden');
      if(initialNotice)$('#auth-message').textContent=initialNotice;
    }
  }catch(error){
    $('#auth-options').classList.add('hidden');
    $('#verify-email-form').classList.add('hidden');
    $('#auth-message').textContent=authFailureMessage(error,'Managed sign-in is temporarily unavailable. Check your connection and try again shortly.');
  }finally{
    if(!navigatingToHost){
      await waitForLoginCheckAnimation();
      revealLoginPage();
    }
  }
}
async function submitAccountAuth(event){
  event.preventDefault();
  const submit=$('#auth-submit'),message=$('#auth-message'),email=$('#auth-email').value.trim(),password=$('#auth-password').value,name=$('#auth-name').value.trim();
  submit.disabled=true;
  setButtonProgress(submit,true);
  let success=false;
  message.textContent=authMode==='signup'?'Creating your account…':'Signing you in…';
  try{
    const client=await requireAuthClient();
    const result=authMode==='signup'
      ?await client.signUp.email({email,password,name})
      :await client.signIn.email({email,password});
    if(result.error)throw result.error;
    success=true;
    if(authMode==='signup'&&result.data?.user?.emailVerified!==true){
      showVerification(email);
      $('#email-verification-code').focus();
      return;
    }
    const redirected=await redirectIfSignedIn({promptSignIn:true,showIntro:true});
    if(!redirected&&authMode==='signup'){
      setAuthMode('signin');
      message.textContent='Your account is ready. Sign in to continue.';
    }
  }catch(error){
    success=false;
    message.textContent=authFailureMessage(error,'Could not complete sign-in. Check your details and try again.');
  }finally{
    submit.disabled=false;
    setButtonProgress(submit,false,success);
  }
}
async function submitEmailVerification(event){
  event.preventDefault();
  const submit=$('#verify-email-submit'),message=$('#auth-message'),email=verificationEmail||$('#auth-email').value.trim(),otp=$('#email-verification-code').value.trim();
  submit.disabled=true;
  setButtonProgress(submit,true);
  let success=false;
  message.textContent='Verifying your email…';
  try{
    const client=await requireAuthClient();
    await verifyEmailOtp(client,email,otp);
    success=true;
    $('#verify-email-form').classList.add('hidden');
    $('#auth-options').classList.remove('hidden');
    setAuthMode('signin');
    await redirectIfSignedIn({promptSignIn:true,emailVerified:true,showIntro:true});
  }catch(error){
    success=false;
    message.textContent=authFailureMessage(error,'That verification code could not be accepted. Check it and try again.');
  }finally{
    submit.disabled=false;
    setButtonProgress(submit,false,success);
  }
}
async function resendEmailVerification(){
  const button=$('#verification-resend'),message=$('#auth-message'),email=verificationEmail||$('#auth-email').value.trim();
  button.disabled=true;
  setButtonProgress(button,true);
  let success=false;
  message.textContent='Sending a new verification code…';
  try{
    const client=await requireAuthClient();
    const result=await client.emailOtp.sendVerificationOtp({email,type:'email-verification'});
    if(result.error)throw result.error;
    success=true;
    message.textContent=`A new verification code was sent to ${email}.`;
  }catch(error){
    message.textContent=authFailureMessage(error,'Could not resend the verification code. Wait a moment and try again.');
  }finally{
    button.disabled=false;
    setButtonProgress(button,false,success);
  }
}
async function signInWithGoogle(button){
  button.disabled=true;
  setButtonProgress(button,true);
  setHostLoginIntroPending(true);
  $('#auth-message').textContent='Connecting to Google…';
  try{
    const client=await requireAuthClient();
    const result=await client.signIn.social({provider:'google',callbackURL:`${location.origin}/host`});
    if(result.error)throw result.error;
  }catch(error){
    setHostLoginIntroPending(false);
    $('#auth-message').textContent=authFailureMessage(error,'Google sign-in could not be started. Try again.');
    button.disabled=false;
    setButtonProgress(button,false);
  }
}

$('#account-auth-form').addEventListener('submit',submitAccountAuth);
$('#auth-mode-toggle').addEventListener('click',()=>setAuthMode(authMode==='signup'?'signin':'signup'));
$('#google-sign-in').addEventListener('click',event=>signInWithGoogle(event.currentTarget));
$('#verify-email-form').addEventListener('submit',submitEmailVerification);
$('#verification-resend').addEventListener('click',resendEmailVerification);
if(new URLSearchParams(location.search).get('auth')==='error'){
  setHostLoginIntroPending(false);
  initialNotice='Google sign-in was cancelled or could not be completed. Try again.';
  const url=new URL(location.href);url.searchParams.delete('auth');history.replaceState(null,'',url.pathname+url.search+url.hash);
}
setAuthMode('signin');
void initialize();
