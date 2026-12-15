import { localizedText, t } from './i18n.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

export function bindCarpoolControls({document, panel, onBoard, onAlight}) {
 const details=document.createElement('div');
 const hud=document.createElement('button');
 hud.id='carpool-alight';
 hud.type='button';
 hud.className='secondary';
 hud.style.cssText='position:fixed;bottom:5rem;left:50%;transform:translateX(-50%);z-index:10';
 hud.hidden=true;
 hud.onclick=onAlight;
 document?.body?.append?.(hud);
 panel.append(details);
 let signature;
 return ({candidates, seat, showHud})=>{
  const spec=seat&&vehicleSpec(seat.vehicleId);
  const description=spec?[t(spec.name),t(seat.seatIndex===0?'副驾':'后排'),
   t('乘坐舒适度')+' '+Math.round(spec.rideFeel.passengerComfort*100)+'%'].join(' · '):'';
  const next=JSON.stringify([description,t('下车'),t('上车同乘'),candidates]);
  hud.hidden=!seat||!showHud;
  if(next===signature)return;
  signature=next;
  details.replaceChildren();
  const button=(label,click)=>{
   const control=document.createElement('button');
   control.type='button';control.className='secondary';control.textContent=label;control.onclick=click;
   return control;
  };
  if(spec){
   const row=document.createElement('p');row.textContent=description+' ';
   row.append(button(t('下车'),onAlight));
   details.append(row);
   hud.textContent=t('下车')+' · '+description;
  }else{
   for(const {id,name,vehicleId} of candidates){
    const row=document.createElement('p');
    row.textContent=name+' · '+t(vehicleSpec(vehicleId).name)+' ';
    row.append(button(t('上车同乘'),()=>onBoard(id)));
    details.append(row);
   }
  }
 };
}
// LAN is a menu action. No network polling or DOM work runs during exploration.
export const staticRoomsNotice=()=>localizedText({
 zh:'当前为公网单机内测版，局域网联机请使用本地模式',
 en:'This public beta is single-player. Use the local build to play on a LAN.',
});

export function bindLanPanel({document,openPanel,roomsEnabled=true}){
 const $=id=>document.getElementById(id);let state=null,busy=false;
 if(!roomsEnabled){
  const open=()=>{
   $('lan-state').textContent=staticRoomsNotice();
   openPanel('lan-panel');
  };
  for(const child of $('lan-panel').children){
   if(!child.matches('.close, #lan-title, #lan-state'))child.hidden=true;
  }
  $('welcome-lan').onclick=$('settings-lan').onclick=open;
  return {open};
 }
 const notice=text=>{$('lan-message').textContent=t(text);};
 const pending=on=>{busy=on;for(const id of['lan-start','lan-stop','lan-firewall','lan-refresh'])$(id).disabled=on;};
 function render(next){
  state=next;$('lan-state').textContent=next.enabled?t('共享已开启'):t('共享已关闭');$('lan-state').dataset.enabled=String(next.enabled);
  $('lan-host-actions').hidden=!next.canManage;$('lan-guest-note').hidden=Boolean(next.canManage);
  $('lan-start').hidden=next.enabled;$('lan-stop').hidden=!next.enabled;$('lan-firewall').hidden=!next.canConfigureFirewall;
  $('lan-firewall').disabled=busy||!next.enabled;$('lan-firewall').textContent=next.firewallConfigured?t('已允许设备连接'):t('允许设备连接');
  $('lan-addresses').replaceChildren();const addresses=next.addresses.filter(a=>!a.virtual);for(const row of addresses.length?addresses:next.addresses){
   const box=document.createElement('div'),label=document.createElement('span'),url=document.createElement('a'),copy=document.createElement('button');box.className='lan-address';label.textContent=row.name;url.href=row.url;url.textContent=row.url;url.target='_blank';url.rel='noopener';copy.className='secondary';copy.textContent=t('复制地址');
   copy.onclick=async()=>{try{if(!globalThis.navigator?.clipboard)throw Error('select');await navigator.clipboard.writeText(row.url);notice(t('地址已复制，可以发送给同一局域网的朋友。'));}catch{const field=$('lan-copy');field.hidden=false;field.value=row.url;field.focus();field.select();notice(t('地址已选中，按 Ctrl+C 复制。'));}};
   box.append(label,url,copy);$('lan-addresses').append(box);
  }
  $('lan-empty').hidden=next.enabled&&next.addresses.length>0;
  $('lan-empty').textContent=next.enabled?t('暂未检测到局域网地址，请连接 Wi-Fi 或网线后刷新。'):t('开启后，这里会显示其他电脑可以打开的地址。');
  if(next.portConflict)notice(t('共享端口被其他程序占用，请关闭冲突程序后重试。'));
 }
 async function request(action){
  const response=await fetch('/__game_lan',action?{method:'POST',headers:{'Content-Type':'application/json','X-Block-Changsha-Control':state?.token??''},body:JSON.stringify({action})}:{cache:'no-store'});
  if(response.status===404)throw Error(t('请在本机启动游戏后开启局域网共享。'));const data=await response.json();if(!response.ok)throw Error(data.message||t('共享状态暂时无法读取。'));return data;
 }
 async function refresh(){pending(true);notice(t('正在读取共享状态…'));try{render(await request());notice(t('同一局域网内的电脑可以使用这里的地址。'));}catch(e){notice(e.message);$('lan-host-actions').hidden=true;$('lan-state').textContent=t('共享服务未连接');}finally{pending(false);if(state)$('lan-firewall').disabled=!state.enabled;}}
 async function act(action){if(busy)return;pending(true);notice(action==='start'?t('正在开启共享…'):action==='stop'?t('正在关闭共享…'):t('请在 Windows 管理员确认中允许连接…'));
  try{render(await request(action));notice(action==='start'?t('共享已开启，复制地址即可邀请其他电脑。'):action==='stop'?t('共享已关闭，本机游览可以继续。'):t('已允许专用网络内的其他设备连接。'));}catch(e){notice(e.message);}finally{pending(false);if(state)$('lan-firewall').disabled=!state.enabled;}
 }
 const open=()=>{openPanel('lan-panel');$('lan-copy').hidden=true;refresh();};
 $('welcome-lan').onclick=$('settings-lan').onclick=open;$('lan-refresh').onclick=refresh;
 for(const action of['start','stop','firewall'])$('lan-'+action).onclick=()=>act(action);
 return{open};
}
