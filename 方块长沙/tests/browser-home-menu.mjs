import assert from 'node:assert/strict';
import {PROGRESS_KEY} from '../src/i18n.mjs';
import {withFishingBrowser} from './browser-fishing.mjs';

function measure() {
  const box = el => {
    const {x,y,width,height} = el.getBoundingClientRect();
    return {x,y,width,height};
  };
  const buttons = [...document.querySelectorAll('.home-buttons button')];
  return {
    ids: buttons.map(el => el.id),
    boxes: [...document.querySelectorAll('.home-header,.home-brand,.home-tools > *,#home-title,.home-buttons button')].map(box),
    offsets: buttons.map(el => {
      const label = document.createRange();
      label.selectNodeContents(el);
      const rect = label.getBoundingClientRect(), button = box(el);
      return Math.abs(rect.x + rect.width/2 - button.x - button.width/2);
    }),
    overflow: document.documentElement.scrollWidth - innerWidth,
    heroCenter: Math.abs(document.querySelector('.home-hero').getBoundingClientRect().left +
      document.querySelector('.home-hero').offsetWidth/2 - innerWidth/2),
    cls: window.homeShift,
  };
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
    await page.locator('#auth-password').click();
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
  await checkBetaEntry(browser,url);
  for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
    const page = await browser.newPage({viewport,hasTouch:viewport.width===390,serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(() => {
      window.homeShift = 0;
      new PerformanceObserver(list => {
        for(const item of list.getEntries())if(!item.hadRecentInput)window.homeShift += item.value;
      }).observe({type:'layout-shift',buffered:true});
    });
    let release;
    const gate = new Promise(resolve=>{release=resolve;});
    await page.route(/\/(?:src\/app|[^/]*app-[^/]*)\.(?:mjs|js)(?:\?.*)?$/,async route=>{
      await gate; await route.continue();
    }, {times: 1});
    await page.goto(url,{waitUntil:'commit'});
    let before;
    try {
      await page.locator('.home-buttons').waitFor();
      before = await page.evaluate(measure);
    } finally { release(); }
    await page.locator('#welcome[data-boot-state="ready"][data-scene-ready="true"]').waitFor({timeout:120000});
    const after = await page.evaluate(measure);
    let delta=0;
    for(const snapshot of [before,after]){
      assert.deepEqual(snapshot.ids,['start-button','home-multiplayer']);
      assert.equal(snapshot.overflow,0);
      assert.ok(snapshot.heroCenter<=1 && snapshot.offsets.every(offset=>offset<=1),JSON.stringify(snapshot));
      assert.ok(snapshot.boxes.slice(-2).every(box=>box.height>=48),JSON.stringify(snapshot));
      assert.ok(snapshot.cls<=.01);
    }
    before.boxes.forEach((box,i)=>Object.keys(box).forEach(key=>{
      delta=Math.max(delta,Math.abs(box[key]-after.boxes[i][key]));
    }));
    assert.ok(delta<=1,JSON.stringify({before,after}));
    await page.locator('#welcome-language').selectOption('en');
    assert.equal(await page.locator('#start-button').innerText(),'Single player');
    assert.equal(await page.locator('#home-multiplayer').innerText(),'Multiplayer');
    await page.locator('#welcome-language').selectOption('zh-CN');
    for(const [trigger,panel] of [['home-multiplayer','home-network'],['welcome-account','account-panel'],
      ['home-settings','settings-panel']]){
      await page.locator('#'+trigger).click();
      await page.locator('#'+panel).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#'+panel).waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>document.activeElement.id),trigger);
    }
    for(const [button,panel] of [['welcome-online','online-panel'],['home-signin','account-panel'],['welcome-lan','lan-panel']]){
      await page.locator('#home-multiplayer').click();
      if(await page.locator('#'+button).isEnabled() && await page.locator('#'+button).isVisible()){
        await page.locator('#'+button).click();
        await page.locator('#'+panel).waitFor();
        await page.keyboard.press('Escape');
        await page.locator('#home-network').waitFor();
      }
      await page.keyboard.press('Escape');
    }
    await page.locator('#start-button').click();
    assert.equal(await page.locator('#account-panel').isVisible(),false);
    await page.locator('#character-editor').waitFor();
    await page.locator('#character-tab-features').click();
    assert.equal(await page.locator('#character-eyeShape-0').isEnabled(), true);
    await page.locator('#character-tab-hair').click();
    await page.locator('#character-hairStyle-1').click();
    await page.locator('#character-next').click();
    await page.locator('#character-nickname').fill('橘洲行人');
    await page.locator('#character-confirm').click();
    await page.locator('#topbar').waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).characterIdentity, PROGRESS_KEY);
    assert.equal(saved.nickname, '橘洲行人');
    assert.equal(saved.hairStyle, 1);
    assert.equal(await page.locator('#character-edit').count(), 0);
    assert.equal(await page.locator('#character-editor').isVisible(), false);
    await page.locator('#home-settings').click();
    await page.locator('#settings-panel').waitFor();
    assert.equal(await page.locator('#character-editor').isVisible(), false);
    await page.keyboard.press('Escape');
    await page.locator('#start-button').click();
    await page.locator('#topbar').waitFor();
    assert.equal(await page.locator('#character-editor').isVisible(), false);
    assert.deepEqual(errors,[]);
    console.log('PASS local entry and layout',JSON.stringify({viewport,delta,overflow:after.overflow,textOffsets:after.offsets,cls:after.cls}));
    await page.close();
  }
}, {native: (process.env.BROWSER_QA_NATIVE_GPU ?? (process.platform === 'win32' ? '1' : '0')) === '1'});
