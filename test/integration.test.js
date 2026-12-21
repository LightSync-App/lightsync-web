import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createAudienceStateGate } from '../public/audience-state-gate.js';

const { privateKey, publicKey } = await generateKeyPair('EdDSA');
const publicJwk = { ...await exportJWK(publicKey), kid: 'lightsync-test-key', use: 'sig', alg: 'EdDSA' };
const authRequests = [];
const authServer = createServer((request, response) => {
  if (request.url === '/db/.well-known/jwks.json') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ keys: [publicJwk] }));
    return;
  }
  authRequests.push({ method: request.method, url: request.url, origin: request.headers.origin });
  request.resume();
  response.writeHead(200, {
    'content-type': 'application/json',
    'set-cookie': ['lightsync-test-session=managed; Path=/; HttpOnly; SameSite=Lax'],
  });
  response.end(JSON.stringify({ data: { ok: true } }));
});
authServer.listen(0, '127.0.0.1');
await once(authServer, 'listening');
const authAddress = authServer.address();
const authBase = `http://127.0.0.1:${authAddress.port}/db`;
process.env.NEON_AUTH_BASE_URL = authBase;
process.env.NEON_AUTH_JWKS_URL = `${authBase}/.well-known/jwks.json`;
test.after(() => new Promise((resolve) => authServer.close(resolve)));

async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const { port } = server.address(); await new Promise((resolve) => server.close(resolve)); return port;
}
async function waitForServer(base, child) {
  const until = Date.now() + 8000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`server exited (${child.exitCode})`);
    try { const response = await fetch(`${base}/health`); if (response.ok) return; } catch { /* startup */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready');
}
async function accountToken(sub = 'test-managed-subject', { emailVerified = true } = {}) {
  const issuer = new URL(authBase).origin;
  return new SignJWT({ email: `${sub}@example.test`, emailVerified, name: 'Test Host' })
    .setProtectedHeader({ alg: 'EdDSA', kid: publicJwk.kid })
    .setSubject(sub)
    .setIssuer(issuer)
    .setAudience(issuer)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}
async function create(base, name, sub = 'test-managed-subject', origin = base, options = {}) {
  const token = await accountToken(sub);
  const res = await fetch(`${base}/api/rooms`, { method:'POST', headers:{'content-type':'application/json',Origin:origin,Authorization:`Bearer ${token}`}, body:JSON.stringify({name,...options}) });
  const data = await res.json(); assert.equal(res.status, 200); return data;
}

test('Google Search Console verification is public without exposing other files', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const verification=await fetch(`${base}/google7e1c7f5c74fd1ae2.html`);
  assert.equal(verification.status,200);
  assert.equal(verification.headers.get('content-type'),'text/html; charset=utf-8');
  assert.equal(await verification.text(),'google-site-verification: google7e1c7f5c74fd1ae2.html');
  assert.equal(verification.headers.get('x-content-type-options'),'nosniff');
  assert.equal((await fetch(`${base}/src/server.js`)).status,404);
  assert.equal((await fetch(`${base}/api/operator/state`)).status,401);
});

test('sitemap lists only canonical indexable pages and robots references it', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const sitemapResponse=await fetch(`${base}/sitemap.xml`);
  assert.equal(sitemapResponse.status,200);
  assert.equal(sitemapResponse.headers.get('content-type'),'application/xml; charset=utf-8');
  const sitemap=await sitemapResponse.text();
  assert.match(sitemap,/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">[\s\S]*<\/urlset>\n$/);
  const locations=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match)=>match[1]);
  assert.deepEqual(locations,[`${base}/`,`${base}/privacy`,`${base}/terms`]);
  const lastmods=[...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((match)=>match[1]);
  assert.deepEqual(lastmods,['2026-12-18','2026-12-18','2026-12-18']);
  assert.doesNotMatch(sitemap,/changefreq|priority|\/login|\/host|\/api\/|\/join\//);
  const robotsResponse=await fetch(`${base}/robots.txt`);
  assert.equal(robotsResponse.status,200);
  assert.equal(robotsResponse.headers.get('content-type'),'text/plain; charset=utf-8');
  assert.equal(await robotsResponse.text(),`User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`);
});

test('Managed Auth protects room creation and proxies same-origin auth requests', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test',GOOGLE_CLIENT_ID:'',GOOGLE_CLIENT_SECRET:'',GOOGLE_CALLBACK_URL:''},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const config=await (await fetch(`${base}/api/auth/config`)).json();assert.deepEqual(config,{enabled:true,authUrl:`${base}/api/auth`});
  const me=await fetch(`${base}/api/auth/me`);assert.deepEqual(await me.json(),{enabled:true,user:null,legacyMigrationRequired:false});
  const authenticated=await fetch(`${base}/api/auth/me`,{headers:{Authorization:`Bearer ${await accountToken('verified-account')}`}});
  const authenticatedBody=await authenticated.json();assert.equal(authenticated.status,200);assert.equal(authenticatedBody.user.sub,'verified-account');assert.equal(authenticatedBody.user.email,'verified-account@example.test');
  const anonymous=await fetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json',Origin:base},body:JSON.stringify({name:'No account'})});assert.equal(anonymous.status,401);
  const unverifiedToken=await accountToken('unverified-account',{emailVerified:false});
  const unverified=await fetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json',Origin:base,Authorization:`Bearer ${unverifiedToken}`},body:JSON.stringify({name:'Unverified account'})});assert.equal(unverified.status,401);
  const missingOrigin=await fetch(`${base}/api/auth/sign-up/email`,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});assert.equal(missingOrigin.status,403);
  const wrongOrigin=await fetch(`${base}/api/auth/sign-up/email`,{method:'POST',headers:{'content-type':'application/json',Origin:'https://attacker.example'},body:'{}'});assert.equal(wrongOrigin.status,403);
  const proxied=await fetch(`${base}/api/auth/sign-up/email`,{method:'POST',headers:{'content-type':'application/json',Origin:base},body:JSON.stringify({email:'host@example.test'})});
  assert.equal(proxied.status,200);assert.match(proxied.headers.get('set-cookie'),/HttpOnly/);assert.deepEqual(await proxied.json(),{data:{ok:true}});
  assert.deepEqual(authRequests.at(-1),{method:'POST',url:'/db/sign-up/email',origin:base});
});

