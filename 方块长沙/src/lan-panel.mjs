import { cityServerUrl, createFriendRoomCode, normalizeFriendRoomCode, probeCityServer } from './online-client.mjs';
import {confirmCommunityEndpoint, parseCommunityEndpoint} from './entry-intent.mjs';
import { getLocale, localizedText, message, t } from './i18n.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

export {mountServerPanel} from './server-panel.mjs';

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
 const friendOnly=!lanControlEnabled&&friendRoomsEnabled;
 $('welcome-lan').disabled=!available;
 $('settings-lan').hidden=!available;
 $('lan-local').hidden=!lanControlEnabled;
 $('lan-friend-room').hidden=!friendRoomsEnabled;
 const syncLanLabels=()=>{
  if(!friendOnly)return;
  const label=t('好友房间');
  $('welcome-lan').textContent=label;
  if($('settings-lan'))$('settings-lan').textContent=label;
  if($('lan-title'))$('lan-title').textContent=label;
 };
 syncLanLabels();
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
  syncLanLabels();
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
  INVALID_CREDENTIALS: '邮箱、账号或密码有误',
  UNAUTHENTICATED: '请先登录账号。',
  USERNAME_TAKEN: '这个账号名已被使用。',
  INVALID_EMAIL: '请输入有效的邮箱地址。',
  INVALID_EMAIL_CODE: '验证码错误，请重新输入。',
  EMAIL_CODE_EXPIRED: '验证码已过期或次数已用尽，请重新发送。',
  EMAIL_CODE_DISABLED: '邮箱验证码服务暂不可用，可使用密码登录',
  MAIL_TEMPORARILY_UNAVAILABLE: '邮件暂时无法发送，请稍后重试。',
  EMAIL_ALREADY_REGISTERED: '此邮箱已注册，请返回登录。',
  INVALID_PASSWORD: '密码至少 8 位，请输入有效的新密码。',
  INVALID_REGISTRATION: '请检查用户名、密码（至少 8 位）或邀请码。',
  EMAIL_VERIFICATION_REQUIRED: '当前服务仅支持邮箱验证码注册。',
  AUTH_BUSY: '正在处理中，请稍候。',
  EMAIL_ALREADY_BOUND: '此账号已绑定邮箱，无需重复绑定。',
  OAUTH_IDENTITY_CONFLICT: '该第三方账号或邮箱存在绑定冲突，请使用原方式登录。',
  OAUTH_DISABLED: '该第三方登录方式暂未开启。',
  OAUTH_PENDING_INVALID: '登录确认已过期，请重新登录。',
  OAUTH_PENDING_EXPIRED: '登录确认已过期，请重新登录。',

};

