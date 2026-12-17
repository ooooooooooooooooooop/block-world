import {getLocale,PROGRESS_KEY,t} from './i18n.mjs';

export function bindHomeMenu({document,buildInfo,showPanel}) {
  const $ = id => document.getElementById(id);
  const cities = (buildInfo?.cityDescriptors ?? [{id:'changsha'}]).filter(city => !city.demo);
  const cityLabel = city => t(city.shortName || (city.id === 'changsha' ? '长沙' : (city.name || city.id)));
  const badge = $('home-city');
  const current = cities.find(city => city.id === $('online-city').value) ?? cities[0];
  let picker;
  const locale = () => {
    let saved;
    try { saved = JSON.parse(globalThis.localStorage?.getItem(PROGRESS_KEY)); } catch {}
    const en = getLocale()==='en';
    $('start-button').textContent = saved ? (en?'Continue playing':'继续游玩') : (en?'Enter world':'进入世界');
    $('home-title').textContent = en ? 'Block World' : '方块世界';
    document.querySelector('.home-subtitle').textContent = en ? 'A life sandbox in a full-scale open city' : '真实比例开放城市生活沙盒';
    $('home-multiplayer').textContent = en?'Servers / Host':'服务器 / 开服';
    if(!current)return;
    const city = cities.find(item => item.id === picker?.value) ?? current;
    if(picker){
      cities.forEach((item,index)=>{picker.options[index].textContent=cityLabel(item);});
    }else{
      badge.textContent = cityLabel(city);
    }
    $('home-official').querySelector('small').textContent =
      t('加入长沙 · 自动分线').replace(t('长沙'),cityLabel(city));
  };
  if(cities.length > 1){
    picker = document.createElement('select');
    picker.setAttribute('aria-label', t('城市'));
    for(const city of cities)picker.add(new Option(cityLabel(city), city.id));
    picker.value = current.id;
    picker.onchange = () => {
      $('online-city').value = picker.value;
      $('online-form').dispatchEvent(new Event('input'));
      locale();
    };
    badge.replaceChildren(picker);
  }
  for(const [trigger,panel] of [['home-settings','settings-panel'],['home-server','home-network']]){
    const button = $(trigger);
    button.onclick = () => showPanel(panel,button);
    button.disabled = false;
  }
  const account = $('welcome-account');
  // The shared account panel also refreshes this label after authentication changes.
  const compactLogin = () => {
    if (account.textContent === t('登录 / 注册')) account.textContent = getLocale() === 'en' ? 'Sign in' : '登录';
  };
  new MutationObserver(compactLogin).observe(account,{childList:true});
  compactLogin();
  account.disabled = false;
  locale();
  return {locale};
}
