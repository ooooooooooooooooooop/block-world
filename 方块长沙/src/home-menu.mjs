import {getLocale,PROGRESS_KEY,t} from './i18n.mjs';

export function bindHomeMenu({document,buildInfo,showPanel}) {
  const $ = id => document.getElementById(id);
  const cities = (buildInfo?.cityDescriptors ?? [{id:'changsha'}]).filter(city => !city.demo);
  const cityLabel = city => t(city.shortName || (city.id === 'changsha' ? '长沙' : (city.name || city.id)));
  const badge = $('home-city');
  const onlineCity = $('online-city');
  const current = cities.find(city => city.id === onlineCity?.value) ?? cities[0];
  const languageToggle = $('welcome-language-toggle');
  const languageSelect = $('welcome-language');
  let picker;
  const account = $('welcome-account');
  const locale = () => {
    let saved;
    try { saved = JSON.parse(globalThis.localStorage?.getItem(PROGRESS_KEY)); } catch {}
    const en = getLocale()==='en';
    if (languageToggle) {
      languageToggle.setAttribute('aria-label', en ? 'Switch language' : '切换语言');
    }
    if (account && account.dataset?.signedIn !== 'true') {
      const label = account.textContent?.trim() ?? '';
      if (!label || label === '登录' || label === 'Sign in' || label === '登录 / 注册' || label === 'Sign in / Register') {
        account.textContent = en ? 'Sign in' : '登录';
      }
    }
    const startButton = $('start-button');
    if (startButton) startButton.textContent = saved ? (en?'Continue playing':'继续游玩') : (en?'Enter world':'进入世界');
    const title = $('home-title');
    if (title) title.textContent = en ? 'Block World' : '方块世界';
    const brandName = document.querySelector('.home-brand b');
    if (brandName) brandName.textContent = en ? 'Block World' : '方块世界';
    const subtitle = document.querySelector('.home-subtitle');
    if (subtitle) subtitle.textContent = en ? 'A life sandbox in a full-scale open city' : '真实比例开放城市生活沙盒';
    const multiplayer = $('home-multiplayer');
    if (multiplayer) multiplayer.textContent = en?'Servers / Host':'服务器 / 开服';
    if(!current)return;
    const city = cities.find(item => item.id === picker?.value) ?? current;
    const brandCity = document.querySelector('.home-brand-city');
    if (brandCity) brandCity.textContent = cityLabel(city);
    if(picker){
      cities.forEach((item,index)=>{picker.options[index].textContent=cityLabel(item);});
    }else if(badge){
      badge.textContent = cityLabel(city);
    }
    const officialNote = $('home-official')?.querySelector('small');
    if (officialNote) {
      officialNote.textContent = t('加入长沙 · 自动分线').replace(t('长沙'),cityLabel(city));
    }
  };
  if(cities.length > 1 && badge){
    picker = document.createElement('select');
    picker.setAttribute('aria-label', t('城市'));
    for(const city of cities)picker.add(new Option(cityLabel(city), city.id));
    picker.value = current.id;
    picker.onchange = () => {
      if (onlineCity) onlineCity.value = picker.value;
      $('online-form')?.dispatchEvent(new Event('input'));
      locale();
    };
    badge.replaceChildren(picker);
  }
  for(const [trigger,panel] of [['home-settings','settings-panel'],['home-server','home-network']]){
    const button = $(trigger);
    if (!button) continue;
    button.onclick = () => showPanel(panel,button);
    button.disabled = false;
  }
  if (languageToggle && languageSelect) {
    languageToggle.onclick = () => {
      languageSelect.value = getLocale() === 'en' ? 'zh-CN' : 'en';
      languageSelect.dispatchEvent(new Event('change'));
    };
  }
  if (account) {
    account.disabled = false;
  }
  locale();
  return {locale};
}