test('saved shows keep their room code and reopen with the saved safe configuration', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`,token=await accountToken();
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,DATABASE_URL:'',NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Friday lights','test-managed-subject',base,{screenMode:true});assert.equal(created.room.torchEnabled,true,'guest effects are enabled by default for a new show');assert.equal(created.room.enhancedProtection,false,'enhanced protection remains opt-in');assert.equal(created.room.screenMode,true);assert.equal(created.room.effect,'solid');assert.equal(created.room.rate,0);
  const invalidOutput=await fetch(`${base}/api/rooms`,{method:'POST',headers:{'content-type':'application/json',Origin:base,Authorization:`Bearer ${await accountToken()}`},body:JSON.stringify({name:'Invalid output',screenMode:'screen'})});assert.equal(invalidOutput.status,400);
  const qrUnauthorized=await fetch(`${base}/api/operator/qr.svg`);assert.equal(qrUnauthorized.status,401);
  const qrResponse=await fetch(`${base}/api/operator/qr.svg`,{headers:{Authorization:`Bearer ${created.token}`}});
  assert.equal(qrResponse.status,200);assert.match(qrResponse.headers.get('content-type'),/image\/svg\+xml/);assert.match(await qrResponse.text(),/^<svg\b/);
  const headers={Authorization:`Bearer ${token}`,Origin:base,'Content-Type':'application/json'};
  const mutationHeaders={Authorization:`Bearer ${token}`,Origin:base};
  const libraryResponse=await fetch(`${base}/api/account/shows`,{headers});assert.equal(libraryResponse.status,200);
  const library=await libraryResponse.json();assert.equal(library.persistence,'temporary');assert.equal(library.shows.length,1);
  const saved=library.shows[0];assert.equal(saved.name,'Friday lights');assert.equal(saved.activeRoom.code,created.room.id);assert.equal(saved.roomCode,created.room.id);
  const otherHeaders={Authorization:`Bearer ${await accountToken('another-account')}`,Origin:base};
  const wrongContinue=await fetch(`${base}/api/account/shows/${saved.id}/continue`,{method:'POST',headers:otherHeaders});assert.equal(wrongContinue.status,404,await wrongContinue.text());
  const wrongDelete=await fetch(`${base}/api/account/shows/${saved.id}`,{method:'DELETE',headers:otherHeaders});assert.equal(wrongDelete.status,404,await wrongDelete.text());
  const changed=await fetch(`${base}/api/operator/command`,{method:'POST',headers:{Authorization:`Bearer ${created.token}`,'Content-Type':'application/json'},body:JSON.stringify({command:'screen-colors',commandId:1,screenColor:'#6f54e8',accentColor:'#28d7bf'})});
  assert.equal(changed.status,200);
  const selectedOutput=await fetch(`${base}/api/operator/command`,{method:'POST',headers:{Authorization:`Bearer ${created.token}`,'Content-Type':'application/json'},body:JSON.stringify({command:'screen-mode',commandId:2,enabled:false})});assert.equal(selectedOutput.status,200);
  const rotatedResponse=await fetch(`${base}/api/operator/rotate-code`,{method:'POST',headers:{Authorization:`Bearer ${created.token}`}});assert.equal(rotatedResponse.status,200);
  const rotated=await rotatedResponse.json();assert.notEqual(rotated.room.id,created.room.id);
  assert.equal((await fetch(`${base}/api/rooms/${created.room.id}`)).status,404,'rotating the saved code deactivates the old one');
  const rotatedLibrary=await (await fetch(`${base}/api/account/shows`,{headers})).json();assert.equal(rotatedLibrary.shows[0].roomCode,rotated.room.id);
  const ended=await fetch(`${base}/api/operator/close`,{method:'POST',headers:{Authorization:`Bearer ${rotated.token}`}});assert.equal(ended.status,200);
  assert.equal((await fetch(`${base}/api/rooms/${rotated.room.id}`)).status,404,'the code is inactive while the room is closed');
  const closedLibrary=await (await fetch(`${base}/api/account/shows`,{headers})).json();assert.equal(closedLibrary.shows[0].roomCode,rotated.room.id);assert.equal(closedLibrary.shows[0].activeRoom,null);
  const reopenedResponse=await fetch(`${base}/api/account/shows/${saved.id}/continue`,{method:'POST',headers:mutationHeaders});assert.equal(reopenedResponse.status,200);
  const reopened=await reopenedResponse.json();assert.equal(reopened.room.id,rotated.room.id);assert.equal(new URL(reopened.url).pathname,`/join/${rotated.room.id}`);assert.equal(reopened.room.status,'idle');assert.equal(reopened.room.audience,0);assert.equal(reopened.room.screenColor,'#6f54e8');assert.equal(reopened.room.accentColor,'#28d7bf');assert.equal(reopened.room.torchEnabled,true);assert.equal(reopened.room.screenMode,false);assert.equal(reopened.room.enhancedProtection,false);assert.equal(reopened.room.effect,'solid');assert.equal(reopened.room.rate,0);
  const removed=await fetch(`${base}/api/account/shows/${saved.id}`,{method:'DELETE',headers:mutationHeaders});assert.equal(removed.status,200);
  assert.equal((await (await fetch(`${base}/api/account/shows`,{headers})).json()).shows.length,0);
  assert.equal((await fetch(`${base}/api/rooms/${reopened.room.id}`)).status,200,'deleting a saved setup does not close its active room');
});

test('expired saved rooms reopen with their reserved code', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`,token=await accountToken();
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,DATABASE_URL:'',NODE_ENV:'test',LIGHTSYNC_TEST_ROOM_TTL_MS:'1000'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Pep rally');
  const headers={Authorization:`Bearer ${token}`,Origin:base};
  const library=await (await fetch(`${base}/api/account/shows`,{headers})).json();
  const saved=library.shows[0];assert.equal(saved.roomCode,created.room.id);
  const expiryDeadline=Date.now()+5000;
  while(Date.now()<expiryDeadline&&(await fetch(`${base}/api/rooms/${created.room.id}`)).status!==404)await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal((await fetch(`${base}/api/rooms/${created.room.id}`)).status,404,'expired room stops accepting guests');
  const reopenedResponse=await fetch(`${base}/api/account/shows/${saved.id}/continue`,{method:'POST',headers});
  assert.equal(reopenedResponse.status,200);
  const reopened=await reopenedResponse.json();assert.equal(reopened.room.id,created.room.id);assert.equal(reopened.room.status,'idle');
});

