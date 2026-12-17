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
export function createSmartphoneOS({ phoneId = STARTER_PHONE_ID, nowMs = Date.now() } = {}) {
  let phone = requirePhone(phoneId);
  validateTime(nowMs);
  let expanded = false;
  let unfolded = false;
  let status = { nowMs, weather: 'clear', location: 'city', battery: 100, signalBars: null };
  const stack = [];
  const appStates = new Map();
  let notificationCenterOpen = false;
  let nextNotificationId = 1;
  const notifications = [];

  function getState() {
    const route = stack.at(-1);
    const exposed = status.weather === 'rain' || status.location === 'waterfront';
    const baseBars = status.signalBars ?? (exposed ? 2 : 4);
    const signalBoost = exposed && baseBars > 0 ? (phone.weakSignalBoost ?? 0) : 0;
    return {
      expanded,
      unfolded,
      phoneId: phone.id,
      phone,
      statusBar: {
        time: changshaTime.format(status.nowMs),
        weather: status.weather,
        signalBars: Math.min(4, baseBars + signalBoost),
        battery: status.battery,
        style: phone.statusBarStyle ?? 'standard',
      },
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

  // The host supplies world weather and optional reception and battery readings.
  // A null signalBars value restores reception derived from the game context.
  function updateStatus({ nowMs = status.nowMs, weather = status.weather,
    location = status.location, battery = status.battery, signalBars = status.signalBars } = {}) {
    validateTime(nowMs);
    if (!['clear', 'mist', 'rain'].includes(weather)) throw new RangeError('Unknown phone weather');
    if (!Number.isFinite(battery) || battery < 0 || battery > 100) throw new RangeError('Invalid battery level');
    if (signalBars !== null && (!Number.isInteger(signalBars) || signalBars < 0 || signalBars > 4)) {
      throw new RangeError('Invalid signal bars');
    }
    status = { nowMs, weather, location, battery, signalBars };
  }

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
    switchPhone, setUnfolded, openSplitView, updateStatus, openNotificationCenter,
    closeNotificationCenter, postNotification, markNotificationRead, openNotification,
    dismissNotification,
  };
}
