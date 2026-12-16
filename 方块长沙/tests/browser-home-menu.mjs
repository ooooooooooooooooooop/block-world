import assert from 'node:assert/strict';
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

await withFishingBrowser(async (browser,url) => {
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
    });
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
      ['home-settings','settings-panel'],['character-edit','character-editor']]){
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
    await page.locator('#character-confirm').click();
    await page.locator('#topbar').waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120000});
    await page.locator('#character-edit').click();
    assert.equal(await page.locator('#character-eyeShape').isDisabled(),true);
    await page.locator('#character-hairStyle').selectOption('1');
    await page.locator('#character-confirm').click();
    await page.locator('#start-button').click();
    await page.locator('#topbar').waitFor();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({viewport,delta,overflow:after.overflow,textOffsets:after.offsets,cls:after.cls}));
    await page.close();
  }
});
