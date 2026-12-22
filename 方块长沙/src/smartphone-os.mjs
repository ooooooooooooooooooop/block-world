import { getPhoneModel, STARTER_PHONE_ID } from './phone-catalog.mjs';

const APPS = [
  ['shared-ride', '扫车出行'],
  ['taxi', '星城打车'],
  ['car-dealer', '长沙车行'],
  ['delivery', '顺路跑腿'],
  ['wallet', '零钱账本'],
  ['garage', '我的车库'],
  ['map', '地图'],
  ['friends', '好友'],
  ['bag', '背包'],
  ['album', '相册'],
  ['settings', '设置'],
];

export const PHONE_APPS = Object.freeze(Object.fromEntries(
  APPS.map(([id, name]) => [id, Object.freeze({ id, name })]),
));

const dock = Object.freeze(['shared-ride', 'taxi', 'map', 'wallet']);
const PHONE_LAYOUT = Object.freeze({
  dock,
  home: Object.freeze(Object.keys(PHONE_APPS).filter(id => !dock.includes(id))),
});

const changshaTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatGameMinute(gameMinute) {
  if (!Number.isFinite(gameMinute)) {
    throw new RangeError('Expected a finite game minute');
  }
  const normalized = ((Math.floor(gameMinute) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function resolveHourToMinute(gameHour) {
  if (!Number.isFinite(gameHour)) {
    throw new RangeError('Expected a finite game hour');
  }
  return Math.floor((((gameHour % 24) + 24) % 24) * 60 + 1e-9);
}

function requirePhone(id) {
  const model = getPhoneModel(id);
  if (!model) throw new RangeError(`Unknown phone: ${id}`);
  return model;
}

function requireApp(id) {
  if (!Object.hasOwn(PHONE_APPS, id)) throw new RangeError(`Unknown app: ${id}`);
}

function validateTime(nowMs) {
  if (!Number.isFinite(nowMs) || Math.abs(nowMs) > 8.64e15) {
    throw new RangeError('Expected a valid epoch timestamp in milliseconds');
  }
}

// Expanded describes whether the phone is visible. Unfolded describes the hinge.
export function createSmartphoneOS({ phoneId = STARTER_PHONE_ID, nowMs = Date.now(), clock = null } = {}) {
  let phone = requirePhone(phoneId);
  validateTime(nowMs);
  let expanded = false;
  let unfolded = false;
  let status = {
    nowMs,
    weather: 'clear',
    location: 'city',
    battery: 100,
    signalBars: null,
    gameMinute: null,
    timeText: null,
  };
  const stack = [];
  const appStates = new Map();
  let notificationCenterOpen = false;
  let nextNotificationId = 1;
  const notifications = [];
  const statusListeners = new Set();
  let detachClock = null;

  function computeStatusBar() {
    const exposed = status.weather === 'rain' || status.location === 'waterfront';
    const baseBars = status.signalBars ?? (exposed ? 2 : 4);
    const signalBoost = exposed && baseBars > 0 ? (phone.weakSignalBoost ?? 0) : 0;
    const formattedTime = status.gameMinute !== null
      ? formatGameMinute(status.gameMinute)
      : (typeof status.timeText === 'string' && status.timeText.trim()
        ? status.timeText.trim()
        : changshaTime.format(status.nowMs));
    return {
      time: formattedTime,
      weather: status.weather,
      signalBars: Math.min(4, baseBars + signalBoost),
      battery: status.battery,
      style: phone.statusBarStyle ?? 'standard',
    };
  }

  function emitStatusChange() {
    if (!statusListeners.size) return;
    const bar = computeStatusBar();
    for (const listener of [...statusListeners]) {
      try {
        listener(bar);
      } catch {
        // Isolate subscriber errors so clock updates never break phone state.
      }
    }
  }

  function getState() {
    const route = stack.at(-1);
    return {
      expanded,
      unfolded,
      phoneId: phone.id,
      phone,
      statusBar: computeStatusBar(),
      layout: PHONE_LAYOUT,
      navigationStack: stack.map(entry => ({ ...entry })),
      activeAppId: route?.appId ?? null,
      splitView: route?.secondaryAppId
        ? { primaryAppId: route.appId, secondaryAppId: route.secondaryAppId }
        : null,
      notificationCenterOpen,
      unreadCount: notifications.filter(item => !item.read).length,
      notifications: notifications.map(item => ({ ...item })).reverse(),
    };
  }

  function expand() {
    expanded = true;
  }

  function collapse() {
    expanded = false;
    notificationCenterOpen = false;
  }

  function openApp(appId) {
    requireApp(appId);
    expand();
    notificationCenterOpen = false;
    const current = stack.at(-1);
    if (current?.appId !== appId || current.secondaryAppId) stack.push({ appId });
  }

  function goBack() {
    if (notificationCenterOpen) {
      notificationCenterOpen = false;
      return;
    }
    stack.pop();
  }

  function goHome() {
    notificationCenterOpen = false;
    stack.length = 0;
  }

  function getAppState(appId) {
    requireApp(appId);
    return structuredClone(appStates.get(appId) ?? { scrollTop: 0, filters: {} });
  }

  function setAppState(appId, { scrollTop, filters } = {}) {
    const current = getAppState(appId);
    if (scrollTop !== undefined) {
      if (!Number.isFinite(scrollTop) || scrollTop < 0) throw new RangeError('Invalid app scrollTop');
      current.scrollTop = scrollTop;
    }
    if (filters !== undefined) {
      if (filters === null || typeof filters !== 'object' || Array.isArray(filters)) {
        throw new TypeError('Expected an app filter object');
      }
      current.filters = structuredClone(filters);
    }
    appStates.set(appId, current);
  }

  function setUnfolded(value) {
    if (value && !phone.supportsSplitView) return false;
    unfolded = Boolean(value);
    // Preserve the primary app and prevent Back from reviving a closed split.
    if (!unfolded) {
      for (const route of stack) delete route.secondaryAppId;
      for (let index = stack.length - 1; index > 0; index--) {
        if (stack[index].appId === stack[index - 1].appId) stack.splice(index, 1);
      }
    }
    return true;
  }

  function openSplitView(primaryAppId, secondaryAppId) {
    requireApp(primaryAppId);
    requireApp(secondaryAppId);
    if (!unfolded || primaryAppId === secondaryAppId) return false;
    const current = stack.at(-1);
    if (current?.appId === primaryAppId && current.secondaryAppId === secondaryAppId) return true;
    openApp(primaryAppId);
    stack.push({ appId: primaryAppId, secondaryAppId });
    return true;
  }

  function switchPhone(id) {
    const nextPhone = requirePhone(id);
    if (nextPhone === phone) return phone;
    setUnfolded(false);
    phone = nextPhone;
    return phone;
  }

  // The host supplies world weather, optional reception/battery readings,
  // and optional shared game-minute time (WP2 clock) so HUD and phone stay in lockstep.
  // A null signalBars value restores reception derived from the game context.
  function updateStatus({
    nowMs = status.nowMs,
    weather = status.weather,
    location = status.location,
    battery = status.battery,
    signalBars = status.signalBars,
    gameMinute = undefined,
    gameHour = undefined,
    timeText = undefined,
  } = {}) {
    validateTime(nowMs);
    if (!['clear', 'mist', 'rain'].includes(weather)) throw new RangeError('Unknown phone weather');
    if (!Number.isFinite(battery) || battery < 0 || battery > 100) throw new RangeError('Invalid battery level');
    if (signalBars !== null && (!Number.isInteger(signalBars) || signalBars < 0 || signalBars > 4)) {
      throw new RangeError('Invalid signal bars');
    }
    let nextGameMinute = status.gameMinute;
    if (gameMinute !== undefined) {
      if (gameMinute === null) {
        nextGameMinute = null;
      } else {
        if (!Number.isFinite(gameMinute)) throw new RangeError('Invalid game minute');
        nextGameMinute = ((Math.floor(gameMinute) % 1440) + 1440) % 1440;
      }
    } else if (gameHour !== undefined) {
      nextGameMinute = gameHour === null ? null : resolveHourToMinute(gameHour);
    }
    let nextTimeText = status.timeText;
    if (timeText !== undefined) {
      if (timeText === null) {
        nextTimeText = null;
      } else if (typeof timeText === 'string' && timeText.trim()) {
        nextTimeText = timeText.trim();
      } else {
        throw new RangeError('Invalid status bar timeText');
      }
    }
    status = {
      nowMs,
      weather,
      location,
      battery,
      signalBars,
      gameMinute: nextGameMinute,
      timeText: nextTimeText,
    };
    emitStatusChange();
  }

  function applyClockPayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    const patch = {};
    if (Number.isFinite(payload.gameMinute)) {
      patch.gameMinute = payload.gameMinute;
    } else if (Number.isFinite(payload.minute)) {
      patch.gameMinute = payload.minute;
    } else if (Number.isFinite(payload.hour)) {
      patch.gameHour = payload.hour;
    } else if (typeof payload.timeText === 'string' && payload.timeText.trim()) {
      patch.timeText = payload.timeText;
    } else if (typeof payload.time === 'string' && payload.time.trim()) {
      patch.timeText = payload.time;
    }
    if (['clear', 'mist', 'rain'].includes(payload.weather)) {
      patch.weather = payload.weather;
    }
    if (Object.keys(patch).length > 0) {
      updateStatus(patch);
    }
  }

  function bindClock(clockSource) {
    if (detachClock) {
      detachClock();
      detachClock = null;
    }
    if (!clockSource || typeof clockSource !== 'object') return () => {};
    if (typeof clockSource.getClockState === 'function') {
      applyClockPayload(clockSource.getClockState());
    } else if (typeof clockSource.getMinute === 'function') {
      const m = clockSource.getMinute();
      if (Number.isFinite(m)) updateStatus({ gameMinute: m });
    }
    if (typeof clockSource.subscribe === 'function') {
      const unsub = clockSource.subscribe(payload => applyClockPayload(payload));
      detachClock = typeof unsub === 'function' ? unsub : null;
      return () => {
        if (detachClock) {
          detachClock();
          detachClock = null;
        }
      };
    }
    return () => {};
  }

  function subscribeStatus(listener) {
    if (typeof listener !== 'function') throw new TypeError('Expected a status listener function');
    statusListeners.add(listener);
    return () => {
      statusListeners.delete(listener);
    };
  }

  if (clock) bindClock(clock);

  function openNotificationCenter() {
    expand();
    notificationCenterOpen = true;
  }

  function closeNotificationCenter() {
    notificationCenterOpen = false;
  }

  function postNotification({ appId, title, body = '' }) {
    requireApp(appId);
    if (typeof title !== 'string' || !title.trim() || typeof body !== 'string') {
      throw new TypeError('Expected a notification title and text body');
    }
    const id = nextNotificationId++;
    notifications.push({ id, appId, title, body, createdAtMs: status.nowMs, read: false });
    return id;
  }

  function markNotificationRead(id) {
    const item = notifications.find(entry => entry.id === id);
    if (item) item.read = true;
    return Boolean(item);
  }

  function openNotification(id) {
    const item = notifications.find(entry => entry.id === id);
    if (!item) return false;
    item.read = true;
    openApp(item.appId);
    return true;
  }

  function dismissNotification(id) {
    const index = notifications.findIndex(entry => entry.id === id);
    if (index < 0) return false;
    notifications.splice(index, 1);
    return true;
  }

  return {
    getState, expand, collapse, openApp, goBack, goHome, getAppState, setAppState,
    switchPhone, setUnfolded, openSplitView, updateStatus, bindClock, subscribeStatus,
    openNotificationCenter, closeNotificationCenter, postNotification, markNotificationRead,
    openNotification, dismissNotification,
  };
}
