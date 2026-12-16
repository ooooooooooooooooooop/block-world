import { cityServerUrl, createFriendRoomCode, normalizeFriendRoomCode, probeCityServer } from './online-client.mjs';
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
export function bindLanPanel({document,openPanel,lanControlEnabled=true,friendRoomsEnabled=false}){
 const $=id=>document.getElementById(id);let state=null,busy=false;
 const available=lanControlEnabled||friendRoomsEnabled;
 $('welcome-lan').disabled=!available;
 $('settings-lan').hidden=!available;
 $('lan-local').hidden=!lanControlEnabled;
 $('lan-friend-room').hidden=!friendRoomsEnabled;
 if(!available)return;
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
 const open=event=>{
  openPanel('lan-panel',event?.currentTarget);
  if(lanControlEnabled){$('lan-copy').hidden=true;void refresh();}
 };
 $('welcome-lan').onclick=$('settings-lan').onclick=open;$('lan-refresh').onclick=refresh;
 for(const action of['start','stop','firewall'])$('lan-'+action).onclick=()=>act(action);
 return{open};
}

const accountErrors = {
  API_UNCONFIGURED: '此版本尚未配置账号服务。',
  REGISTRATION_FULL: '内测注册名额已满，已有账号仍可登录。',
  REGISTRATION_CLOSED: '内测注册暂未开放。',
  INVALID_INVITE: '邀请码无效或已用完。',
  INVALID_CREDENTIALS: '账号或密码有误。',
  UNAUTHENTICATED: '请先登录账号。',
  USERNAME_TAKEN: '这个账号名已被使用。',
  INVALID_REGISTRATION: '请检查账号名和密码格式。',
};