function connect(base, role, room, token, extra = {}) {
  const ws = new WebSocket(base.replace('http','ws') + '/ws', { headers: { Origin: base } });
  ws.__messages=[];ws.__waiters=[];ws.__closed=false;ws.on('close',code=>{ws.__closed=true;ws.__closeCode=code});
  ws.on('message',raw=>{let msg;try{msg=JSON.parse(raw.toString())}catch{return}const waiter=ws.__waiters.find(w=>w.predicate(msg));if(waiter){clearTimeout(waiter.timer);ws.__waiters.splice(ws.__waiters.indexOf(waiter),1);waiter.resolve(msg)}else ws.__messages.push(msg)});
  return new Promise((resolve,reject)=>{ws.once('error',reject);ws.once('open',()=>{ws.send(JSON.stringify({type:'hello',role,room,...(token?{token}:{}),...extra}));resolve(ws)});});
}
function resignToken(token, secret, exp) {
  const [body] = token.split('.'), claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  claims.exp = exp;
  const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${encoded}.${crypto.createHmac('sha256', secret).update(encoded).digest('base64url')}`;
}
function nextMessage(ws, predicate=()=>true, timeout=2500) {
  const index=ws.__messages.findIndex(predicate);if(index>=0)return Promise.resolve(ws.__messages.splice(index,1)[0]);
  return new Promise((resolve,reject)=>{const waiter={predicate,resolve,timer:setTimeout(()=>{ws.__waiters.splice(ws.__waiters.indexOf(waiter),1);reject(new Error(`timed out waiting for WebSocket message; queued=${JSON.stringify(ws.__messages)}`))},timeout)};ws.__waiters.push(waiter)});
}

test('HTTP and WebSocket room lifecycle, timing, reconnect, and authorization', async (t) => {
  const port=await freePort(), base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());
  await waitForServer(base,child);
  const health=await (await fetch(`${base}/health`)).json(); assert.equal(health.ok,true);assert.ok(health.process.rssBytes>0);assert.ok(Number.isFinite(health.process.eventLoopDelayMeanMs));
  const securityHeaders=await fetch(base);assert.equal(securityHeaders.headers.get('x-content-type-options'),'nosniff');assert.equal(securityHeaders.headers.get('x-frame-options'),'DENY');assert.equal(securityHeaders.headers.get('cross-origin-opener-policy'),'same-origin');assert.equal(securityHeaders.headers.get('cache-control'),'no-store');assert.match(securityHeaders.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.match(securityHeaders.headers.get('content-security-policy'),/style-src 'self' https:\/\/fonts\.googleapis\.com/);assert.match(securityHeaders.headers.get('content-security-policy'),/font-src 'self' https:\/\/fonts\.gstatic\.com/);assert.doesNotMatch(securityHeaders.headers.get('content-security-policy'),/unsafe-inline/);assert.equal(securityHeaders.headers.get('access-control-allow-origin'),null);
  const home=await fetch(base);assert.equal(home.status,200);const homeHtml=await home.text();assert.match(homeHtml,/home-hero/);assert.match(homeHtml,/Host a show/);assert.match(homeHtml,/href="\/login"/);assert.match(homeHtml,/Six-digit show code/);assert.match(homeHtml,/theme-toggle/);assert.match(homeHtml,/How it works/);
  const loginPage=await fetch(`${base}/login`);assert.equal(loginPage.status,200);assert.equal(loginPage.headers.get('cache-control'),'no-store');const loginHtml=await loginPage.text();assert.match(loginHtml,/type="module" src="\/assets\/login\.js(?:\?[^\"]*)?"/);assert.match(loginHtml,/aria-label="LightSync home"><span class="brand-icon" aria-hidden="true">Ls<\/span><\/a>/);assert.doesNotMatch(loginHtml,/class="login-nav"|aria-label="Account navigation"/);assert.match(loginHtml,/id="login-account-check"[^>]*role="status"[^>]*aria-live="polite"/);assert.match(loginHtml,/class="login-check-logo host-login-intro-logo"/);assert.match(loginHtml,/class="login-check-orb login-check-orb-violet"/);assert.match(loginHtml,/Checking your LightSync Account/);assert.match(loginHtml,/class="login-check-progress"/);assert.doesNotMatch(loginHtml,/login-check-panel/);assert.match(loginHtml,/id="login-page" class="operator-shell" hidden/);assert.doesNotMatch(loginHtml,/class="brand-light"/);assert.match(loginHtml,/family=Inter:wght@800/);assert.match(loginHtml,/Sign in to LightSync/);assert.match(loginHtml,/Sign in with email/);assert.match(loginHtml,/New to LightSync\? Create an account/);assert.match(loginHtml,/Other Options/);assert.match(loginHtml,/id="account-auth-form"/);assert.match(loginHtml,/type="email"/);assert.match(loginHtml,/type="password"/);assert.match(loginHtml,/id="verify-email-form"/);assert.match(loginHtml,/id="google-icon"/);assert.doesNotMatch(loginHtml,/google-g-logo\.png/);assert.match(loginHtml,/Continue with Google/);assert.match(loginHtml,/href="\/host"/);
  const hostPage=await fetch(`${base}/host`);assert.equal(hostPage.status,200);const hostHtml=await hostPage.text();assert.match(hostHtml,/Guests can join automatically before or during the show/);assert.match(hostHtml,/BEST ROUND TRIP/);assert.match(hostHtml,/ROOM CLOCK MAP/);assert.doesNotMatch(hostHtml,/id="sync-start"/);assert.doesNotMatch(hostHtml,/custom-effect-step-form|custom-effect-timeline|custom-effect-maker/i);assert.match(hostHtml,/class="card color-palette-card"/);assert.doesNotMatch(hostHtml,/effect-node-canvas|effect-graph-card/);assert.match(hostHtml,/id="keyframe-timeline-window-content"/);assert.match(hostHtml,/type="module" src="\/assets\/operator\.js\?v=operator-ui-motion-15"/);assert.match(hostHtml,/id="effects-studio-follow-playhead"[^>]*aria-pressed="true"/);assert.match(hostHtml,/id="effects-studio-property-energy-levels"[^>]*aria-label="Cycle interval energy"/);assert.match(hostHtml,/src="\/assets\/host-intro-bootstrap\.js/);assert.match(hostHtml,/id="host-login-intro"/);assert.match(hostHtml,/<svg id="host-login-intro-logo" class="host-login-intro-logo" viewBox="0 0 160 160" aria-hidden="true">/);assert.match(hostHtml,/<text class="host-login-intro-outline"[^>]*>Ls<\/text>/);assert.match(hostHtml,/<text class="host-login-intro-fill"[^>]*>Ls<\/text>/);assert.match(hostHtml,/id="host-auth-guard"/);assert.doesNotMatch(hostHtml,/id="account-auth-form"/);assert.doesNotMatch(hostHtml,/id="verify-email-form"/);assert.doesNotMatch(hostHtml,/Continue with Google/);assert.doesNotMatch(hostHtml,/fancam/i);
  const reconnectModule=await fetch(`${base}/assets/operator-connection.js`);assert.equal(reconnectModule.status,200);assert.match(reconnectModule.headers.get('content-type'),/javascript/);assert.match(await reconnectModule.text(),/classifyOperatorDisconnect/);const lucideModule=await fetch(`${base}/assets/lucide.js`);assert.equal(lucideModule.status,200);assert.match(await lucideModule.text(),/globe:/);
  const safetyModule=await fetch(`${base}/assets/safety.js`);assert.equal(safetyModule.status,200);assert.match(await safetyModule.text(),/export function sampleTorch/);const torchActuator=await fetch(`${base}/assets/torch-actuator.js`);assert.equal(torchActuator.status,200);assert.match(await torchActuator.text(),/while \(track && track.readyState !== 'ended' && desired !== enabled\)/);const audienceLifecycle=await fetch(`${base}/assets/audience-lifecycle.js`);assert.equal(audienceLifecycle.status,200);const audienceLifecycleText=await audienceLifecycle.text();assert.match(audienceLifecycleText,/createAudienceLifecycle/);assert.match(audienceLifecycleText,/createHoldToConfirm/);assert.match(audienceLifecycleText,/bindHoldToConfirm/);assert.match(audienceLifecycleText,/completeAudienceDeparture/);assert.match(audienceLifecycleText,/PERFORMING/);
  const homeModule=await fetch(`${base}/assets/home.js`);assert.equal(homeModule.status,200);assert.match(await homeModule.text(),/setTheme/);const loginModule=await fetch(`${base}/assets/login.js`);assert.equal(loginModule.status,200);const loginModuleText=await loginModule.text();assert.match(loginModuleText,/signIn\.email/);assert.match(loginModuleText,/signIn\.social\(\{provider:'google'/);assert.match(loginModuleText,/lightsync\.host-login-intro\.v1/);assert.match(loginModuleText,/login-account-check/);assert.match(loginModuleText,/navigatingToHost=true/);  const operatorModule=await fetch(`${base}/assets/operator.js`);assert.equal(operatorModule.status,200);const operatorModuleText=await operatorModule.text();assert.match(operatorModuleText,/readVerifiedAuth/);assert.match(operatorModuleText,/from '\.\/section-name\.js'/);assert.doesNotMatch(operatorModuleText,/authClient\.token\(/);const sectionNameModule=await fetch(`${base}/assets/section-name.js`);assert.equal(sectionNameModule.status,200);assert.match(await sectionNameModule.text(),/isValidSectionName/);const diagnosticsModule=await fetch(`${base}/assets/operator-diagnostics.js`);assert.equal(diagnosticsModule.status,200);assert.match(await diagnosticsModule.text(),/createOperatorDiagnosticsRecorder/);const authSessionModule=await fetch(`${base}/assets/auth-session.js`);assert.equal(authSessionModule.status,200);assert.match(await authSessionModule.text(),/api\/auth\/token/);
  const styles=await fetch(`${base}/assets/styles.css`);assert.equal(styles.status,200);const stylesText=await styles.text();assert.match(stylesText,/operator-page\[data-ambient=running\]/);assert.match(stylesText,/home-page\[data-theme=light\]/);assert.match(stylesText,/home-primary-action[^}]*border-radius:0/);assert.match(stylesText,/host-login-intro\.is-exiting \.host-login-intro-scale[^}]*filter:blur\(2px\)/);assert.match(stylesText,/\.host-login-intro-logo\{[^}]*width:clamp\(100px,13vh,140px\)/);assert.match(stylesText,/host-login-outline-draw/);assert.match(stylesText,/host-login-fill-up/);assert.match(stylesText,/stroke-dasharray:900/);assert.doesNotMatch(stylesText,/repeating-linear-gradient\(to bottom,#000 0 1px/);assert.match(stylesText,/\.brand-icon\{[^}]*font:800 25px/);assert.match(stylesText,/\.home-page \.home-topbar \.brand-icon:after\{content:none!important\}/);assert.match(stylesText,/prefers-reduced-motion:reduce[^}]*animation:none!important/);
  const audienceTheme=await fetch(`${base}/assets/audience-theme.css?v=audience-experience-2`);assert.equal(audienceTheme.status,200);assert.match(audienceTheme.headers.get('content-type'),/text\/css/);assert.equal(audienceTheme.headers.get('cache-control'),'public, max-age=31536000, immutable');const audienceThemeText=await audienceTheme.text();assert.match(audienceThemeText,/--aud-accent: #b9ead6/);assert.match(audienceThemeText,/body\.audience-page\.screen-light-on \.audience-output\s*\{\s*background:\s*var\(--audience-light-color/);assert.match(audienceThemeText,/prefers-reduced-motion: reduce/);assert.match(audienceThemeText,/audience-light-toggle/);
  const icon=await fetch(`${base}/favicon.svg`);assert.equal(icon.status,200);assert.match(icon.headers.get('content-type'),/image\/svg\+xml/);const iconSvg=await icon.text();assert.match(iconSvg,/font-family="Inter, Arial, sans-serif"/);assert.match(iconSvg,/font-weight="800"/);assert.match(iconSvg,/linearGradient/);assert.match(iconSvg,/>Ls<\/text>/);assert.doesNotMatch(iconSvg,/#e52dc7|5865f2/);const previewQr=await fetch(`${base}/assets/preview-qr.svg`);assert.equal(previewQr.status,200);assert.match(previewQr.headers.get('content-type'),/image\/svg\+xml/);assert.match(await previewQr.text(),/^<svg\b/);const introBootstrap=await fetch(`${base}/assets/host-intro-bootstrap.js`);assert.equal(introBootstrap.status,200);assert.match(introBootstrap.headers.get('content-type'),/javascript/);assert.match(await introBootstrap.text(),/host-login-intro-pending/);for(const asset of ['keyframe-editor.js','controller-workspace.js','lucide.js','torch-actuator.js','ui-motion.js'])assert.equal((await fetch(`${base}/assets/${asset}`)).status,200);  assert.equal((await fetch(`${base}/assets/custom-effect-maker.js`)).status,404);
  const effectsStudio=await fetch(`${base}/assets/effects-studio.js`);assert.equal(effectsStudio.status,200);assert.match(await effectsStudio.text(),/export function initializeEffectsStudio/);
  assert.match(loginModuleText,/fadeLoginCheckOut/);assert.match(loginModuleText,/lightsync\.login-check-transition\.v1/);assert.match(stylesText,/html\.login-checking\.login-check-exit \.login-account-check/);assert.match(stylesText,/html\.login-check-arriving body/);const loginArrivalBootstrap=await fetch(`${base}/assets/host-intro-bootstrap.js`);assert.match(await loginArrivalBootstrap.text(),/login-check-arriving/);
  for(const path of ['/.git/config','/.env','/src/server.js','/assets/server.js','/assets/operator.js.map','/assets/google-g-logo.png'])assert.equal((await fetch(`${base}${path}`)).status,404);
  const roomA=await create(base,'Pep rally'),roomB=await create(base,'Senior night');
  assert.match(roomA.room.id,/^\d{6}$/);assert.match(roomA.url,/\/join\/\d{6}$/);assert.match(roomA.qr,/^data:image\/png;base64,/);
  const joinPage=await fetch(roomA.url);assert.equal(joinPage.status,200);const joinHtml=await joinPage.text();assert.match(joinHtml,/Photosensitivity notice/);assert.match(joinHtml,/id="show-tab"[^>]*aria-label="Show"/);assert.match(joinHtml,/id="settings-tab"[^>]*aria-label="Settings"/);assert.match(joinHtml,/id="leave"[^>]*aria-describedby="leave-help leave-status"[^>]*hidden/);assert.match(joinHtml,/id="leave-progress"[^>]*aria-label="Leave confirmation progress"/);assert.match(joinHtml,/Hold the Leave button for 1\.2 seconds to confirm/);assert.match(joinHtml,/role="region" aria-live="polite" aria-labelledby="finished-title"/);assert.match(joinHtml,/id="finished-retry"/);assert.doesNotMatch(joinHtml,/id="local-stop"|id="immersive-toggle"|fancam/i);
  const unauthorized=await fetch(`${base}/api/operator/state`);assert.equal(unauthorized.status,401);assert.equal((await fetch(`${base}/api/operator/fancam/clips`)).status,404);assert.equal((await fetch(`${base}/api/fancam/submit`)).status,404);
  const getRoom=await fetch(`${base}/api/rooms/${roomA.room.id}`);const roomLookup=await getRoom.json();assert.equal(roomLookup.room.name,'Pep rally');assert.equal(roomLookup.room.instance,roomA.room.instance,'the authoritative room lookup must bootstrap the audience instance UUID');
  let audience=await connect(base,'audience',roomA.room.id);
  const welcome=await nextMessage(audience,m=>m.type==='welcome');assert.equal(welcome.state.name,'Pep rally');assert.equal('participantToken' in welcome,false);
  assert.equal(typeof welcome.state.instance,'string');
  const beforeAudienceAttacks=(await (await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomA.token}`}})).json()).state;
  const audienceAttacks=[['start'],['resume'],['sync-start'],['sync-stop'],['pause'],['stop'],['effect',{effect:'solid',rate:.5}],['rate',{value:.5}],['protection',{enabled:false,acknowledgedRisk:true}],['torch',{enabled:true}],['screen-mode',{enabled:true}],['screen-colors',{screenColor:'#ff0000',accentColor:'#00ff00'}],['marquee',{text:'<img src=x onerror=alert(1)>'}]];
  for(const [command,payload={}] of audienceAttacks){const guest=await connect(base,'audience',roomA.room.id);await nextMessage(guest,m=>m.type==='welcome');guest.send(JSON.stringify({type:'command',command,commandId:1,...payload}));assert.equal((await once(guest,'close'))[0],1008)}
  const afterAudienceAttacks=(await (await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomA.token}`}})).json()).state;assert.equal(afterAudienceAttacks.status,beforeAudienceAttacks.status);assert.equal(afterAudienceAttacks.effect,beforeAudienceAttacks.effect);assert.equal(afterAudienceAttacks.torchEnabled,beforeAudienceAttacks.torchEnabled);
  assert.equal((await fetch(`${base}/api/operator/command`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({command:'stop',commandId:1})})).status,401);
  assert.equal((await fetch(`${base}/api/operator/close`,{method:'POST'})).status,401);assert.equal((await fetch(`${base}/api/rooms/${roomA.room.id}`)).status,200);
  audience.send(JSON.stringify({type:'sync',clientSent:123456789.5}));
  const sync=await nextMessage(audience,m=>m.type==='sync');assert.equal(sync.clientSent,123456789.5);assert.ok(sync.serverSent>=sync.serverReceived);
  const unauthSync = new WebSocket(base.replace('http','ws') + '/ws', { headers: { Origin: 'https://evil.example' } });
  const originResponse=await new Promise((resolve) => { unauthSync.once('error', resolve); unauthSync.once('unexpected-response', (_req, response) => resolve(response)); });assert.equal(originResponse.statusCode,403);
  const unjoined = new WebSocket(base.replace('http','ws') + '/ws', { headers: { Origin: base } });
  await once(unjoined, 'open');unjoined.send(JSON.stringify({ type: 'sync', clientSent: performance.now() }));
  const unjoinedClose = await once(unjoined, 'close');assert.equal(unjoinedClose[0], 1008);
  const binary = new WebSocket(base.replace('http','ws') + '/ws', { headers: { Origin: base } });await once(binary,'open');binary.send(Buffer.from([1,2,3]));assert.equal((await once(binary,'close'))[0],1003);
  const malformed = new WebSocket(base.replace('http','ws') + '/ws', { headers: { Origin: base } });await once(malformed,'open');malformed.send('{');assert.equal((await once(malformed,'close'))[0],1007);
  const oversized = new WebSocket(base.replace('http','ws') + '/ws', { headers: { Origin: base } });await once(oversized,'open');oversized.send('x'.repeat(8193));assert.equal((await once(oversized,'close'))[0],1009);
  const flood = await connect(base,'audience',roomA.room.id);await nextMessage(flood,m=>m.type==='welcome');for(let i=0;i<201;i++)flood.send(JSON.stringify({type:'sync',clientSent:performance.now()}));assert.equal((await once(flood,'close'))[0],1008);
  const invalidCommand = await fetch(`${base}/api/operator/command`, { method: 'POST', headers: { Authorization: `Bearer ${roomA.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ command: 'torch', enabled: 'false' }) });assert.equal(invalidCommand.status,400);
  const operator=await connect(base,'operator',roomA.room.id,roomA.token);
  const stateWithGuest=await nextMessage(operator,m=>m.state?.waiting===1);assert.equal(stateWithGuest.state.id,roomA.room.id);
  operator.send(JSON.stringify({type:'command',command:'torch',enabled:'false',commandId:10}));const rejectedCommand=await nextMessage(operator,m=>m.type==='error'&&m.message==='Invalid command structure');assert.equal(rejectedCommand.command,'torch');assert.equal(rejectedCommand.commandId,10);
  const initialSequence=stateWithGuest.state.sequence;assert.ok(Number.isSafeInteger(initialSequence));
  operator.send(JSON.stringify({type:'command',command:'effect',effect:'twinkle',commandId:11}));
  const effectState=await nextMessage(operator,m=>m.state?.effect==='twinkle');assert.ok(effectState.state.sequence>initialSequence);
  const firstEffectAck=await nextMessage(operator,m=>m.type==='ack'&&m.commandId===11);assert.notEqual(firstEffectAck.duplicate,true);
  operator.send(JSON.stringify({type:'command',command:'effect',effect:'beacon',commandId:11}));
  const duplicate=await nextMessage(operator,m=>m.type==='ack'&&m.commandId===11);assert.equal(duplicate.duplicate,true);
  const operatorReconnect=await connect(base,'operator',roomA.room.id,roomA.token);await nextMessage(operatorReconnect,m=>m.type==='welcome');operatorReconnect.send(JSON.stringify({type:'command',command:'effect',effect:'beacon',commandId:11}));const replay=await nextMessage(operatorReconnect,m=>m.type==='ack'&&m.commandId===11);assert.equal(replay.duplicate,true);operatorReconnect.close();
  await new Promise(resolve=>setTimeout(resolve,60));let uiCommandId=12;for(const [command,payload] of [['rate',{value:.7}],['protection',{enabled:true}],['torch',{enabled:true}],['torch',{enabled:false}],['screen-mode',{enabled:true}],['screen-colors',{screenColor:'#ff315a',accentColor:'#ffd21f'}],['screen-mode',{enabled:false}],['marquee',{text:'UI contract'}]]){operator.send(JSON.stringify({type:'command',command,commandId:uiCommandId++,...payload}));await nextMessage(operator,m=>m.type==='ack'&&m.command===command);await new Promise(resolve=>setTimeout(resolve,60))}
  assert.equal((await (await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomA.token}`}})).json()).state.effect,'twinkle');
  operator.send(JSON.stringify({type:'command',command:'effect',effect:'solid',commandId:20}));
  const solidState=await nextMessage(operator,m=>m.state?.effect==='solid');assert.equal(solidState.state.rate,0);
  await new Promise((resolve)=>setTimeout(resolve,60));
  operator.send(JSON.stringify({type:'command',command:'effect',effect:'pulse',rate:1.2,commandId:21}));
  const pulseState=await nextMessage(operator,m=>m.state?.effect==='pulse');assert.equal(pulseState.state.rate,1.2,'changing away from Solid must accept a valid normalized effect rate');
  operator.send(JSON.stringify({type:'command',command:'sync-start',commandId:22}));
  const testStarted=await nextMessage(audience,m=>m.state?.syncTest?.active);assert.equal(testStarted.state.syncTest.testId,1);
  await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-start');
  audience.send(JSON.stringify({type:'confirm-sync',testId:1}));
  const joined=await nextMessage(audience,m=>m.type==='joined');assert.equal(joined.state.audience,1);assert.equal(typeof joined.reconnectToken,'string');
  await nextMessage(operator,m=>m.state?.audience===1&&m.state?.waiting===0);
  await new Promise((resolve)=>setTimeout(resolve,60));
  operator.send(JSON.stringify({type:'command',command:'sync-stop',commandId:23}));
  await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-stop');
  await new Promise((resolve)=>setTimeout(resolve,60));
  operator.send(JSON.stringify({type:'command',command:'start',commandId:24}));
  const started=await nextMessage(audience,m=>m.state?.status==='running');assert.ok(started.state.startedAt>0);
  const protocolGate=createAudienceStateGate(roomA.room.id, roomA.room.instance);assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(started.state))),true);
  await new Promise((resolve)=>setTimeout(resolve,60));
  const livePlan={durationMs:3_000,anchorMs:4_000,cues:[{at:0,effect:'pulse',rate:1,screenColor:'#ff315a',accentColor:'#ffd21f',group:null}]};
  operator.send(JSON.stringify({type:'command',command:'show-plan',plan:livePlan,commandId:25}));
  const livePlanState=await nextMessage(audience,m=>m.state?.showPlan?.cues?.[0]?.screenColor==='#ff315a');
  assert.equal(livePlanState.state.status,'running');assert.equal(livePlanState.state.startedAt,started.state.startedAt);assert.equal(livePlanState.state.epoch,started.state.epoch);
  await nextMessage(operator,m=>m.type==='ack'&&m.command==='show-plan');
  await new Promise(resolve=>setTimeout(resolve,3_900));const anchoredLiveState=await(await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomA.token}`} })).json();assert.equal(anchoredLiveState.state.status,'running','an offset timeline must receive its full duration after the anchor');
  const loopingPlan={durationMs:1_500,loop:true,clips:[
    {at:0,endAt:1_000,effect:'pulse',rate:1.2,screenColor:'#ff315a',accentColor:'#ffd21f',group:null},
  ]};
  operator.send(JSON.stringify({type:'command',command:'show-plan',plan:loopingPlan,commandId:26}));
  const loopingAck=await nextMessage(operator,m=>(m.type==='ack'||m.type==='error')&&m.commandId===26);
  assert.equal(loopingAck.type,'ack',loopingAck.message||'looping effect plans should be accepted');
  await nextMessage(audience,m=>m.state?.showPlan?.loop===true);
  await new Promise(resolve=>setTimeout(resolve,1_600));
  const stillLooping=await(await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomA.token}`}})).json();
  assert.equal(stillLooping.state.status,'running','a selected custom effect keeps the show running across score loops');
  await new Promise(resolve=>setTimeout(resolve,60));
  operator.send(JSON.stringify({type:'command',command:'marquee',text:'GO TEAM!',commandId:27}));
  await nextMessage(operator,m=>m.type==='ack'&&m.command==='marquee');
  const messageState=await nextMessage(audience,m=>m.state?.marquee==='GO TEAM!');assert.equal(messageState.state.marquee,'GO TEAM!');
  audience.close();if(!audience.__closed)await once(audience,'close');
  audience=await connect(base,'audience',roomA.room.id,undefined,{reconnectToken:joined.reconnectToken});const reconnected=await nextMessage(audience,m=>m.type==='welcome');
  assert.equal(reconnected.state.status,'running');assert.equal(reconnected.state.marquee,'GO TEAM!');assert.equal(typeof reconnected.audienceIndex,'number');assert.equal(reconnected.state.waiting,0);
  const late=await connect(base,'audience',roomA.room.id);const lateState=await nextMessage(late,m=>m.type==='welcome');assert.equal(lateState.state.status,'running');
  operator.send(JSON.stringify({type:'command',command:'pause',commandId:28}));
  const paused=await nextMessage(audience,m=>m.state?.status==='paused');assert.equal(paused.state.status,'paused');
  assert.ok(paused.state.pausedAt>=0,'pause must preserve the show timestamp');
  assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(paused.state))),true);
  assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(started.state))),false,'a delayed active snapshot must not replace the paused snapshot');
  operator.send(JSON.stringify({type:'command',command:'resume',commandId:29}));
  const resumed=await nextMessage(audience,m=>m.state?.status==='running');assert.equal(resumed.state.status,'running');assert.equal(resumed.state.pausedAt,0);assert.equal(resumed.state.torchEnabled,false,'Resume restores the saved room output setting after Pause');
  const otherOperator=await connect(base,'operator',roomB.room.id,roomA.token);
  if(!otherOperator.__closed)await once(otherOperator,'close');assert.equal(otherOperator.__closed,true);
  const cross=await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomA.token}`}});assert.equal((await cross.json()).state.id,roomA.room.id);
  operator.send(JSON.stringify({type:'command',command:'stop',commandId:30}));
  const ended=await nextMessage(audience,m=>m.type==='stop');assert.equal(ended.state.status,'idle');
  assert.equal(ended.state.torchEnabled,false,'Stop must disable audience light output');
  assert.equal(ended.state.syncTest.completed,false,'a stopped show requires a fresh sync test before starting again');
  assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(ended.state))),true);
  assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(resumed.state))),false,'a delayed running snapshot must not replace the newer stopped state');
  audience.close();if(!audience.__closed)await once(audience,'close');
  audience=await connect(base,'audience',roomA.room.id,undefined,{reconnectToken:joined.reconnectToken});
  const recoveredAfterStop=await nextMessage(audience,m=>m.type==='welcome');
  assert.equal(recoveredAfterStop.state.status,'idle');
  assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(recoveredAfterStop.state))),true);
  assert.equal(protocolGate.accept(JSON.parse(JSON.stringify(started.state))),false,'reconnect recovery must not allow an old active snapshot');
  operator.send(JSON.stringify({type:'command',command:'start',commandId:31}));
  const restarted=await nextMessage(audience,m=>m.state?.status==='running'&&m.state.sequence>recoveredAfterStop.state.sequence);
  assert.equal(restarted.state.torchEnabled,false,'Start after Stop preserves the saved room output setting');
  operator.send(JSON.stringify({type:'command',command:'stop',commandId:32}));
  await nextMessage(audience,m=>m.type==='stop'&&m.state.sequence>restarted.state.sequence);
  await new Promise(resolve=>setTimeout(resolve,1_000));
  const clipPlan={durationMs:90_000,clips:[
    {at:0,endAt:30_000,effect:'pulse',rate:1.2,screenColor:'#ff315a',accentColor:'#ffd21f',group:null},
    {at:15_000,endAt:45_000,effect:'sparkle',rate:1.2,screenColor:'#25c3e8',accentColor:'#a855f7',group:null},
  ]};
  operator.send(JSON.stringify({type:'command',command:'show-plan',plan:clipPlan,commandId:33}));
  const clipPlanAck=await nextMessage(operator,m=>(m.type==='ack'||m.type==='error')&&m.commandId===33);
  assert.equal(clipPlanAck.type,'ack',clipPlanAck.message||'clip plan should be accepted');
  const acceptedClipPlan=await nextMessage(audience,m=>m.state?.showPlan?.clips?.length===2);
  assert.equal(acceptedClipPlan.state.showPlan.durationMs,90_000);
  const idleOperator=await connect(base,'operator',roomB.room.id,roomB.token);
  await nextMessage(idleOperator,m=>m.type==='welcome');
  idleOperator.send(JSON.stringify({type:'command',command:'blackout',commandId:1}));
  const removedCommand=await nextMessage(idleOperator,m=>m.type==='error'&&m.commandId===1);
  assert.match(removedCommand.message,/Invalid command structure/);
  idleOperator.send(JSON.stringify({type:'command',command:'stop',commandId:2}));
  await nextMessage(idleOperator,m=>m.type==='ack'&&m.command==='stop');
  const stoppedIdleState=await(await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomB.token}`}})).json();
  assert.equal(stoppedIdleState.state.status,'idle');
  assert.equal(stoppedIdleState.state.torchEnabled,false);
  assert.equal(stoppedIdleState.state.syncTest.completed,false);
  idleOperator.send(JSON.stringify({type:'command',command:'resume',commandId:3}));
  const blockedResume=await nextMessage(idleOperator,m=>m.type==='error'&&m.command==='resume');
  assert.equal(blockedResume.message,'Show is not paused');
  const operatorRevoked=once(operator,'close');const closedRoom=await fetch(`${base}/api/operator/close`,{method:'POST',headers:{Authorization:`Bearer ${roomA.token}`}});assert.equal(closedRoom.status,200);assert.equal((await operatorRevoked)[0],1000);
  assert.equal((await fetch(`${base}/api/rooms/${roomA.room.id}`)).status,404);
  const staleAudience=await connect(base,'audience',roomA.room.id,undefined,{reconnectToken:joined.reconnectToken});if(!staleAudience.__closed)await once(staleAudience,'close');assert.equal(staleAudience.__closeCode,1008);
  const roomBState=await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${roomB.token}`}});assert.equal((await roomBState.json()).state.id,roomB.room.id);
  for(const ws of [audience,late,operator,idleOperator])ws.close();
});

