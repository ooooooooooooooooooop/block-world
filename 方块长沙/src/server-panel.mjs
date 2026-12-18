import {confirmCommunityEndpoint, createEntryIntent, entryInvitation, isCommunityConfirmation, parseCommunityEndpoint,
  revokeCommunityConfirmation} from './entry-intent.mjs';
import {createRoomClient, isRoomPasscode, roomInvitationLink} from './room-invitation.mjs';

const roomMessages = {
  ROOM_UNAVAILABLE: '本站暂未开放私密房。', ROOM_EXPIRED: '邀请已失效。', ROOM_FULL: '房间已满。',
  ROOM_LIMIT: '当前请求过多，请稍后重试。', PACK_MISMATCH: '房间和本机的城市版本不兼容。',
};
const hostCommands = [
  ['Windows 电脑临时开服', 'node .\\scripts\\host-city-server.mjs --quick'],
  ['macOS / Linux 电脑临时开服', 'node ./scripts/host-city-server.mjs --quick'],
  ['电脑仅局域网开服', 'node ./scripts/host-city-server.mjs --lan'],
  ['VPS 开服（先换成自己的域名）',
    'bash ./deploy/self-host/init-community.sh --domain city.example.net --name "湘江邻里" --cities changsha --max-players 24 --access private'],
];