export function bindOnlinePanels({ document, openPanel, client, onlineEnabled, requireBetaSession=false, cities, officialCityWss,
  friendCityWss, prepareCharacter, readProfile, applyProfile, joinCity, leaveCity, networkReady, profileReady }) {
  const $ = id => document.getElementById(id);
  const form = $('account-form');
  const cityForm = $('online-form');
  const choice = $('online-source');
  const address = $('online-address');
  let registering = false, working = false, review, selected, cityAttempt = 0;
  let connected = false, connecting = false, cityStatus = '', accountStatus = '', syncTimer;
  let roomStatus = '', roomSuffix = '', probeAttempt = 0, probing = false;
  let registration, sessionGeneration = 0;
  const accountNotice = label => { accountStatus = label; $('account-status').textContent = t(label); };
  const cityNotice = label => { cityStatus = label; $('online-status').textContent = t(label); };
  function roomNotice(label, suffix = '') {
    roomStatus = label;
    roomSuffix = suffix;
    $('friend-room-status').textContent = t(label) + suffix;
  }
  const errorNotice = error => {
    if (error.code === 'UNAUTHENTICATED' && !client.signedIn) clearSignedInView();
    if (error.name !== 'AbortError') accountNotice(accountErrors[error.code] ?? '账号或档案操作失败，请重试。');
  };

  let accountName = '', pendingEntry = null;
  function renderAccount() {
    $('welcome-account').textContent = client.signedIn ? accountName : t('登录 / 注册');
    $('home-signin').hidden = client.signedIn || !onlineEnabled;
    $('account-controls').hidden = !onlineEnabled;
    $('account-unconfigured').hidden = client.apiConfigured;
    form.hidden = !client.apiConfigured || client.signedIn;
    $('account-session').hidden = !client.signedIn;
    $('account-invite').hidden = !registering;
    form.elements.password.autocomplete = registering ? 'new-password' : 'current-password';
    $('account-submit').textContent = t(registering ? '注册账号' : '登录');
    $('account-register-mode').textContent = t(registering ? '返回登录' : '限额注册');
    for (const id of ['account-submit', 'account-register-mode', 'account-sync', 'account-logout', 'profile-export',
      'profile-import', 'profile-apply', 'profile-keep-local', 'profile-use-cloud', 'profile-save-copy']) $(id).disabled = working;
  }
  function clearReview() {
    review = null;
    $('profile-review').hidden = true;
    $('profile-confirm-edited').checked = false;
    $('profile-file').value = '';
  }
  function download(blob, name) {
    const url = URL.createObjectURL(new Blob([blob], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const exportFile = profile => download(client.exportProfile(profile), 'block-world-profile.json');
  async function run(work) {
    if (working) return;
    working = true;
    renderAccount();
    try { await work(); } catch (error) { errorNotice(error); }
    finally { working = false; renderAccount(); }
  }
  function renderReview() {
    if (!review) return;
    const labels = { balance: '余额', vehicleCount: '车辆数量', homeCount: '房产数量' };
    const preview = Object.entries(review.preview ?? {}).map(([key, change]) =>
      t(labels[key]) + '  ' + change.before + ' → ' + change.after);
    if (review.kind === 'cloud') {
      const timestamp = value => value ? new Date(value).toLocaleString(document.documentElement.lang) : '—';
      preview.push(t('本机更新时间') + '  ' + timestamp(review.local.updatedAt),
        t('云端更新时间') + '  ' + timestamp(review.cloud?.updatedAt));
    }
    $('profile-difference').textContent = preview.join('\n');
    $('profile-review').hidden = false;
    $('profile-edited').hidden = !review.edited;
    $('profile-apply').hidden = review.kind !== 'import';
    $('profile-keep-local').hidden = review.kind !== 'cloud';
    $('profile-use-cloud').hidden = !review.cloud?.profile;
  }
  function syncResult(result) {
    if (result.action === 'synced') {
      clearReview();
      accountNotice('云档已同步。');
    } else if (result.action === 'conflict') {
      const { local, cloud } = result;
      review = { kind: 'cloud', local, cloud, preview: cloud?.profile &&
        client.importProfile(client.exportProfile(cloud.profile), local).preview };
      renderReview();
      accountNotice('云端档案有不同版本，请选择保留方式。');
    }
  }

  const openAccount = event => { renderAccount(); openPanel('account-panel', event.currentTarget); };
  const openOnline = event => openPanel('online-panel', event.currentTarget);
  function requestSignIn(trigger, resume, autoLogin=false) {
    pendingEntry = {resume, autoLogin};
    openAccount({ currentTarget: trigger });
  }
  function requireAccount(trigger, resume) {
    if (!requireBetaSession || client.signedIn) return false;
    requestSignIn(trigger, resume, true);
    return true;
  }
  for (const id of ['welcome-account', 'home-signin', 'settings-account', 'online-account','settings-profile']) {
    $(id).onclick = event => { pendingEntry = null; openAccount(event); };
  }
  $('settings-account').hidden = $('online-account').hidden = !onlineEnabled;
  $('settings-online').hidden = !onlineEnabled;
  $('settings-online').onclick = openOnline;
  $('welcome-online').disabled = $('home-official').disabled = !onlineEnabled;
  function openServer(source,event){
    if(!connected && !connecting){choice.value=source;resetProbe();}
    openOnline(event);
  }
  $('welcome-online').onclick = event => openServer('community',event);
  function enterOfficial(event){
    openServer('official',event);
    if(connected || connecting)return;
    cityForm.requestSubmit();
    if(selected)void $('online-confirm').onclick();
  }
  $('home-official').onclick = event => {
    if(client.signedIn)return enterOfficial(event);
    const trigger=event.currentTarget;
    requestSignIn(trigger, () => enterOfficial({ currentTarget: trigger }));
  };

  $('account-register-mode').onclick = () => { registering = !registering; accountNotice(''); renderAccount(); };
  form.onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      const username = form.elements.username.value.trim();
      const password = form.elements.password.value;
      const inviteCode = form.elements.inviteCode.value.trim();
      form.elements.password.value = '';
      $('account-recovery').hidden = true;
      $('profile-recovery').value = '';
      if (registering) {
        if (!registration || registration.username !== username || registration.inviteCode !== inviteCode) {
          registration = { username, inviteCode, key: crypto.randomUUID() };
        }
        const result = await client.register({ username, password, inviteCode }, registration.key);
        registration = null;
        form.elements.inviteCode.value = '';
        $('profile-recovery').value = result.recoveryCode ?? '';
        $('account-recovery').hidden = !result.recoveryCode;
        registering = false;
        accountNotice('注册成功，请登录。');
        if (!pendingEntry?.autoLogin || $('account-panel').hidden) return;
      }
      const account = await client.login({ username, password });
      accountName = account?.nickname || username;
      sessionGeneration++;
      clearReview();
      accountNotice('已登录。可先核对并同步当前档案。');
      const entry = pendingEntry;
      pendingEntry = null;
      if (!$('account-panel').hidden) entry?.resume();
    });
  };
  function clearSignedInView() {
    sessionGeneration++;
    clearTimeout(syncTimer);
    clearReview();
    disconnect();
    registering = false;
    registration = null;
    form.reset();
    $('account-recovery').hidden = true;
    $('profile-recovery').value = '';
    renderAccount();
  }
  $('account-logout').onclick = () => {
    clearSignedInView();
    void run(async () => { await client.logout(); accountNotice('已退出登录。'); });
  };
  $('account-sync').onclick = () => run(async () => syncResult(await client.syncCloudProfile(await readProfile())));
  $('profile-export').onclick = () => run(async () => exportFile(await readProfile()));
  $('profile-import').onclick = () => $('profile-file').click();
  $('profile-file').onchange = () => {
    const file = $('profile-file').files[0];
    if (!file) return;
    void run(async () => {
      clearReview();
      if (file.size > 8 * 1024 * 1024) throw new TypeError('Profile file too large');
      const raw = await file.text(), local = await readProfile();
      const result = client.importProfile(raw, local);
      review = { kind: 'import', raw, local, edited: result.requiresConfirmation, preview: result.preview };
      renderReview();
      accountNotice('请核对档案差异后确认。');
    });
  };
  $('profile-apply').onclick = () => run(async () => {
    if (!review || review.kind !== 'import') return;
    if (!profileReady()) return accountNotice('请停下正在进行的活动，再应用档案。');
    const local = await readProfile();
    const imported = client.importProfile(review.raw, local, { confirmEdited: $('profile-confirm-edited').checked });
    if (!imported.profile) return accountNotice('请确认使用修改过的档案。');
    await applyProfile(imported.profile, local);
    clearReview();
    accountNotice('档案已导入。');
  });
  $('profile-keep-local').onclick = () => run(async () => {
    if (review?.kind !== 'cloud') return;
    syncResult(await client.syncCloudProfile(await readProfile(), { replace: review.cloud }));
  });
  $('profile-use-cloud').onclick = () => run(async () => {
    if (!review?.cloud?.profile || !client.signedIn) return;
    if (!profileReady()) return accountNotice('请停下正在进行的活动，再应用档案。');
    await applyProfile(review.cloud.profile, await readProfile());
    client.useCloudSnapshot(review.cloud);
    clearReview();
    accountNotice('已采用云端档案。');
  });
  $('profile-save-copy').onclick = () => run(async () => {
    if (!review) return;
    if (review.kind === 'import') return exportFile(review.local);
    exportFile(review.cloud?.profile ?? review.local);
  });

  function scheduleSync() {
    clearTimeout(syncTimer);
    if (!client.linked || review) return;
    const generation = sessionGeneration;
    syncTimer = setTimeout(() => {
      if (working || review || !client.linked) return;
      // A logout can proceed while this read is pending. The session owns its request.
      void readProfile().then(profile => {
        if (generation !== sessionGeneration || !client.linked || working || review) return;
        return client.syncCloudProfile(profile, { snapshotOnly: true }).then(result => {
          if (generation === sessionGeneration) syncResult(result);
        });
      }).catch(error => { if (generation === sessionGeneration) errorNotice(error); });
    }, 2000);
  }

  function cityControls() {
    $('online-host').hidden = !selected;
    $('online-confirm').hidden = !selected || connecting || connected;
    $('online-disconnect').hidden = !connecting && !connected;
    $('online-address-label').hidden = choice.value !== 'community';
    $('online-test').hidden = $('online-community-help').hidden = choice.value !== 'community';
    $('online-test').disabled = probing || connecting || connected;
    for (const id of ['online-city', 'online-source', 'online-address', 'online-review']) $(id).disabled = connecting || connected;
    for (const id of ['friend-room-code', 'friend-room-create', 'friend-room-join']) $(id).disabled = connecting || connected;
    $('friend-room-leave').hidden = !connecting && !connected;
  }
  function clearCitySelection() { selected = null; cityControls(); }
  function disconnect() {
    cityAttempt++;
    connecting = connected = false;
    leaveCity();
    clearCitySelection();
    cityNotice('');
    roomNotice('');
    $('friend-room-share').hidden = true;
  }
  for (const city of cities) $('online-city').add(new Option('', city.id));
  function resetProbe() {
    probeAttempt++;
    probing = false;
    $('online-test-status').textContent = '';
    clearCitySelection();
  }
  cityForm.oninput = resetProbe;
  choice.onchange = resetProbe;
  const cityName = id => t(id === 'changsha' ? '长沙' : id === 'demo' ? '合成演示城' : id);
  $('online-test').onclick = async () => {
    const attempt = ++probeAttempt;
    const status = $('online-test-status');
    probing = true;
    cityControls();
    try {
      const endpoint = cityServerUrl(address.value);
      status.textContent = t('正在测试连接…');
      const available = await probeCityServer(endpoint);
      if (attempt !== probeAttempt) return;
      status.textContent = available?.length ? t('服务器可连接，可用城市：') + available.map(cityName).join('、')
        : t('WebSocket 已连通，服务器未提供城市列表。');
      if (available?.length && !available.includes($('online-city').value)) {
        const match = cities.find(city => available.includes(city.id));
        if (match) { $('online-city').value = match.id; clearCitySelection(); }
      }
    } catch {
      if (attempt === probeAttempt) status.textContent = t('连接测试失败，请检查 WSS 地址和服务器状态。');
    } finally {
      if (attempt === probeAttempt) { probing = false; cityControls(); }
    }
  };
  cityForm.onsubmit = event => {
    event.preventDefault();
    clearCitySelection();
    const official = choice.value === 'official';
    const raw = official ? officialCityWss : address.value;
    if (!raw && official) return cityNotice('此版本尚未配置官方线路。');
    try {
      const url = new URL(cityServerUrl(raw));
      selected = { endpoint: url.href, host: url.host, official, city: cities.find(item => item.id === $('online-city').value) };
      $('online-host').textContent = t('即将连接到') + ' ' + url.host +
        (official ? '' : '\n' + t('社区服可以看到你的角色和位置。请确认你信任此服务器。'));
      cityNotice('');
      cityControls();
    } catch { cityNotice('请输入有效的 WSS 地址。'); }
  };
  async function connect(target, trigger) {
    if (!target?.city || connecting || connected || !networkReady()) return;
    const {roomCode} = target;
    const panel = roomCode ? 'lan-panel' : 'online-panel';
    const resume = () => {
      openPanel(panel, trigger);
      void connect(target, trigger);
    };
    const notice = roomCode ? roomNotice : cityNotice;
    if (requireAccount(trigger, resume)) return;
    if (target.official && !roomCode && !client.signedIn) return notice('请先登录账号。');
    if (!target.city.demo && prepareCharacter?.(resume)) return;
    const attempt = ++cityAttempt;
    connecting = true;
    notice('正在连接城市…');
    cityControls();
    try {
      const usesOfficialAccount = target.official || target.endpoint === officialCityWss;
      const ticket = usesOfficialAccount && client.signedIn && client.apiConfigured
        ? await client.requestCityTicket(target.endpoint, target.city.id) : undefined;
      if (attempt !== cityAttempt) return;
      await joinCity({ ...target, ticket, active: () => attempt === cityAttempt,
        onStatus(next, lineId) {
          if (attempt !== cityAttempt) return;
          connecting = false;
          connected = next === 'joined';
          const labels = { joined: '已连接线路', closed: '在线连接已断开。', failed: '在线连接失败，请核对地址和城市版本。',
            TICKET_REQUIRED: '此线路需要登录。', PACK_MISMATCH: '服务器城市版本与本机不兼容。',
            SERVER_FULL: '线路已满，请稍后再试。', LINE_FULL: '好友房间已满。',
            ROOM_UNSUPPORTED: '此服务器尚未支持好友房间。', CITY_DISABLED: '此服务器未开放所选城市。' };
          notice(labels[next] ?? labels.failed, connected ? ' ' + lineId : '');
          if (roomCode) {
            $('friend-room-share').hidden = !connected;
            $('friend-room-share-code').value = roomCode;
            if (connected) roomNotice('已加入好友房间', ' ' + roomCode);
          } else if (connected) $('online-status').textContent += ' ' + lineId;
          if (!connected) clearCitySelection();
          cityControls();
        } });
    } catch (error) {
      if (attempt !== cityAttempt) return;
      connecting = false;
      notice(accountErrors[error.code] ?? '在线连接失败，请核对地址和城市版本。');
      cityControls();
    }
  }
  $('online-confirm').onclick = event => connect(selected, event?.currentTarget ?? $('online-confirm'));
  $('online-disconnect').onclick = disconnect;
  function joinFriendRoom(roomCode, trigger) {
    if (!roomCode) {
      roomNotice('请输入 4–8 位字母或数字口令。');
      $('friend-room-code').focus();
      return;
    }
    try {
      const endpoint = new URL(cityServerUrl(friendCityWss));
      const city = cities.find(item => item.id === 'changsha');
      if (!city) return roomNotice('此服务器未开放所选城市。');
      void connect({endpoint: endpoint.href, host: endpoint.host, official: true, city, roomCode}, trigger);
    } catch { roomNotice('此版本尚未配置官方线路。'); }
  }
  $('friend-room-create').onclick = event => {
    const code = createFriendRoomCode();
    $('friend-room-code').value = code;
    joinFriendRoom(code, event.currentTarget);
  };
  $('friend-room-form').onsubmit = event => {
    event.preventDefault();
    joinFriendRoom(normalizeFriendRoomCode($('friend-room-code').value), $('friend-room-join'));
  };
  $('friend-room-copy').onclick = async () => {
    const field = $('friend-room-share-code');
    try {
      await navigator.clipboard.writeText(field.value);
      roomNotice('口令已复制', ' ' + field.value);
    } catch {
      field.focus();
      field.select();
      roomNotice('口令已选中，可长按或使用快捷键复制。');
    }
  };
  $('friend-room-leave').onclick = disconnect;
  function locale() {
    for (const option of $('online-city').options) option.textContent = cityName(option.value);
    accountNotice(accountStatus);
    cityNotice(cityStatus);
    roomNotice(roomStatus, roomSuffix);
    renderAccount();
    renderReview();
  }
  locale();
  cityControls();
  return { locale, scheduleSync, disconnect, requireAccount };
}