test('audience auto-sync probes relay only through their room controller', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const roomA=await create(base,'Controller clock A'),roomB=await create(base,'Controller clock B');
  const operatorA=await connect(base,'operator',roomA.room.id,roomA.token),operatorAActive=await connect(base,'operator',roomA.room.id,roomA.token),operatorB=await connect(base,'operator',roomB.room.id,roomB.token),audience=await connect(base,'audience',roomA.room.id);
  await Promise.all([nextMessage(operatorA,m=>m.type==='welcome'),nextMessage(operatorAActive,m=>m.type==='welcome'),nextMessage(operatorB,m=>m.type==='welcome'),nextMessage(audience,m=>m.type==='welcome')]);
  audience.send(JSON.stringify({type:'sync-request'}));
  await nextMessage(operatorAActive,m=>m.type==='sync-request');
  const probeId=crypto.randomUUID(),clientSent=performance.now();
  audience.send(JSON.stringify({type:'controller-ping',probeId,clientSent}));
  await nextMessage(operatorAActive,m=>m.type==='controller-ping'&&m.probeId===probeId);
  operatorA.send(JSON.stringify({type:'controller-pong',probeId,controllerReceived:15,controllerSent:16}));
  operatorB.send(JSON.stringify({type:'controller-pong',probeId,controllerReceived:10,controllerSent:11}));
  operatorAActive.send(JSON.stringify({type:'controller-pong',probeId,controllerReceived:20,controllerSent:21}));
  const result=await nextMessage(audience,m=>m.type==='controller-pong'&&m.probeId===probeId);
  assert.equal(result.clientSent,clientSent);assert.equal(result.controllerReceived,20);assert.equal(result.controllerSent,21);assert.equal(result.unavailable,undefined);
  for(const ws of [operatorA,operatorAActive,operatorB,audience])ws.close();
});