export function mountServerPanel({container, getCity, getDraft = () => ({}), onSelect, invitationSession,
  initialIntent, roomClient = createRoomClient(), officialAvailable = true,
  clipboard = globalThis.navigator?.clipboard, baseOrigin, origin = baseOrigin} = {}) {
  const document = container.ownerDocument;
  const root = make('div');
  const status = make('p');
  status.setAttribute('role', 'status');
  const targets = make('section'), hosting = make('section');
  let owned, pendingCreate, busy = false, confirmation, reviewed, controller, disposed = false;
  let selection = initialIntent?.target.type, selectionVersion = 0;
  let selectedInvite = initialIntent && entryInvitation(initialIntent)?.inviteId;
  let selectedPasscode = initialIntent && entryInvitation(initialIntent)?.passcode;
  const mutations = [];

  function make(tag, value) {
    const element = document.createElement(tag);
    if (value) element.textContent = value;
    return element;
  }
  function button(label, action, style = 'secondary') {
    const element = make('button', label);
    element.type = 'button';
    element.className = style;
    element.addEventListener('click', action);
    return element;
  }
  function field(label, input) {
    const element = make('label', label + ' ');
    element.append(input);
    return element;
  }
  function copyField(label, value = '') {
    const input = make('input');
    input.readOnly = true;
    input.value = value;
    input.setAttribute('aria-label', label);
    const copy = button(label, async () => {
      try {
        await clipboard.writeText(input.value);
        if (!disposed) status.textContent = '已复制。';
      } catch {
        if (disposed) return;
        input.focus();
        input.select();
        status.textContent = '已选中，可手动复制。';
      }
    });
    const row = make('div');
    row.append(input, copy);
    return {row, input};
  }
  function select(target) {
    if (target.type !== 'invitation' || target.passcode) invitationSession?.clear();
    const intent = createEntryIntent({...getDraft(), cityId: getCity().id, target});
    selection = target.type;
    selectedInvite = target.inviteId;
    selectedPasscode = target.passcode;
    selectionVersion++;
    onSelect(intent);
    return intent;
  }
  async function roomAction(action) {
    if (busy || disposed) return;
    busy = true;
    controller = new AbortController();
    const {signal} = controller;
    for (const element of mutations) element.disabled = true;
    try { await action(signal); }
    catch (error) {
      if (!signal.aborted) status.textContent = roomMessages[error.code] ?? '房间操作失败，请重试。';
    } finally {
      busy = false;
      if (!disposed) for (const element of mutations) element.disabled = false;
    }
  }
  const local = button('本机独享', () => { select({type: 'local'}); status.textContent = '已选择本机独享。'; });
  const official = button('官方大厅', () => { select({type: 'official'}); status.textContent = '已选择官方大厅。'; });
  official.disabled = !officialAvailable;
  const room = make('section');
  const roomStatus = make('p');
  const invite = copyField('复制邀请链接');
  const passcode = copyField('复制 6 位口令');
  function showRoom(next) {
    owned = next;
    room.hidden = !next;
    invite.input.value = next ? roomInvitationLink(next.inviteId, origin ? {origin} : undefined) : '';
    passcode.input.value = next?.passcode ?? '';
    roomStatus.textContent = next ? `${next.count}/${next.capacity} 人${next.full ? ' · 已满' : ''}` : '';
  }
  const create = button('创建私密房', () => roomAction(async signal => {
    if (owned) {
      select({type: 'invitation', inviteId: owned.inviteId});
      return;
    }
    const city = getCity(), {spawnChoice} = getDraft();
    const before = selectionVersion;
    const key = JSON.stringify([city.id, city.packVersion, city.networkHash, spawnChoice]);
    if (pendingCreate?.key !== key) pendingCreate = {key, requestId: crypto.randomUUID()};
    status.textContent = '正在创建私密房…';
    const next = await roomClient.create({city, spawnChoice, requestId: pendingCreate.requestId,
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])});
    if (signal.aborted) return;
    pendingCreate = null;
    showRoom(next);
    create.textContent = '选择我的私密房';
    if (before === selectionVersion) select({type: 'invitation', inviteId: next.inviteId});
    status.textContent = '邀请已就绪。';
  }), 'primary');
  const ownedAction = (label, action, kind) => button(label, () => roomAction(async signal => {
    if (!owned) return;
    const options = {roomId: owned.roomId, ownerToken: owned.ownerToken, kind, signal};
    const previousInvite = owned.inviteId;
    const previousPasscode = owned.passcode;
    try {
      const next = await roomClient[action](options);
      if (signal.aborted) return;
      const updated = action === 'close' ? null : {...owned, ...next};
      showRoom(updated);
      if (action === 'close') {
        create.textContent = '创建私密房';
        if (selection === 'invitation' && (selectedInvite === previousInvite ||
            (previousPasscode && selectedPasscode === previousPasscode))) {
          select({type: 'local'});
        }
      } else if (action === 'rotate' && selection === 'invitation') {
        if (selectedInvite === previousInvite && updated.inviteId && updated.inviteId !== previousInvite) {
          select({type: 'invitation', inviteId: updated.inviteId});
        } else if (previousPasscode && selectedPasscode === previousPasscode &&
            updated.passcode && updated.passcode !== previousPasscode) {
          select({type: 'invitation', passcode: updated.passcode});
        }
      }
      status.textContent = action === 'close' ? '房间已关闭。' : action === 'rotate' ? '邀请已更新。' : '';
    } catch (error) {
      if (!signal.aborted && error.code === 'ROOM_EXPIRED') {
        showRoom(null);
        create.textContent = '创建私密房';
      }
      throw error;
    }
  }));
  const refresh = ownedAction('刷新人数', 'status');
  const rotateInvite = ownedAction('更新邀请链接', 'rotate', 'invite');
  const rotatePasscode = ownedAction('更新口令', 'rotate', 'passcode');
  const closeRoom = ownedAction('关闭房间', 'close');
  mutations.push(create, refresh, rotateInvite, rotatePasscode, closeRoom);
  room.append(roomStatus, invite.row, passcode.row, refresh, rotateInvite, rotatePasscode, closeRoom);
  showRoom(null);

  const codeInput = make('input');
  codeInput.maxLength = 6;
  codeInput.autocapitalize = 'characters';
  codeInput.autocomplete = 'off';
  codeInput.spellcheck = false;
  const codeForm = make('form');
  const codeJoin = make('button', '加入口令房');
  codeJoin.type = 'submit';
  codeJoin.className = 'secondary';
  codeForm.append(field('6 位口令', codeInput), codeJoin);
  codeForm.addEventListener('submit', event => {
    event.preventDefault();
    const value = codeInput.value.trim().toUpperCase();
    if (!isRoomPasscode(value)) {
      status.textContent = '请输入有效的 6 位口令。';
      codeInput.focus();
      return;
    }
    select({type: 'invitation', passcode: value});
    codeInput.value = '';
    status.textContent = '已选择私密房。';
  });

  const address = make('input');
  address.autocomplete = 'off';
  address.spellcheck = false;
  address.placeholder = 'wss://city.example.net/city';
  const hostNotice = make('p');
  const confirm = button('确认域名并选择', event => {
    try {
      if (!reviewed || parseCommunityEndpoint(address.value.trim()).endpoint !== reviewed.endpoint) return;
      revokeCommunityConfirmation(confirmation);
      confirmation = confirmCommunityEndpoint(reviewed.endpoint, event);
      select({type: 'community', endpoint: reviewed.endpoint, confirmation});
      status.textContent = '已选择社区服 ' + reviewed.host + '。';
    } catch {
      status.textContent = '请确认服务器域名后重试。';
    }
  }, 'primary');
  confirm.hidden = true;
  function reviewAddress() {
    try {
      reviewed = parseCommunityEndpoint(address.value.trim());
      hostNotice.textContent = reviewed.host + ' 将收到你的角色外观和联机位置。';
      confirm.hidden = false;
    } catch {
      reviewed = null;
      hostNotice.textContent = '请输入公共 WSS 域名，路径须为 /city。';
      confirm.hidden = true;
    }
  }
  address.addEventListener('input', () => {
    revokeCommunityConfirmation(confirmation);
    if (selection === 'community') select({type: 'local'});
    reviewed = confirmation = null;
    hostNotice.textContent = '';
    confirm.hidden = true;
  });
  const communityForm = make('form');
  const review = make('button', '核对域名');
  review.type = 'submit';
  review.className = 'secondary';
  communityForm.append(field('社区服地址', address), review, hostNotice, confirm);
  communityForm.addEventListener('submit', event => { event.preventDefault(); reviewAddress(); });
  if (initialIntent?.target.type === 'community') {
    address.value = initialIntent.target.endpoint;
    reviewAddress();
  }

  hosting.append(make('p', '下载并解压对应开服包后，在终端运行。临时服运行期间请保持电脑在线。'));
  for (const [label, command] of hostCommands) {
    const entry = copyField('复制' + label + '命令', command);
    hosting.append(make('h3', label), entry.row);
  }
  const playTab = button('服务器', () => showTab(false));
  const hostTab = button('自己开服', () => showTab(true));
  function showTab(selfHost) {
    targets.hidden = selfHost;
    hosting.hidden = !selfHost;
    hostTab.setAttribute('aria-pressed', String(selfHost));
    playTab.setAttribute('aria-pressed', String(!selfHost));
  }
  targets.append(local, official, create, room, codeForm, communityForm);
  root.append(playTab, hostTab, targets, hosting, status);
  showTab(false);
  container.append(root);
  return {
    setStatus(text) { status.textContent = text; },
    hasConfirmedEndpoint(endpoint) { return isCommunityConfirmation(confirmation, endpoint); },
    dispose() {
      disposed = true;
      revokeCommunityConfirmation(confirmation);
      controller?.abort();
      root.remove();
    },
  };
}
