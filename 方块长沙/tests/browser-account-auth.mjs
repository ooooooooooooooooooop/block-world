import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import http from 'node:http';
import {once} from 'node:events';
import {withFishingBrowser} from './browser-fishing.mjs';

// The browser receives real HTTP cookies and 303 responses. Only the external
// provider document is intercepted, so the suite never contacts an identity service.
async function fixture(staticOrigin) {
  const state = {mode:'invite', enabled:true, google:true, github:true, flow:'ok', alias:true,
    calls:[], sessions:new Map(), challenges:new Map(), pending:new Map(), flows:new Set(), seq:0};
  let origin;
  const server = http.createServer(async (req,res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!/^\/(?:v1|api\/account)\//.test(path)) {
      if (path.startsWith('/__game_') || path.startsWith('//')) return res.writeHead(404).end();
      const resource = new URL(staticOrigin);
      resource.pathname = path;
      const upstream = http.get(resource, result => {
        res.writeHead(result.statusCode, result.headers);
        result.pipe(res);
      });
      upstream.on('error', () => res.destroy());
      res.on('close', () => upstream.destroy());
      return;
    }
    const route = path.replace(/^\/(?:v1|api\/account)\//,'');
    const cookie = Object.fromEntries((req.headers.cookie || '').split('; ').filter(Boolean).map(pair => pair.split('=')));
    const session = state.sessions.get(cookie.sid);
    const json = (status,body,headers={}) => {
      res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store',...headers});
      res.end(JSON.stringify(body));
    };
    const fail = (code,status=400) => json(status,{code});
    const setCookie = (key,value,policy='Strict') => key+'='+value+'; HttpOnly; Path=/; SameSite='+policy;
    const login = (email,recoveryCode) => {
      const sid = String(++state.seq);
      const account = {accountId:'resident-id',username:'resident',email:email?.trim().toLowerCase() ?? null};
      state.sessions.set(sid,account);
      json(200,{...account,recoveryCode},{'Set-Cookie':setCookie('sid',sid),'X-CSRF-Token':'csrf-'+sid});
    };
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    state.calls.push(req.method+' '+path);
    if (req.method !== 'GET') {
      const privateWrite = route.startsWith('me/') || req.method==='DELETE' && route==='session';
      if (req.headers.origin !== origin || req.headers['x-csrf-token'] !== (privateWrite ? 'csrf-'+cookie.sid : '1')) return fail('INVALID_CSRF',403);
    }
    if (route==='capabilities') {
      if (state.capabilityFailure) return fail('UNAVAILABLE',503);
      if (!state.alias && path.startsWith('/api/')) return res.writeHead(200,{'Content-Type':'text/html'}).end('<html></html>');
      return json(200,{emailCodeEnabled:state.enabled,oauth:{google:state.google,github:state.github},registrationMode:state.mode});
    }
    if (route==='session') {
      if (req.method==='POST') return body.identifier==='old-player' && body.password==='example-password'
        ? login(null) : fail('INVALID_CREDENTIALS',401);
      if (!session) return fail('UNAUTHENTICATED',401);
      if (req.method==='DELETE') { state.sessions.delete(cookie.sid); return json(200,{}); }
      return json(200,{ok:true,...session,expiresAt:Date.now()+600000},{'X-CSRF-Token':'csrf-'+cookie.sid});
    }
    if (route.endsWith('/code')) {
      if (state.cooldown) return json(429,{code:'RATE_LIMITED'},{'Retry-After':'2'});
      if (!state.enabled) return fail('EMAIL_CODE_DISABLED',503);
      if (route==='me/email/code' && (!session || body.password!=='example-password')) return fail('INVALID_CREDENTIALS');
      if (route==='me/email/code' && session?.email) return fail('EMAIL_ALREADY_BOUND',409);
      if (route==='oauth/pending/email/code' && state.pending.get(cookie.pending)!=='email_confirmation') return fail('OAUTH_PENDING_INVALID',401);
      const challengeId = String(++state.seq);
      state.challenges.set(challengeId,body);
      return json(202,{challengeId,retryAfterSeconds:2});
    }
    if (route.endsWith('/start')) {
      const provider = route.split('/')[1], flow = String(++state.seq);
      state.flows.add(flow);
      const target = provider==='google' ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://github.com/login/oauth/authorize';
      return json(200,{authorizationUrl:target+'?state='+flow},{'Set-Cookie':setCookie('flow',flow,'Lax')});
    }
    if (route.endsWith('/callback')) {
      const token = String(++state.seq);
      const matched = state.flows.delete(cookie.flow) && cookie.flow===new URL(req.url,origin).searchParams.get('state');
      let hint = 'error', headers={};
      if (matched && state.flow==='ok') {
        state.sessions.set(token,{accountId:'oauth-id',username:'oauth-player',email:'player@example.test'});
        hint='ok'; headers={'Set-Cookie':setCookie('sid',token)};
      } else if (matched && state.flow!=='error') {
        state.pending.set(token,state.flow);
        hint='pending'; headers={'Set-Cookie':setCookie('pending',token)};
      }
      res.writeHead(303,{Location:'/#auth='+hint,'Cache-Control':'no-store',...headers}); return res.end();
    }
    if (route==='oauth/pending') {
      if (!state.pending.has(cookie.pending)) return fail('OAUTH_PENDING_INVALID',401);
      if (req.method==='DELETE') { state.pending.delete(cookie.pending); return json(200,{}); }
      return json(200,{flow:state.pending.get(cookie.pending),expiresAt:Date.now()+600000});
    }
    if (route==='oauth/complete' && !state.pending.has(cookie.pending)) return fail('OAUTH_PENDING_INVALID',401);
    if (route==='oauth/complete' && state.identityConflict) return fail('OAUTH_IDENTITY_CONFLICT',409);
    if (route==='oauth/complete' && state.pending.get(cookie.pending)==='invite') {
      if (body.inviteCode!=='invite') return fail('INVALID_INVITE');
      state.pending.delete(cookie.pending); return login('player@example.test');
    }
    const challenge = state.challenges.get(body.challengeId);
    if (!challenge || challenge.email!==body.email || body.code==='999999') return fail('EMAIL_CODE_EXPIRED');
    if (body.code!=='000042') return fail('INVALID_EMAIL_CODE');
    const purposes = {'email/register':'register','email/session':'login','email/reset-password':'reset_password'};
    if (purposes[route] && purposes[route]!==challenge.purpose) return fail('INVALID_EMAIL_CODE');
    if (route==='email/register') {
      if (state.mode==='invite' && body.inviteCode!=='invite') return fail('INVALID_INVITE');
      if (body.password!=='example-password') return fail('INVALID_PASSWORD');
      return login(body.email,'once-register');
    }
    if (route==='email/reset-password' && body.newPassword==='example-password') return login(body.email,'once-reset');
    if (route==='email/session') return login(body.email);
    if (route==='me/email' && session) {
      if (body.email==='taken@example.test') return fail('EMAIL_ALREADY_REGISTERED',409);
      session.email=body.email.trim().toLowerCase();
      return json(200,{ok:true,status:200,...session});
    }
    if (route==='oauth/complete' && state.pending.get(cookie.pending)==='email_confirmation') {
      state.pending.delete(cookie.pending); return login('player@example.test');
    }
    fail('NOT_FOUND',404);
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  return {origin,state,close:async()=>{const closed=once(server,'close');server.close();server.closeAllConnections();await closed;}};
}

process.env.BROWSER_QA_ROOT ??= '.';
await withFishingBrowser(async (browser, staticOrigin) => {
  const {origin,state,close} = await fixture(staticOrigin);
  const page = await browser.newPage({viewport:{width:320,height:568}});
  const errors=[];
  page.on('pageerror', error=>errors.push(error.message));
  page.setDefaultTimeout(45000);
  const el = id=>page.locator('#'+id), field = name=>page.locator('#account-form [name='+name+']');
  const click = id=>el(id).click();
  const open = async()=>{if (!await el('account-panel').isVisible()) await click('welcome-account');};
  const visit = async(search='')=>{await page.goto(origin+'/'+search,{waitUntil:'domcontentloaded'});await open();};
  const enterCode = async(email)=>{
    if (email) await field('email').fill(email);
    await click('auth-send');
    await page.waitForFunction(()=>document.querySelector('#auth-send').disabled && /\d/.test(document.querySelector('#auth-send').textContent));
    await field('code').fill('000042');
  };
  const logout = async()=>{await click('account-logout');await el('account-session').waitFor({state:'hidden'});};
  const complete = async()=>{await click('account-submit');await el('account-session').waitFor();};
  const expectField = async(name,text)=>{
    await page.waitForFunction(([name,text])=>document.activeElement.name===name &&
      document.querySelector('#auth-error').textContent===text,[name,text]);
  };
  const oauth = async(provider,flow)=>{
    state.flow=flow;
    await click('auth-'+provider);
    await page.getByRole('link',{name:'Continue test sign-in'}).click();
    await page.waitForURL(origin+'/');
  };
  try {
    const enableFixture=target=>target.addInitScript(origin=>Object.defineProperty(window,'__BLOCK_CHANGSHA_BUILD__',{
      get:()=>({onlineEnabled:true,apiBaseUrl:origin,target:'local'}),set(){}
    }),origin);
    await enableFixture(page);
    for(const [provider,pattern] of [['google','https://accounts.google.com/**'],['github','https://github.com/**']]) {
      await page.route(pattern,route=>{
        const state=new URL(route.request().url()).searchParams.get('state');
        const prefix=provider==='github' ? '/v1/' : '/api/account/';
        return route.fulfill({contentType:'text/html',body:'<a href="'+origin+prefix+'oauth/'+provider+'/callback?state='+encodeURIComponent(state)+'">Continue test sign-in</a>'});
      });
    }
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
    await visit();
    await page.evaluate(()=>navigator.serviceWorker.register('/sw.js'));
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null,undefined,{timeout:90000});
    await el('auth-google').waitFor();
    if(process.env.AUTH_SCREENSHOT_DIR){
      await mkdir(process.env.AUTH_SCREENSHOT_DIR,{recursive:true});
      await page.setViewportSize({width:1280,height:800});
      await page.screenshot({path:join(process.env.AUTH_SCREENSHOT_DIR,'auth-clean-desktop.png')});
      const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
      try{
        await enableFixture(phone);
        await phone.goto(origin,{waitUntil:'domcontentloaded'});
        await phone.locator('#welcome-account').tap();
        await phone.locator('#auth-github').waitFor();
        await phone.screenshot({path:join(process.env.AUTH_SCREENSHOT_DIR,'auth-clean-mobile.png')});
      }finally{await phone.close();}
    }
    for(const [width,height] of [[320,568],[375,667],[390,844],[1280,800]]) {
      await page.setViewportSize({width,height});
      for(const locale of ['en','zh-CN']) {
        await page.keyboard.press('Escape');
        await page.locator('#welcome-language').selectOption(locale,{force:true});
        await open();
        assert.equal(await el('auth-google').textContent(),locale==='en'?'Continue with Google':'使用 Google 继续');
        assert.equal(await el('auth-google').locator('svg').count(),1);
        assert.equal(await el('auth-github').locator('svg').count(),1);
        assert.equal(await el('account-title').innerText(),locale==='en'?'Sign in':'登录');
        assert.equal(await field('identifier').isVisible(),true);
        assert.equal(await field('password').isVisible(),true);
        assert.equal(await field('code').isVisible(),false);
        assert.equal(await page.locator('#auth-email,#auth-password').count(),0);
        assert.equal(await el('profile-export').isVisible(),false);
        const layout=await el('account-panel').evaluate(panel=>{
          const r=panel.getBoundingClientRect();
          return {fits:r.left>=0 && r.right<=innerWidth && panel.scrollWidth<=panel.clientWidth && document.documentElement.scrollWidth<=innerWidth,
            touch:[...panel.querySelectorAll('button')].filter(b=>b.offsetWidth).every(b=>b.offsetHeight>=44),
            font:parseFloat(getComputedStyle(panel.querySelector('[name=email]')).fontSize)};
        });
        assert.ok(layout.fits && layout.touch && layout.font>=16,JSON.stringify(layout));
      }
      await click('account-register-mode');
      await field('email').fill('invalid');
      await click('auth-send'); await expectField('email','请输入有效的邮箱地址。');
      await page.evaluate(()=>navigator.clipboard.writeText('000042'));
      await field('code').focus(); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+v');
      assert.equal(await field('code').inputValue(),'000042');
      await click('auth-back');
      console.log('PASS '+width+'x'+height+' · Chinese/English, no horizontal overflow, 44px targets, 16px input');
    }
    await field('identifier').fill('old-player'); await field('password').fill('incorrect');
    await click('account-submit'); await expectField('password','邮箱、账号或密码有误');
    await field('password').fill('example-password'); await complete();
    await click('auth-bind'); await field('password').fill('example-password');
    const legacySession = [...state.sessions.values()].at(-1);
    legacySession.email='already@example.test';
    await field('email').fill('old@example.test'); await click('auth-send');
    await el('auth-error').getByText('此账号已绑定邮箱，无需重复绑定。',{exact:true}).waitFor();
    legacySession.email=null;
    await enterCode('taken@example.test'); await click('account-submit');
    await expectField('email','此邮箱已被其他账号使用。');
    await enterCode('old@example.test'); await complete(); assert.equal(await el('auth-bind').isVisible(),false);
    await logout();
    await click('account-register-mode');
    state.cooldown=true;
    await field('email').fill('retry@example.test'); await click('auth-send');
    await page.waitForFunction(()=>/请在 [12] 秒后重试/.test(document.querySelector('#auth-send').textContent));
    state.cooldown=false;
    await page.waitForTimeout(2100);
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await el('auth-send').isEnabled(),true);
    await field('email').fill('oops'); await click('auth-send');
    await expectField('email','请输入有效的邮箱地址。');
    await enterCode('new@example.test');
    await field('code').fill('42'); await click('account-submit'); await expectField('code','请输入 6 位数字验证码');
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
    await page.evaluate(()=>navigator.clipboard.writeText('000042'));
    await field('code').focus(); await page.keyboard.press('Control+a'); await page.keyboard.press('Control+v');
    assert.equal(await field('code').inputValue(),'000042');
    await field('password').fill('example-password'); await field('inviteCode').fill('wrong');
    await click('account-submit'); await expectField('inviteCode','邀请码无效或已用完。');
    await field('inviteCode').fill('invite'); await complete();
    await click('auth-copy'); assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'once-register');
    await click('auth-saved'); await logout();
    await click('auth-reset'); await click('auth-back'); await click('auth-reset');
    await enterCode('new@example.test'); await field('password').fill('example-password');
    await field('code').fill('111111');
    await click('account-submit'); await expectField('code','验证码错误，请重新输入。');
    await field('code').fill('999999'); await click('account-submit'); await expectField('code','验证码已过期或次数已用尽，请重新发送。');
    await page.waitForFunction(()=>!document.querySelector('#auth-send').disabled);
    await enterCode(); await complete();
    assert.equal(await el('profile-recovery').inputValue(),'once-reset'); await click('auth-saved'); await logout();
    console.log('PASS password, legacy email binding, code paste, invite registration, recovery copy, reset and field focus');
    for(const [provider,flow] of [['google','ok'],['github','invite'],['google','email_confirmation'],['github','error']]) {
      await oauth(provider,flow);
      if(flow==='error') {
        await page.waitForFunction(()=>document.querySelector('#account-status').textContent.includes('第三方登录未完成'));
        continue;
      }
      if(flow==='invite') {await field('inviteCode').fill('invite');await complete();}
      if(flow==='email_confirmation') {await enterCode();await complete();}
      await open();await el('account-session').waitFor();
      await page.reload({waitUntil:'domcontentloaded'});await open();await el('account-session').waitFor();await logout();
    }
    await oauth('github','invite'); await field('inviteCode').fill('invite');
    state.identityConflict=true; await click('account-submit');
    await el('auth-error').getByText('该第三方账号或邮箱存在绑定冲突，请使用原方式登录。',{exact:true}).waitFor();
    state.identityConflict=false; state.pending.clear(); await click('account-submit');
    await el('auth-error').getByText('登录确认已过期，请重新登录。',{exact:true}).waitFor();
    await visit(); await oauth('github','invite'); await click('auth-cancel'); await field('identifier').waitFor();
    assert.ok(state.calls.includes('DELETE /v1/oauth/pending'));
    console.log('PASS provider navigation, cookie-bound 303 callbacks, clean fragment, invite and email pending, cancel, refresh and CSRF logout');
    await click('auth-reset');
    state.enabled=false;
    await field('email').fill('disabled@example.test'); await click('auth-send');await el('auth-disabled').waitFor();
    state.google=false; state.alias=false; await visit();
    await el('auth-disabled').waitFor();assert.equal(await el('auth-google').isVisible(),false);
    assert.equal(await field('identifier').isVisible(),true);
    assert.ok(state.calls.includes('GET /v1/capabilities'));
    state.capabilityFailure=true;
    await visit();await el('auth-retry').waitFor();
    state.capabilityFailure=false;state.mode='open';state.enabled=true;
    await click('auth-retry');await click('account-register-mode');
    assert.equal(await field('inviteCode').isVisible(),false);
    state.mode='closed';await visit();await el('auth-github').waitFor();await click('account-register-mode');
    assert.equal(await el('account-status').innerText(),'内测注册暂未开放。');
    const authCacheKeys = await page.evaluate(async()=>{
      const cachesByName = await Promise.all((await caches.keys()).map(name=>caches.open(name)));
      const keys = (await Promise.all(cachesByName.map(cache=>cache.keys()))).flat();
      return keys.map(key=>new URL(key.url).pathname).filter(path=>/^\/(?:v1|api\/account)\//.test(path));
    });
    assert.deepEqual(authCacheKeys,[]);
    console.log('PASS controlled service worker leaves both account routes out of Cache Storage; retry and registration modes');
    const count=state.calls.length;
    await visit('?offline=1');await page.locator('.account-archive-details summary').click();await el('profile-export').waitFor();await page.keyboard.press('Escape');
    await click('start-button');await el('character-editor').waitFor();assert.equal(state.calls.length,count);
    assert.deepEqual(errors,[]);
    console.log('PASS email 503, hidden provider, direct API fallback and offline play without authentication traffic');
  } catch (error) { console.error({errors, lastRequests:state.calls.slice(-5)}); throw error; }
  finally {await page.close();await close();}
});