test('controller lease pauses the running show and turns output off', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test',SHOW_CONTROL_LEASE_MS:'1000'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Lease check'),operator=await connect(base,'operator',created.room.id,created.token);await nextMessage(operator,m=>m.type==='welcome');
  operator.send(JSON.stringify({type:'command',command:'sync-start',commandId:1}));await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-start');
  operator.send(JSON.stringify({type:'command',command:'sync-stop',commandId:2}));await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-stop');
  operator.send(JSON.stringify({type:'command',command:'start',commandId:3}));await nextMessage(operator,m=>m.state?.status==='running');
  const paused=await nextMessage(operator,m=>m.type==='stop'&&m.state?.status==='paused',3000);assert.equal(paused.state.torchEnabled,false);assert.equal(paused.state.epoch,2);
  operator.close();
});

test('production security headers and health diagnostics are constrained', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:'https://lightsync.example',NEON_AUTH_BASE_URL:'https://auth.example.test/db',NEON_AUTH_JWKS_URL:'https://auth.example.test/db/.well-known/jwks.json',SESSION_SECRET:'test-secret-for-production-config-1234567890',NODE_ENV:'production'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const response=await fetch(`${base}/health`),health=await response.json();assert.equal(health.ok,true);assert.equal('process' in health,false);assert.equal('rooms' in health,false);assert.match(response.headers.get('strict-transport-security'),/max-age=31536000/);assert.equal(response.headers.get('cache-control'),'no-store');
  const operatorAsset=await fetch(`${base}/assets/operator.js`);assert.equal(operatorAsset.headers.get('cache-control'),'no-store');const versionedOperatorAsset=await fetch(`${base}/assets/operator.js?v=test-build-1`);assert.equal(versionedOperatorAsset.status,200);assert.equal(versionedOperatorAsset.headers.get('cache-control'),'public, max-age=31536000, immutable');const malformedVersionedAsset=await fetch(`${base}/assets/operator.js?v=not%20a%20version`);assert.equal(malformedVersionedAsset.headers.get('cache-control'),'no-store');
  const operatorPage=await fetch(`${base}/host`);assert.equal(operatorPage.headers.get('cache-control'),'no-store');
});