export function bindOnlinePanels({ document, openPanel, client, onlineEnabled, requireBetaSession=false, authReturn, offline=false, cities, officialCityWss,
  friendCityWss, prepareCharacter, readProfile, applyProfile, joinCity, leaveCity, networkReady, profileReady }) {
  const $ = id => document.getElementById(id);
  const form = $('account-form');
  const cityForm = $('online-form');
  const choice = $('online-source');
  const address = $('online-address');
  let working = false, review, selected, cityAttempt = 0;
  let connected = false, connecting = false, cityStatus = '', accountStatus = '', syncTimer;
  let roomStatus = '', roomSuffix = '', probeAttempt = 0, probing = false, probeController;
  let sessionGeneration = 0;
  let mode = 'password', capabilities = null, capabilityFailed = false;
  let challengeId = '', accountEmail = '', fieldError = '', cooldownTimer;
  let registerIdempotencyKey = '';
  const deadlines = new Map();
  const challenges = new Map();
  const fields = form.elements;
  const isPending = () => mode === 'invite' || mode === 'email_confirmation';
  const canEmailCode = () => capabilities?.emailCodeEnabled === true;
  const canUsernameRegister = () => capabilities?.usernameRegisterEnabled === true;
  const registerFlow = () => canEmailCode() ? 'email' : (canUsernameRegister() ? 'username' : null);
  const isUsernameRegisterMode = () => mode === 'register' && registerFlow() === 'username';
  const isValidUsername = value => typeof value === 'string' && value.length <= 128 &&
    /^[\p{L}\p{N}][\p{L}\p{N}_.-]{2,31}$/u.test(value.normalize('NFKC').trim().toLowerCase());
  const resetRegisterKey = () => { registerIdempotencyKey = ''; };
  const cooldownKey = () => isPending() ? 'oauth-pending' : fields.email.value.trim().toLowerCase();
  const challengeKey = () => `${cooldownKey()}:${mode}`;
  const normalizeCode = value => String(value ?? '').replace(/\s+/g, '').slice(0, 6);
  const disabledMessage = '邮箱验证码服务暂不可用，可使用密码登录';
  const registrationDisabledMessage = '当前服务暂未开放注册，已有账号仍可使用密码登录。';
  function clearFieldError() {
    fieldError = '';
    $('auth-error').textContent = '';
    for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
  }
  function fieldNotice(field, label) {
    clearFieldError();
    fieldError = label;
    $('auth-error').textContent = t(label);
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      field.focus();
    }
  }
  function switchMode(next) {
    mode = next;
    challengeId = challenges.get(challengeKey()) || '';
    fields.code.value = fields.password.value = fields.inviteCode.value = '';
    resetRegisterKey();
    clearFieldError();
    accountNotice('');
    renderAccount();
  }
  function renderCooldown() {
    clearTimeout(cooldownTimer);
    const button = $('auth-send');
    const seconds = Math.max(0, Math.ceil(((deadlines.get(cooldownKey()) || 0) - Date.now()) / 1000));
    button.disabled = working || seconds > 0 || !capabilities?.emailCodeEnabled;
    button.textContent = seconds ? message`请在 ${seconds} 秒后重试` : t('发送验证码');
    if (seconds && !button.hidden) {
      cooldownTimer = setTimeout(renderCooldown, 1000);
      cooldownTimer?.unref?.();
    }
    if (!seconds) deadlines.delete(cooldownKey());
  }
  document.addEventListener('visibilitychange', renderCooldown);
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
    const accountButton = $('welcome-account');
    accountButton.textContent = client.signedIn ? accountName : t('登录');
    if (accountButton.dataset) accountButton.dataset.signedIn = String(client.signedIn);
    $('home-signin').hidden = client.signedIn || !onlineEnabled;
    $('account-controls').hidden = !onlineEnabled;
    $('account-unconfigured').hidden = client.apiConfigured;
    const pending = isPending(), password = mode === 'password', binding = mode === 'bind';
    const usernameRegister = isUsernameRegisterMode();
    const available = onlineEnabled && !offline && client.apiConfigured;
    const choosing = available && !client.signedIn && !pending;
    const headings = {invite:'输入内测邀请码完成建号', email_confirmation:'输入邮箱验证码确认归属',
      bind:'绑定邮箱', register:'注册', reset_password:'重置密码'};
    $('account-title').textContent = t(headings[mode] || (client.signedIn || offline || !onlineEnabled ? '账号与档案' : '登录'));
    $('auth-navigation').hidden = !choosing;
    $('auth-prompt').textContent = t(password ? '没有账号？' : mode === 'register' ? '已有账号？' : '');
    $('account-register-mode').hidden = !password;
    $('auth-back').hidden = password;
    $('auth-back').textContent = t(mode === 'register' ? '登录' : '返回登录');
    $('account-methods').hidden = !choosing || !password;
    for (const provider of ['google','github']) $('auth-' + provider).hidden = capabilities?.oauth?.[provider] !== true;
    document.querySelector('.auth-divider').hidden = $('auth-google').hidden && $('auth-github').hidden;
    $('auth-retry').hidden = !available || !capabilityFailed;
    const disabledEl = $('auth-disabled');
    let disabledNotice = '';
    if (available) {
      if (capabilityFailed) {
        disabledNotice = '账号服务暂不可用，请重试或继续离线游玩。';
      } else if (capabilities) {
        if (!canEmailCode() && !canUsernameRegister()) {
          disabledNotice = registrationDisabledMessage;
        } else if (!canEmailCode() && canUsernameRegister()) {
          disabledNotice = capabilities.registrationMode === 'closed'
            ? '内测注册暂未开放，已有账号可使用密码登录。'
            : '邮箱验证码服务暂不可用，可使用用户名和密码注册或登录。';
        }
      }
    }
    disabledEl.hidden = !disabledNotice;
    if (disabledNotice) disabledEl.textContent = t(disabledNotice);
    form.hidden = !available || (client.signedIn && !binding);
    $('account-session').hidden = !client.signedIn || binding;
    $('auth-bind').hidden = Boolean(accountEmail) || !capabilities?.emailCodeEnabled;
    const visible = {identifier:password || usernameRegister, email:!pending && !password && !usernameRegister,
      code:!password && mode !== 'invite' && !usernameRegister,
      password:password || binding || mode === 'register' || mode === 'reset_password',
      inviteCode:mode === 'invite' || (mode === 'register' && capabilities?.registrationMode === 'invite')};
    for (const [name, show] of Object.entries(visible)) {
      (name === 'password' ? $('auth-password-field') : fields[name].closest('label')).hidden = !show;
      fields[name].readOnly = working;
    }
    const identifierLabel = $('auth-identifier-label');
    if (identifierLabel) identifierLabel.textContent = t(usernameRegister ? '用户名' : '邮箱或用户名');
    fields.identifier.placeholder = t(usernameRegister ? '输入 3–32 位用户名' : '输入您的邮箱或用户名');
    $('auth-send').hidden = !visible.code;
    $('auth-send').parentElement.hidden = !visible.code;
    fields.password.autocomplete = password || binding ? 'current-password' : 'new-password';
    const needsPasswordRule = mode === 'register' || mode === 'reset_password';
    fields.password.placeholder = t(needsPasswordRule ? '密码至少 8 位' : '输入密码');
    const passwordHint = $('auth-password-hint');
    if (passwordHint) {
      passwordHint.hidden = !needsPasswordRule;
      passwordHint.textContent = t('密码至少 8 位');
    }
    $('auth-password-label').textContent = t(password ? '密码' : binding ? '当前密码' : mode === 'register' ? '设置密码' : '新密码');
    $('account-submit').textContent = t(pending ? '完成登录' : headings[mode] || '登录');
    $('auth-reset').hidden = !choosing || !password;
    $('auth-cancel').hidden = !pending && !binding;
    $('auth-error').textContent = t(fieldError);
    for (const id of ['auth-google','auth-github','auth-back','auth-bind','auth-cancel','auth-reset',
      'account-submit', 'account-register-mode', 'account-sync', 'account-logout', 'profile-export',
      'profile-import', 'profile-apply', 'profile-keep-local', 'profile-use-cloud', 'profile-save-copy']) $(id).disabled = working;
    renderCooldown();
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
  function requestSignIn(trigger, resume) {
    pendingEntry = {resume};
    openAccount({ currentTarget: trigger });
  }
  function requireAccount(trigger, resume) {
    if (!requireBetaSession || client.signedIn) return false;
    requestSignIn(trigger, resume);
    return true;
  }
  for (const id of ['welcome-account', 'home-signin', 'settings-account', 'online-account','settings-profile']) {
    $(id).onclick = event => { pendingEntry = null; openAccount(event); };
  }
  $('welcome-account').disabled = false;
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

  function choose(next) {
    if (next === 'password') return switchMode('password');
    if (capabilityFailed) return accountNotice('账号服务暂不可用，请重试或稍后再试。');
    if (!capabilities) {
      void loadCapabilities();
      return accountNotice('正在获取账号服务能力，请稍候。');
    }
    if (next === 'register') {
      if (capabilities.registrationMode === 'closed') return accountNotice(accountErrors.REGISTRATION_CLOSED);
      if (!registerFlow()) return accountNotice(registrationDisabledMessage);
      return switchMode('register');
    }
    if (!canEmailCode()) return accountNotice(disabledMessage);
    switchMode(next);
  }
  $('auth-back').onclick = () => choose('password');
  $('account-register-mode').onclick = () => choose('register');
  $('auth-reset').onclick = () => choose('reset_password');
  $('auth-bind').onclick = () => choose('bind');
  function resumeEntry() {
    const entry = pendingEntry;
    pendingEntry = null;
    if (!$('account-panel').hidden) entry?.resume();
  }
  function signedIn(result) {
    const account = result.account ?? result;
    accountName = account.nickname || account.displayName || account.username || account.email || t('已登录');
    accountEmail = account.email || '';
    sessionGeneration++;
    challenges.clear();
    clearReview();
    form.reset();
    switchMode('password');
    accountNotice('已登录。可先核对并同步当前档案。');
    if (result.recoveryCode) {
      $('profile-recovery').value = result.recoveryCode;
      $('account-recovery').hidden = false;
      $('profile-recovery').focus();
    } else resumeEntry();
  }
  $('auth-saved').onclick = () => {
    $('profile-recovery').value = '';
    $('account-recovery').hidden = true;
    $('account-sync').focus();
    resumeEntry();
  };
  $('auth-copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('profile-recovery').value); accountNotice('恢复码已复制。'); }
    catch { $('profile-recovery').focus(); $('profile-recovery').select(); accountNotice('恢复码已选中，请复制。'); }
  };
  async function showPending() {
    const {flow} = await client.pendingOAuth();
    if (!['invite','email_confirmation'].includes(flow)) throw new Error('Unknown pending flow');
    switchMode(flow);
    openAccount({currentTarget:$('welcome-account')});
    (flow === 'invite' ? fields.inviteCode : $('auth-send')).focus();
  }
  $('auth-cancel').onclick = () => run(async () => {
    if (isPending()) {
      await client.cancelOAuth();
      challenges.delete('oauth-pending:email_confirmation');
    }
    switchMode('password');
  });
  function authFailure(error) {
    if (error.code === 'UNAUTHENTICATED') clearSignedInView();
    if (error.code === 'EMAIL_CODE_EXPIRED') {
      challenges.delete(challengeKey());
      challengeId = '';
    }
    if (error.retryAfterSeconds > 0) {
      $('account-status').textContent = message`请在 ${error.retryAfterSeconds} 秒后重试`;
      deadlines.set(cooldownKey(), Date.now() + error.retryAfterSeconds * 1000);
      renderCooldown();
      return;
    }
    if (error.code === 'EMAIL_CODE_DISABLED') {
      capabilities = {...capabilities, emailCodeEnabled:false};
      if (!isPending()) switchMode('password');
      return accountNotice(disabledMessage);
    }
    if (error.code === 'EMAIL_VERIFICATION_REQUIRED') {
      capabilities = {...capabilities, usernameRegisterEnabled:false};
      resetRegisterKey();
      if (!isPending()) switchMode('password');
      return accountNotice(accountErrors.EMAIL_VERIFICATION_REQUIRED);
    }
    if (error.code === 'USERNAME_TAKEN') resetRegisterKey();
    const field = {USERNAME_TAKEN:'identifier',INVALID_EMAIL:'email',INVALID_EMAIL_CODE:'code',EMAIL_CODE_EXPIRED:'code',INVALID_INVITE:'inviteCode',
      INVALID_CREDENTIALS:'password',INVALID_PASSWORD:'password',INVALID_REGISTRATION:'password',EMAIL_ALREADY_REGISTERED:'email'}[error.code];
    const label = mode === 'bind' && error.code === 'EMAIL_ALREADY_REGISTERED'
      ? '此邮箱已被其他账号使用。' : accountErrors[error.code];
    fieldNotice(fields[field], label || (error instanceof TypeError ? '网络连接失败，请检查网络后重试。' : '账号服务暂不可用，请稍后重试。'));
  }
  function authWork(fn) {
    return run(async () => { clearFieldError(); try { await fn(); } catch (error) { authFailure(error); } });
  }
  for (const provider of ['google','github']) $('auth-' + provider).onclick = () => authWork(async () => {
    if (capabilities?.oauth?.[provider]) location.assign(await client.startOAuth(provider));
  });
  function validEmail() {
    if (fields.email.value.trim() && fields.email.validity.valid) return true;
    fieldNotice(fields.email, accountErrors.INVALID_EMAIL);
    return false;
  }
  fields.identifier.oninput = () => {
    resetRegisterKey();
    clearFieldError();
  };
  fields.password.oninput = () => {
    resetRegisterKey();
    clearFieldError();
  };
  fields.inviteCode.oninput = () => {
    resetRegisterKey();
    clearFieldError();
  };
  fields.email.oninput = () => {
    challengeId = challenges.get(challengeKey()) || '';
    fields.code.value = '';
    clearFieldError();
    renderCooldown();
  };
  fields.code.onpaste = event => {
    const pasted = event?.clipboardData?.getData?.('text') ?? event?.clipboardData?.getData?.('text/plain');
    if (typeof pasted !== 'string') return;
    event.preventDefault?.();
    const current = String(fields.code.value ?? '');
    const start = typeof fields.code.selectionStart === 'number' ? fields.code.selectionStart : 0;
    const end = typeof fields.code.selectionEnd === 'number' ? fields.code.selectionEnd : current.length;
    fields.code.value = normalizeCode(current.slice(0, start) + pasted + current.slice(end));
  };
  fields.code.oninput = () => {
    const cleaned = normalizeCode(fields.code.value);
    if (fields.code.value !== cleaned) fields.code.value = cleaned;
  };
  $('auth-send').onclick = () => authWork(async () => {
    if (!capabilities?.emailCodeEnabled) return accountNotice(disabledMessage);
    if (!isPending() && !validEmail()) return;
    const email = fields.email.value.trim();
    const locale = getLocale();
    const key = challengeKey();
    const cooldown = cooldownKey();
    let result;
    if (mode === 'bind') {
      if (!fields.password.value) return fieldNotice(fields.password, '请输入当前密码。');
      result = await client.sendBindingCode({email, password:fields.password.value, locale});
    } else if (isPending()) result = await client.sendPendingCode({locale});
    else result = await client.sendCode({email, purpose:mode, locale});
    challenges.set(key, result.challengeId);
    if (key === challengeKey()) challengeId = result.challengeId;
    deadlines.set(cooldown, Date.now() + result.retryAfterSeconds * 1000);
    accountNotice('如果此邮箱可用，你将收到验证码。');
    fields.code.focus();
  });
  form.onsubmit = event => {
    event.preventDefault();
    void authWork(async () => {
      const email = fields.email.value.trim(), code = normalizeCode(fields.code.value), password = fields.password.value;
      fields.code.value = code;
      const inviteCode = fields.inviteCode.value.trim();
      const activeChallengeId = challenges.get(challengeKey()) || '';
      if (mode === 'password') {
        const identifier = fields.identifier.value.trim();
        if (!identifier) return fieldNotice(fields.identifier, '请输入邮箱或账号。');
        if (!password) return fieldNotice(fields.password, '请输入密码。');
        return signedIn(await client.login({identifier,password}));
      }
      if (isUsernameRegisterMode()) {
        if (capabilities?.registrationMode === 'closed') return accountNotice(accountErrors.REGISTRATION_CLOSED);
        if (!canUsernameRegister()) return accountNotice(accountErrors.EMAIL_VERIFICATION_REQUIRED);
        const username = fields.identifier.value.trim();
        if (!username) return fieldNotice(fields.identifier, '请输入用户名。');
        if (!isValidUsername(username)) return fieldNotice(fields.identifier, '用户名需为 3–32 位字母、数字或 _.-，且以字母或数字开头。');
        if (!password) return fieldNotice(fields.password, '请输入新密码。');
        if (password.length < 8) return fieldNotice(fields.password, '密码至少 8 位。');
        if (!$('account-invite').hidden && !inviteCode) return fieldNotice(fields.inviteCode, '请输入内测邀请码。');
        if (!registerIdempotencyKey) registerIdempotencyKey = crypto.randomUUID();
        const registered = await client.register({
          username, password, ...(!$('account-invite').hidden && {inviteCode}),
        }, registerIdempotencyKey);
        const session = await client.login({identifier: registered.username ?? username, password});
        resetRegisterKey();
        return signedIn({...session, ...(registered.recoveryCode && {recoveryCode: registered.recoveryCode})});
      }
      if (!isPending() && !validEmail()) return;
      if (mode !== 'invite') {
        if (!/^\d{6}$/.test(code)) return fieldNotice(fields.code, '请输入 6 位数字验证码');
        if (!activeChallengeId) return fieldNotice(fields.code, '请先发送验证码。');
      }
      if ((mode === 'register' || mode === 'reset_password') && !password) return fieldNotice(fields.password, '请输入新密码。');
      if ((mode === 'register' || mode === 'reset_password') && password.length < 8) return fieldNotice(fields.password, '密码至少 8 位。');
      if (!$('account-invite').hidden && !inviteCode) return fieldNotice(fields.inviteCode, '请输入内测邀请码。');
      const proof = {email, challengeId: activeChallengeId, code};
      if (isPending()) {
        const body = mode === 'invite' ? {inviteCode} : {challengeId: activeChallengeId, code};
        const result = await client.completeOAuth(body);
        if (result.flow === 'email_confirmation') return showPending();
        return signedIn(result);
      }
      if (mode === 'bind') {
        const bound = await client.bindEmail(proof);
        challenges.delete(challengeKey());
        accountEmail = bound.email;
        switchMode('password');
        return accountNotice('邮箱已绑定。');
      }
      if (mode === 'register') return signedIn(await client.emailRegister({...proof,password,
        ...(!$('account-invite').hidden && {inviteCode})}));
      if (mode === 'reset_password') return signedIn(await client.resetPassword({...proof,newPassword:password}));
    });
  };
  async function loadCapabilities() {
    try {
      capabilities = await client.capabilities();
      if (!capabilities) throw new Error('Missing capabilities');
      capabilityFailed = false;
    } catch { capabilityFailed = true; }
    renderAccount();
  }
  $('auth-retry').onclick = loadCapabilities;
  if (onlineEnabled && client.apiConfigured && !offline) {
    void loadCapabilities();
    void (async () => {
      try { signedIn(await client.restoreSession()); }
      catch (error) {
        if (authReturn === 'ok') { openAccount({currentTarget:$('welcome-account')}); authFailure(error); }
      }
      if (authReturn === 'pending') {
        try { await showPending(); }
        catch (error) { openAccount({currentTarget:$('welcome-account')}); accountNotice(accountErrors[error.code] || '登录确认已过期，请重新登录。'); }
      } else if (authReturn === 'error') {
        openAccount({currentTarget:$('welcome-account')});
        accountNotice('第三方登录未完成，请重新登录。');
      }
    })();
  }
  function clearSignedInView() {
    sessionGeneration++;
    clearTimeout(syncTimer);
    clearReview();
    disconnect();
    mode = 'password';
    challenges.clear();
    resetRegisterKey();
    accountEmail = challengeId = '';
    clearFieldError();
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
    syncTimer?.unref?.();
  }

  function cityControls() {
    $('online-host').hidden = !selected;
    $('online-confirm').hidden = !selected || connecting || connected;
    $('online-disconnect').hidden = !connecting && !connected;
    $('online-address-label').hidden = choice.value !== 'community';
    $('online-test').hidden = !selected || selected.official;
    $('online-community-help').hidden = choice.value !== 'community';
    $('online-test').disabled = probing || connecting || connected;
    for (const id of ['online-city', 'online-source', 'online-address', 'online-review']) $(id).disabled = connecting || connected;
    for (const id of ['friend-room-code', 'friend-room-create', 'friend-room-join']) $(id).disabled = connecting || connected;
    $('friend-room-leave').hidden = !connecting && !connected;
  }
  function clearCitySelection() { selected = null; cityControls(); }
  function disconnect() {
    cityAttempt++;
    probeController?.abort();
    connecting = connected = false;
    leaveCity();
    clearCitySelection();
    cityNotice('');
    roomNotice('');
    $('friend-room-share').hidden = true;
  }
  for (const city of cities) $('online-city').add(new Option('', city.id));
  function resetProbe() {
    probeController?.abort();
    probeAttempt++;
    probing = false;
    $('online-test-status').textContent = '';
    clearCitySelection();
  }
  cityForm.oninput = resetProbe;
  choice.onchange = resetProbe;
  const cityName = id => t(id === 'changsha' ? '长沙' : id === 'demo' ? '合成演示城' : id);
  $('online-test').onclick = async event => {
    if (!selected || selected.official) return;
    const target = selected;
    const attempt = ++probeAttempt;
    const status = $('online-test-status');
    probing = true;
    cityControls();
    try {
      const {endpoint} = target;
      const confirmation = confirmCommunityEndpoint(endpoint, event);
      probeController = new AbortController();
      status.textContent = t('正在测试连接…');
      const available = await probeCityServer(endpoint, {confirmation, signal: probeController.signal});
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
      const url = official ? new URL(cityServerUrl(raw)) : new URL(parseCommunityEndpoint(raw.trim()).endpoint);
      selected = { endpoint: url.href, host: url.host, official, city: cities.find(item => item.id === $('online-city').value) };
      $('online-host').textContent = t('即将连接到') + ' ' + url.host +
        (official ? '' : '\n' + t('社区服可以看到你的角色和位置。请确认你信任此服务器。'));
      cityNotice('');
      cityControls();
    } catch { cityNotice('请输入有效的 WSS 地址。'); }
  };
  async function connect(target, trigger) {
    if (!target?.city || (!target.official && selected !== target) || connecting || connected || !networkReady()) return;
    const {roomCode} = target;
    const panel = roomCode ? 'lan-panel' : 'online-panel';
    const resume = () => {
      openPanel(panel, trigger);
      void connect(target, trigger);
    };
    const notice = roomCode ? roomNotice : cityNotice;
    if (target.official && requireAccount(trigger, resume)) return;
    if (target.official && !roomCode && !client.signedIn) return notice('请先登录账号。');
    if (!target.city.demo && prepareCharacter?.(resume)) return;
    const attempt = ++cityAttempt;
    connecting = true;
    notice('正在连接城市…');
    cityControls();
    try {
      const usesOfficialAccount = target.official;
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
  $('online-confirm').onclick = event => {
    if (!selected) return;
    if (!selected.official) {
      try { confirmCommunityEndpoint(selected.endpoint, event); }
      catch { return; }
    }
    return connect(selected, event?.currentTarget ?? $('online-confirm'));
  };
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
  function dispose() {
    clearTimeout(cooldownTimer);
    clearTimeout(syncTimer);
    cooldownTimer = undefined;
    syncTimer = undefined;
    document.removeEventListener?.('visibilitychange', renderCooldown);
  }
  locale();
  cityControls();
  return { locale, scheduleSync, disconnect, requireAccount, requestSignIn, dispose };
}
