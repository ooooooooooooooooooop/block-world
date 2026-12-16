import {t} from './i18n.mjs';

export function bindHomeMenu({document,buildInfo,showPanel}) {
  const $ = id => document.getElementById(id);
  const cities = (buildInfo?.cityDescriptors ?? [{id:'changsha'}]).filter(city => !city.demo);
  const cityLabel = city => t(city.shortName || (city.id === 'changsha' ? '长沙' : (city.name || city.id)));
  const badge = $('home-city');
  const current = cities.find(city => city.id === $('online-city').value) ?? cities[0];
  let picker;
  const locale = () => {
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
  for(const [trigger,panel] of [['home-settings','settings-panel'],['home-multiplayer','home-network']]){
    const button = $(trigger);
    button.onclick = () => showPanel(panel,button);
    button.disabled = false;
  }
  $('welcome-account').disabled = false;
  locale();
  return {locale};
}