test('client cannot forge sync-confirmed reconnect state', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Sync admission'),operator=await connect(base,'operator',created.room.id,created.token);await nextMessage(operator,m=>m.type==='welcome');
  operator.send(JSON.stringify({type:'command',command:'sync-start',commandId:1}));await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-start');
  operator.send(JSON.stringify({type:'command',command:'sync-stop',commandId:2}));await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-stop');
  operator.send(JSON.stringify({type:'command',command:'start',commandId:3}));await nextMessage(operator,m=>m.state?.status==='running');
  const forged=new WebSocket(base.replace('http','ws')+'/ws',{headers:{Origin:base}});forged.__messages=[];forged.__waiters=[];forged.on('message',raw=>{const message=JSON.parse(raw.toString());forged.__messages.push(message);for(const waiter of forged.__waiters){if(waiter.predicate(message)){forged.__waiters.splice(forged.__waiters.indexOf(waiter),1);waiter.resolve(message);break}}});
  await once(forged,'open');forged.send(JSON.stringify({type:'hello',role:'audience',room:created.room.id,syncConfirmed:true}));
  const welcome=await nextMessage(forged,m=>m.type==='welcome');assert.equal(welcome.audienceIndex,null);assert.equal(welcome.state.audience,0);assert.equal(welcome.state.waiting,1);const pending=await nextMessage(operator,m=>m.type==='presence'&&m.state.waiting===1);forged.close();await once(forged,'close');await nextMessage(operator,m=>m.type==='presence'&&m.state.sequence>pending.state.sequence&&m.state.waiting===0);
  operator.send(JSON.stringify({type:'command',command:'sync-start',commandId:4}));await nextMessage(operator,m=>m.type==='ack'&&m.command==='sync-start');
  const activeTest=await nextMessage(operator,m=>m.type==='state'&&m.state.syncTest.active&&m.state.syncTest.testId===2);assert.equal(activeTest.state.syncTest.testId,2);
  const guest=await connect(base,'audience',created.room.id);await nextMessage(guest,m=>m.type==='welcome');guest.send(JSON.stringify({type:'confirm-sync',testId:activeTest.state.syncTest.testId}));const joined=await nextMessage(guest,m=>m.type==='joined');assert.equal(typeof joined.reconnectToken,'string');guest.close();await once(guest,'close');
  const reconnect=await connect(base,'audience',created.room.id,undefined,{reconnectToken:joined.reconnectToken});const admitted=await nextMessage(reconnect,m=>m.type==='welcome');assert.equal(typeof admitted.audienceIndex,'number');reconnect.close();await once(reconnect,'close');
  const audienceAsOperator=await connect(base,'operator',created.room.id,joined.reconnectToken);assert.equal((await once(audienceAsOperator,'close'))[0],1008);
  const second=await create(base,'Different room'),secondOperator=await connect(base,'operator',second.room.id,second.token);await nextMessage(secondOperator,m=>m.type==='welcome');
  for(const [command,commandId] of [['sync-start',1],['sync-stop',2],['start',3]]){secondOperator.send(JSON.stringify({type:'command',command,commandId}));await nextMessage(secondOperator,m=>m.type==='ack'&&m.command===command)}
  const crossRoom=await connect(base,'audience',second.room.id,undefined,{reconnectToken:joined.reconnectToken}),crossWelcome=await nextMessage(crossRoom,m=>m.type==='welcome');assert.equal(crossWelcome.audienceIndex,null);assert.equal(crossWelcome.state.audience,0);assert.equal(crossWelcome.state.waiting,1);crossRoom.close();secondOperator.close();operator.close();
});

