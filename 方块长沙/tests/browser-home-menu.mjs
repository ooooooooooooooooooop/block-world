import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {PROGRESS_KEY} from '../src/i18n.mjs';
import {withFishingBrowser} from './browser-fishing.mjs';



function measure() {
  const welcome = document.getElementById('welcome');
  const gallery = welcome.querySelector('.home-gallery').getBoundingClientRect();
  const canvas = document.createElement('canvas');
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  ctx.beginPath();
  ctx.rect(gallery.x,gallery.y,gallery.width,gallery.height);
  ctx.clip();
  const visible = [];
  for(const card of welcome.querySelectorAll('.gallery-card')){
    const rect = card.getBoundingClientRect();
    if(!rect.width || !rect.height || rect.bottom<=0 || rect.top>=innerHeight)continue;
    visible.push(card.dataset.slot);
    const style = getComputedStyle(card);
    ctx.save();
    ctx.translate(rect.x+rect.width/2,rect.y+rect.height/2);
    const matrix=new DOMMatrix(style.transform==='none'?undefined:style.transform);
    ctx.transform(matrix.a,matrix.b,matrix.c,matrix.d,0,0);
    ctx.globalAlpha = Number(style.opacity);
    ctx.beginPath();
    ctx.roundRect(-card.offsetWidth/2,-card.offsetHeight/2,card.offsetWidth,card.offsetHeight,parseFloat(style.borderRadius));
    ctx.fill();
    ctx.restore();
  }
  const {data} = ctx.getImageData(0,0,innerWidth,innerHeight);
  let count=0;
  for(let i=3;i<data.length;i+=4)if(data[i]>242)count++;
  const overlaps=[];
  for(const el of welcome.querySelectorAll('.home-header,#home-title,.home-subtitle,#start-button')){
    const r=el.getBoundingClientRect();
    const sample=ctx.getImageData(Math.floor(r.left),Math.floor(r.top),Math.max(1,Math.ceil(r.width)),Math.max(1,Math.ceil(r.height))).data;
    if(sample.some((v,i)=>i%4===3 && v>242))overlaps.push(el.id||el.className);
  }
  return {coverage:count/(innerHeight*innerWidth),visible,overlaps,
    verticalOverflow:Math.max(document.documentElement.scrollHeight-innerHeight,welcome.scrollHeight-welcome.clientHeight),
    overflow:Math.max(document.documentElement.scrollWidth-innerWidth,welcome.scrollWidth-welcome.clientWidth)};
}
async function checkEarlyEntry(browser,url) {
  const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'});
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/src/app.mjs',async route=>{await gate; await route.continue();});
  await page.route('**/assets/ui/home-gallery/manifest.json',route=>route.fulfill({status:404}));
  try {
    await page.goto(url,{waitUntil:'commit'});
    await page.waitForFunction(()=>document.querySelector('[data-still] video').poster);
    await page.locator('#start-button').click();
    assert.match(await page.locator('#welcome-boot-status').innerText(),/准备/);
    assert.equal(await page.locator('video[src]').count(),0);
    release();
    await page.locator('#character-editor').waitFor({timeout:120000});
    assert.equal(await page.locator('video[src]').count(),0);
    console.log('PASS early click, reduced motion and missing pack');
  } finally {
    release();
    await page.close();
  }
}

async function checkBetaEntry(browser, localUrl) {
  const page=await browser.newPage({serviceWorkers:'block'});
  const beta='https://beta.example.test';
  const requests=[];
  const errors=[];
  let releaseManifest;
  const initialManifest=new Promise(resolve=>{releaseManifest=resolve;});
  page.on('pageerror', error=>errors.push(error.message));
  await page.addInitScript(apiBaseUrl=>{
    Object.defineProperty(window,'__BLOCK_CHANGSHA_BUILD__',{
      get:()=>({onlineEnabled:true,apiBaseUrl,lanControlEnabled:false}),
      set(){},
    });
  },beta+'/accounts');
  await page.route(beta+'/**',async route=>{
    const requested=new URL(route.request().url());
    if(requested.pathname==='/data/world-manifest.json')await initialManifest;
    if(requested.pathname==='/api/account/capabilities')return route.fulfill({json:{emailCodeEnabled:true,oauth:{},registrationMode:'invite'}});
    if(requested.pathname==='/accounts/v1/email/code')return route.fulfill({status:202,json:{challengeId:'test',retryAfterSeconds:60}});
    if(requested.pathname==='/accounts/v1/email/register'){
      assert.equal(route.request().postDataJSON().inviteCode,'test-invite');
      requests.push('register');
      return route.fulfill({json:{username:'beta-tester',recoveryCode:'test-recovery-code'},headers:{'X-CSRF-Token':'test-csrf'}});
    }
    if(requested.pathname==='/accounts/v1/session'){
      if(route.request().method()==='GET')return route.fulfill({status:401,json:{code:'UNAUTHENTICATED'}});
      assert.equal(route.request().postDataJSON().identifier,'beta-tester');
      requests.push('login');
      return route.fulfill({json:{nickname:'Beta tester'},headers:{'X-CSRF-Token':'test-csrf'}});
    }
    const response=await route.fetch({url:new URL(requested.pathname+requested.search,localUrl).href});
    await route.fulfill({response});
  });
  const start=page.locator('#start-button'), account=page.locator('#account-panel');
  const creator=page.locator('#character-editor'), city=page.locator('#topbar');
  const fillAccount=async()=>{
    await account.locator('[name=identifier]').fill('beta-tester');
    await account.locator('[name=password]').fill('test-password-123');
  };
  try {
    await page.goto(beta);
    await start.click();
    await account.waitFor();
    assert.equal(await creator.isVisible(),false);
    assert.equal(await city.isVisible(),false);
    await page.keyboard.press('Escape');
    await account.waitFor({state:'hidden'});
    await start.click();
    await account.waitFor();
    await page.locator('#account-register-mode').click();
    await account.locator('[name=email]').fill('tester@example.test');
    await page.locator('#auth-send').click();
    await account.locator('[name=code]').fill('012345');
    await account.locator('[name=password]').fill('test-password-123');
    await account.locator('[name=inviteCode]').fill('test-invite');
    await page.locator('#account-submit').click();
    await page.locator('#auth-saved').click();
    await creator.waitFor();
    assert.equal(await account.isVisible(),false);
    await page.locator('#character-next').click();
    await page.locator('#character-nickname').fill('湘江行人');
    await page.locator('#character-confirm').click();
    releaseManifest();
    await city.waitFor({timeout:120_000});
    assert.deepEqual(requests,['register']);
    console.log('PASS public beta: invitation registration resumes into character creation and city');

    await page.reload({waitUntil:'domcontentloaded'});
    await start.click();
    await account.waitFor();
    assert.equal(await city.isVisible(),false);
    await fillAccount();
    await page.locator('#account-submit').click();
    await city.waitFor({timeout:120_000});
    assert.equal(await creator.isVisible(),false);
    assert.deepEqual(requests,['register','login']);
    console.log('PASS public beta: login resumes directly into the saved city');

    await page.goto(beta+'/?offline=1');
    await start.click();
    await city.waitFor({timeout:120_000});
    assert.equal(await account.isVisible(),false);
    assert.deepEqual(requests,['register','login']);
    assert.deepEqual(errors,[]);
    console.log('PASS explicit offline mode: city entry needs no account');
  } finally {
    releaseManifest();
    await page.close();
  }
}