test('audience joins without a sync test and the show restarts after Pause and Stop', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Automatic sync'),operator=await connect(base,'operator',created.room.id,created.token);await nextMessage(operator,m=>m.type==='welcome');
  const audience=await connect(base,'audience',created.room.id),welcome=await nextMessage(audience,m=>m.type==='welcome');assert.equal(welcome.state.waiting,1);
  audience.send(JSON.stringify({type:'confirm-sync'}));
  const joined=await nextMessage(audience,m=>m.type==='joined');assert.equal(joined.state.audience,1);assert.equal(joined.state.syncTest.active,false);
  operator.send(JSON.stringify({type:'command',command:'start',commandId:1}));
  const started=await nextMessage(audience,m=>m.state?.status==='running');assert.equal(started.state.torchEnabled,true);
  await new Promise(resolve=>setTimeout(resolve,400));
  operator.send(JSON.stringify({type:'command',command:'show-plan',commandId:2,plan:{durationMs:6000,anchorMs:1500,cues:[{at:0,effect:'pulse',rate:1.2,screenColor:'#ff315a',accentColor:'#ffd21f',group:null}]}}));
  const planAck=await nextMessage(operator,m=>m.type==='ack'&&m.command==='show-plan');assert.equal(planAck.type,'ack');
  operator.send(JSON.stringify({type:'command',command:'pause',commandId:3}));
  const paused=await nextMessage(audience,m=>m.state?.status==='paused');assert.equal(paused.state.torchEnabled,false);
  operator.send(JSON.stringify({type:'command',command:'resume',commandId:4}));
  const resumed=await nextMessage(audience,m=>m.state?.status==='running'&&m.state.sequence>paused.state.sequence);assert.equal(resumed.state.torchEnabled,true);
  operator.send(JSON.stringify({type:'command',command:'stop',commandId:5}));
  const stopped=await nextMessage(audience,m=>m.type==='stop');assert.equal(stopped.state.status,'idle');assert.equal(stopped.state.torchEnabled,false);
  operator.send(JSON.stringify({type:'command',command:'start',commandId:6}));
  const restarted=await nextMessage(audience,m=>m.state?.status==='running'&&m.state.sequence>stopped.state.sequence);assert.equal(restarted.state.torchEnabled,true);
  const restartedState=await(await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${created.token}`}})).json();
  assert.equal(restartedState.state.showPlan.anchorMs,0,'Start after Stop rebases the selected score to the beginning');
  audience.close();operator.close();
});

test('audience sections show connected counts, require confirmation, and can be changed in Settings', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Section choice'),operator=await connect(base,'operator',created.room.id,created.token);await nextMessage(operator,m=>m.type==='welcome');
  operator.send(JSON.stringify({type:'command',command:'groups',commandId:1,groups:['Balcony','Floor']}));
  await nextMessage(operator,m=>m.type==='ack'&&m.command==='groups');
  const first=await connect(base,'audience',created.room.id),firstWelcome=await nextMessage(first,m=>m.type==='welcome');
  assert.deepEqual(firstWelcome.state.groups.map(group=>[group.name,group.joined]),[['Balcony',0],['Floor',0]]);
  first.send(JSON.stringify({type:'set-group',groupIndex:1}));
  assert.match((await nextMessage(first,m=>m.type==='error')).message,/Join the show/);
  first.send(JSON.stringify({type:'confirm-sync',groupIndex:0}));
  const firstJoined=await nextMessage(first,m=>m.type==='joined');assert.equal(firstJoined.groupIndex,0);
  assert.deepEqual(firstJoined.state.groups.map(group=>group.joined),[1,0]);
  const second=await connect(base,'audience',created.room.id);await nextMessage(second,m=>m.type==='welcome');
  second.send(JSON.stringify({type:'confirm-sync',groupIndex:1}));
  const secondJoined=await nextMessage(second,m=>m.type==='joined');assert.deepEqual(secondJoined.state.groups.map(group=>group.joined),[1,1]);
  first.send(JSON.stringify({type:'set-group',groupIndex:1}));
  const changed=await nextMessage(first,m=>m.type==='group-updated');assert.equal(changed.groupIndex,1);assert.equal(typeof changed.reconnectToken,'string');
  const updated=await nextMessage(first,m=>m.type==='state'&&m.state.groups?.[0]?.joined===0&&m.state.groups?.[1]?.joined===2);
  assert.deepEqual(updated.state.groups.map(group=>group.joined),[0,2]);
  first.send(JSON.stringify({type:'set-group',groupIndex:0}));
  assert.match((await nextMessage(first,m=>m.type==='error')).message,/wait before changing sections/i);
  first.close();await once(first,'close');
  const reconnect=await connect(base,'audience',created.room.id,undefined,{reconnectToken:changed.reconnectToken});
  const reconnected=await nextMessage(reconnect,m=>m.type==='welcome');assert.equal(reconnected.groupIndex,1);
  assert.deepEqual(reconnected.state.groups.map(group=>group.joined),[0,2]);
  operator.send(JSON.stringify({type:'set-group',groupIndex:1}));assert.equal((await once(operator,'close'))[0],1008);
  second.close();reconnect.close();
});

test('public room lookups and HTTP operator commands have bounded rates', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test',ROOM_LOOKUPS_PER_MINUTE:'2',PUBLIC_ROOM_LOOKUPS_PER_MINUTE:'4',OPERATOR_COMMANDS_PER_10_SECONDS:'1'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Rate limit check');
  assert.equal((await fetch(`${base}/join/${created.room.id}`)).status,200);
  assert.equal((await fetch(`${base}/api/rooms/${created.room.id}`)).status,200);
  assert.equal((await fetch(`${base}/api/rooms/not-a-code`)).status,404);
  assert.equal((await fetch(`${base}/join/not-a-code`,{redirect:'manual'})).status,302);
  const limitedLookup=await fetch(`${base}/api/rooms/not-a-code`);assert.equal(limitedLookup.status,429);assert.ok(Number(limitedLookup.headers.get('retry-after'))>=1);
  const command=(commandId,kind='marquee')=>fetch(`${base}/api/operator/command`,{method:'POST',headers:{Authorization:`Bearer ${created.token}`,'content-type':'application/json'},body:JSON.stringify(kind==='marquee'?{command:kind,commandId,text:'hi'}:{command:kind,commandId})});
  assert.equal((await command(1)).status,200);
  const limitedCommand=await command(2);assert.equal(limitedCommand.status,429);assert.ok(Number(limitedCommand.headers.get('retry-after'))>=1);
  assert.equal((await command(2,'stop')).status,200);
  const operator=await connect(base,'operator',created.room.id,created.token);await nextMessage(operator,m=>m.type==='welcome');
  operator.send(JSON.stringify({type:'command',command:'marquee',text:'too fast',commandId:3}));
  const websocketLimited=await nextMessage(operator,m=>m.type==='error'&&m.commandId===3);assert.match(websocketLimited.message,/rate limit/);
  operator.send(JSON.stringify({type:'command',command:'stop',commandId:3}));assert.equal((await nextMessage(operator,m=>m.type==='ack'&&m.command==='stop')).command,'stop');operator.close();
});

test('successful public room lookups share a bounded budget across routes', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test',TRUST_PROXY_CIDRS:'127.0.0.1',PUBLIC_ROOM_LOOKUPS_PER_MINUTE:'2'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Successful lookup limit');
  const lookup=(ip)=>fetch(`${base}/api/rooms/${created.room.id}`,{headers:{'X-Forwarded-For':ip}});
  assert.equal((await lookup('198.51.100.10')).status,200);
  assert.equal((await fetch(`${base}/join/${created.room.id}`,{headers:{'X-Forwarded-For':'198.51.100.10'}})).status,200);
  const limited=await lookup('198.51.100.10');
  assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>=1);
  assert.equal((await lookup('198.51.100.11')).status,200,'one client cannot exhaust another client’s bucket when trusted proxy hops are configured');
});

test('WebSocket connection cap rejects excess local connections', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test',MAX_WEBSOCKET_CONNECTIONS:'1'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const first=new WebSocket(base.replace('http','ws')+'/ws',{headers:{Origin:base}});await once(first,'open');
  const rejected=new WebSocket(base.replace('http','ws')+'/ws',{headers:{Origin:base}});
  const status=await new Promise((resolve)=>{rejected.once('unexpected-response',(_req,response)=>resolve(response.statusCode));rejected.once('error',()=>resolve(0))});assert.equal(status,503);
  first.close();await once(first,'close');
});

test('operator token expiry closes an already-connected WebSocket', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`,secret='phase3-verification-test-secret-0123456789';
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test',SESSION_SECRET:secret},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Expiring operator',secret),expiresAt=Date.now()+1500,token=resignToken(created.token,secret,expiresAt);
  const operator=await connect(base,'operator',created.room.id,token);await nextMessage(operator,m=>m.type==='welcome');
  assert.equal((await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${token}`}})).status,200);
  const closeCode=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('expired operator socket remained open')),3500);operator.once('close',code=>{clearTimeout(timer);resolve(code)})});assert.equal(closeCode,1008);
  assert.equal((await fetch(`${base}/api/operator/state`,{headers:{Authorization:`Bearer ${token}`}})).status,401);
});

test('configured public origin accepts its exact reverse-proxy WebSocket origin only', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`,publicOrigin='https://show.example.test';
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:publicOrigin,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const created=await create(base,'Proxy origin','proxy-origin',publicOrigin);assert.ok(created.url.startsWith(`${publicOrigin}/join/`));
  const accepted=new WebSocket(base.replace('http','ws')+'/ws',{headers:{Origin:publicOrigin}});
  const welcome=new Promise((resolve,reject)=>{accepted.once('error',reject);accepted.on('message',raw=>{const message=JSON.parse(raw.toString());if(message.type==='welcome')resolve(message)})});
  await once(accepted,'open');accepted.send(JSON.stringify({type:'hello',role:'operator',room:created.room.id,token:created.token}));
  assert.equal((await welcome).state.id,created.room.id);const acceptedClosed=once(accepted,'close');accepted.close();await acceptedClosed;
  const rejected=new WebSocket(base.replace('http','ws')+'/ws',{headers:{Origin:'https://other.example.test'}});
  const status=await new Promise((resolve)=>{rejected.once('unexpected-response',(_request,response)=>resolve(response.statusCode));rejected.once('error',()=>resolve(0))});assert.equal(status,403);
});

test('live audio uses a room-authenticated low-rate path outside operator commands', async (t) => {
  const port=await freePort(),base=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,['src/server.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),PUBLIC_BASE_URL:base,NODE_ENV:'test'},stdio:'ignore'});
  t.after(()=>child.kill());await waitForServer(base,child);
  const hostPage=await fetch(`${base}/host`),policy=hostPage.headers.get('permissions-policy');
  assert.match(policy,/microphone=\(self\)/);
  assert.match(policy,/display-capture=\(self\)/);
  const workspace=await fetch(`${base}/assets/controller-workspace.js`);assert.match(await workspace.text(),/Experimental Beta Tools/);
  assert.equal((await fetch(`${base}/assets/live-audio-capture.js`)).status,200);
  assert.equal((await fetch(`${base}/assets/show-setup.js`)).status,200);
  const created=await create(base,'Live audio protocol','live-audio-protocol');
  const operator=await connect(base,'operator',created.room.id,created.token);
  const welcome=await nextMessage(operator,message=>message.type==='welcome');
  const audience=await connect(base,'audience',created.room.id);
  await nextMessage(audience,message=>message.type==='welcome');
  operator.send(JSON.stringify({type:'command',command:'sync-start',commandId:1}));
  const activeTest=await nextMessage(audience,message=>message.state?.syncTest.active===true);
  audience.send(JSON.stringify({type:'confirm-sync',testId:activeTest.state.syncTest.testId}));
  await nextMessage(audience,message=>message.type==='joined');
  operator.send(JSON.stringify({type:'command',command:'start',commandId:2}));
  const startAck=await nextMessage(operator,message=>message.type==='ack'&&message.command==='start');assert.equal(startAck.commandId,2,'transport acknowledgements include their command ID');
  await nextMessage(audience,message=>message.state?.status==='running');

  const clientSent=performance.now();operator.send(JSON.stringify({type:'sync',clientSent}));
  const clock=await nextMessage(operator,message=>message.type==='sync'&&message.clientSent===clientSent);
  operator.send(JSON.stringify({type:'live-audio',bass:9,mid:5,treble:2,beatAt:clock.serverSent,periodMs:500,beatLocked:true}));
  const update=await nextMessage(audience,message=>message.type==='live-audio');
  assert.deepEqual({bass:update.bass,mid:update.mid,treble:update.treble,periodMs:update.periodMs,beatLocked:update.beatLocked},{bass:9,mid:5,treble:2,periodMs:500,beatLocked:true});
  assert.ok(Number.isSafeInteger(update.sequence));
  assert.equal(Object.hasOwn(update,'commandId'),false);

  operator.send(JSON.stringify({type:'live-audio-stop'}));
  await nextMessage(audience,message=>message.type==='live-audio-stop');
  const rateProbeSent=performance.now();operator.send(JSON.stringify({type:'sync',clientSent:rateProbeSent}));
  const rateClock=await nextMessage(operator,message=>message.type==='sync'&&message.clientSent===rateProbeSent);
  const rateClosed=once(operator,'close');
  await new Promise(resolve=>setTimeout(resolve,1010));
  for(let index=0;index<5;index++)operator.send(JSON.stringify({type:'live-audio',bass:index,mid:0,treble:0,beatAt:rateClock.serverSent,periodMs:500,beatLocked:true}));
  operator.send(JSON.stringify({type:'live-audio-stop'}));
  operator.send(JSON.stringify({type:'live-audio',bass:5,mid:0,treble:0,beatAt:rateClock.serverSent,periodMs:500,beatLocked:true}));
  assert.equal((await rateClosed)[0],1008,'stopping live audio does not reset the independent rolling rate limit');
  const audienceClosed=once(audience,'close');
  audience.send(JSON.stringify({type:'live-audio',bass:4,mid:0,treble:0,beatAt:clock.serverSent,periodMs:500,beatLocked:true}));
  assert.equal((await audienceClosed)[0],1008,'audience credentials cannot publish live updates');

  const malformed=await connect(base,'operator',created.room.id,created.token);
  await nextMessage(malformed,message=>message.type==='welcome');
  const malformedProbeSent=performance.now();malformed.send(JSON.stringify({type:'sync',clientSent:malformedProbeSent}));
  const malformedClock=await nextMessage(malformed,message=>message.type==='sync'&&message.clientSent===malformedProbeSent);
  const malformedClosed=once(malformed,'close');
  malformed.send(JSON.stringify({type:'live-audio',bass:9,mid:16,treble:0,beatAt:malformedClock.serverSent,periodMs:500,beatLocked:true}));
  assert.equal((await malformedClosed)[0],1008,'live payload values are strictly bounded');

  const invalidBeatLock=await connect(base,'operator',created.room.id,created.token);
  await nextMessage(invalidBeatLock,message=>message.type==='welcome');
  const invalidLockProbeSent=performance.now();invalidBeatLock.send(JSON.stringify({type:'sync',clientSent:invalidLockProbeSent}));
  const invalidLockClock=await nextMessage(invalidBeatLock,message=>message.type==='sync'&&message.clientSent===invalidLockProbeSent);
  const invalidLockClosed=once(invalidBeatLock,'close');
  invalidBeatLock.send(JSON.stringify({type:'live-audio',bass:9,mid:3,treble:2,beatAt:invalidLockClock.serverSent,periodMs:500,beatLocked:'true'}));
  assert.equal((await invalidLockClosed)[0],1008,'the beat-lock state must be a boolean');

  const worklet=await fetch(`${base}/assets/live-audio-worklet.js`);assert.equal(worklet.status,200);
  const helper=await fetch(`${base}/assets/live-audio-analysis.js`);assert.equal(helper.status,200);
  for(const ws of [operator,audience,malformed,invalidBeatLock])try{ws.close()}catch{}
});