// Exercise the checkout by default, including changes made since the last release build.
process.env.BROWSER_QA_ROOT ??= '.';
await withFishingBrowser(async (browser,url) => {

  for(const viewport of [{width:1920,height:1080},{width:1280,height:800},{width:390,height:844}]){
    const page = await browser.newPage({viewport,hasTouch:viewport.width===390,serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));

    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    await page.waitForFunction(()=>[...document.querySelectorAll('.gallery-card video')].every(video=>video.poster));
    const after=await page.evaluate(measure);
    console.log('Gallery',JSON.stringify({viewport,...after}));
    const output=process.env.HOME_SCREENSHOT_DIR || tmpdir();
    await page.screenshot({path:join(output,'flow-minimal-'+viewport.width+'.png')});
    assert.equal(after.overflow,0);
    assert.deepEqual(after.overlaps,[]);
    const mobile=viewport.width===390;
    assert.equal(after.verticalOverflow,0);
    assert.ok(after.coverage>=.55,JSON.stringify(after));
    assert.equal(after.visible.length,mobile?4:6);
    assert.deepEqual(await page.locator('#welcome button:visible').allTextContents(),['登录','进入世界']);
    assert.equal(await page.locator('#home-title').innerText(),'方块世界');
    assert.equal(await page.locator('.home-subtitle').innerText(),'真实比例开放城市生活沙盒');
    assert.equal(await page.locator('.gallery-card :is(button,h2,canvas)').count(),0);
    const playing=page.locator('.gallery-card video[src]');
    await page.waitForFunction(limit=>document.querySelectorAll('.gallery-card video[src]').length===limit,mobile?1:2);
    await page.locator('#welcome-account').click();
    await page.locator('#account-panel').waitFor();
    assert.equal(await playing.count(),0);
    await page.keyboard.press('Escape');
    await page.locator('#account-panel').waitFor({state:'hidden'});
    await page.locator('#start-button').click();
    assert.equal(await page.locator('#account-panel').isVisible(),false);
    await page.locator('#character-editor').waitFor();
    await page.locator('#character-tab-features').click();
    assert.equal(await page.locator('#character-eyeShape-0').isEnabled(), true);
    await page.locator('#character-tab-hair').click();
    await page.locator('#character-hairStyle-1').click();
    await page.locator('#character-next').click();
    const picker=page.locator('#character-spawn-preset');
    assert.equal(await picker.locator('option').count(),7);
    assert.equal(await picker.inputValue(),'wuyi');
    if(viewport.width===1280)await picker.selectOption('dufu');
    await page.locator('#character-nickname').fill('橘洲行人');
    await page.locator('#character-confirm').click();
    await page.locator('#topbar').waitFor();
    if(viewport.width===1280){
      const chunk=await page.evaluate(async key=>{
        const {x,z}=JSON.parse(localStorage.getItem(key));
        const {chunkSize}=await (await fetch('./data/world-manifest.json')).json();
        return [x,z].map(n=>Math.floor(n/chunkSize)).join('_');
      },PROGRESS_KEY);
      assert.equal(chunk,'-4_1','first save at the selected Dufu Pavilion anchor');
    }
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    assert.equal(await page.locator('#start-button').innerText(),'继续游玩');
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).characterIdentity, PROGRESS_KEY);
    assert.equal(saved.nickname, '橘洲行人');
    assert.equal(saved.hairStyle, 1);
    assert.equal(await page.locator('#character-edit').count(), 0);
    assert.equal(await page.locator('#character-editor').isVisible(), false);
    await page.locator('#start-button').click();
    await page.locator('#topbar').waitFor();
    assert.equal(await page.locator('#character-editor').isVisible(), false);
    assert.deepEqual(errors,[]);
    console.log('PASS gallery, entry and layout',viewport.width);
    await page.close();
  }
  await checkEarlyEntry(browser,url);
  await checkBetaEntry(browser,url);
}, {native: (process.env.BROWSER_QA_NATIVE_GPU ?? (process.platform === 'win32' ? '1' : '0')) === '1'});
