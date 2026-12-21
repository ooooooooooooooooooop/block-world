import {presetFacadeGlow} from './time-of-day.mjs';

export function createWorldClock({
    realtimeHourFromDate,lighting,cityWater,cityClouds,traffic,archLighting,riverBoats,
    heritageKit,sourceModelKit,nonGeoPropKit,streetscapeKit,wuyiKit,environmentKit,streetLighting,cityBuildingKit,
    entries,setLandmarkTime,syncNpcPoses,prepareFrame,renderer,scene,camera,
    notifyState,wrapHour,isWeatherMode,syncShadowPolicy,readClock,PRESET_HOURS,refreshWeather,
    presetClock,clockState
}){
  function syncRealtimeClock(frame, warm = true) {
    if (clockState.photoMode || clockState.clock.kind !== 'realtime' || (frame !== undefined && frame === clockState.lastRealtimeFrame)) return;
    clockState.lastRealtimeFrame = frame;
    const hour = realtimeHourFromDate();
    if (clockState.clockSample && clockState.clock.hour === hour) return;
    clockState.clock.hour = hour;
    applyClockLighting(warm);
  }

  function resetRealtimeClock() {
    if (clockState.disposed) return;
    restoreClock({kind:'realtime', weather:clockState.weather});
  }

  function getClockState({ roaming = false } = {}) {
    if (roaming && clockState.photoClock) return {...clockState.photoClock.state};
    if (roaming && clockState.clockTransition) return {...clockState.clock,hour:clockState.clockTransition.to,time:clockState.timeMode,weather:clockState.weather,phase:null};
    // Dawn shares the sunset lighting mode. Afternoon stays 下午 until 17:30; only evening dusk becomes 黄昏.
    const phase=clockState.clockSample?.time==='sunset'&&clockState.clock.hour>=17.5?'黄昏':clockState.clockSample?.phase??null;
    return {...clockState.clock,time:clockState.timeMode,weather:clockState.weather,phase};
  }

  function applyClockLighting(warm = true) {
    const activating = !clockState.clockSample;
    const sample = lighting.setTimeOfDay(clockState.clock.hour, clockState.weather);
    clockState.clockSample = sample;
    clockState.timeMode = sample.time;
    syncShadowPolicy();
    for (const kit of [cityWater, cityClouds, traffic, archLighting, riverBoats, heritageKit,
      sourceModelKit, nonGeoPropKit, streetscapeKit, wuyiKit, environmentKit, streetLighting, cityBuildingKit]) {
      kit?.setLightingSample?.(sample);
    }
    for (const entry of entries.values()) for(const landmark of entry.refinedLandmarks)setLandmarkTime(landmark,sample);
    clockState.facadeGlowCurrent = sample.glow.facade;
    clockState.facadeGlowDuration = 0;
    if (activating && warm) {
      clockState.shadowDirty = true;
      syncNpcPoses();
      prepareFrame();
      if (clockState.compileOnActivate) renderer.compile?.(scene,camera);
    }
  }

  function setTimeFlow(playing) {
    if (clockState.disposed || clockState.photoMode) return;
    if (clockState.clock.kind === 'realtime' || playing && clockState.clock.kind === 'preset') clockState.clock.kind = 'clock';
    clockState.clock.playing = playing === true;
    if (clockState.clock.playing && !clockState.clockSample) applyClockLighting();
    notifyState(true);
  }

  function setTimeOfDay(hour) {
    if (clockState.disposed || !Number.isFinite(hour)) return;
    clockState.clockTransition = null;
    clockState.clock = {kind:'clock',hour:wrapHour(hour),playing:!clockState.photoMode && clockState.clock.kind === 'clock' && clockState.clock.playing};
    applyClockLighting();
    clockState.shadowDirty = true;
    syncNpcPoses();notifyState(true);
  }

  function setClockHour(hour, {playing = true, immediate = false} = {}) {
    if (clockState.disposed || clockState.photoMode || !Number.isFinite(hour)) return;
    if (immediate) {
      clockState.clock.playing = playing === true;
      clockState.clock.kind = 'clock';
      setTimeOfDay(hour);
      return;
    }
    const from = clockState.clock.hour, to = wrapHour(hour);
    const delta = wrapHour(to-from+12)-12;
    clockState.clock = {kind:'clock',hour:from,playing:playing===true};
    clockState.clockTransition = {from,to,delta,elapsed:0};
    if (!clockState.clockSample) applyClockLighting();
    notifyState(true);
  }

  function restoreClock(state, {notify = true, facade = null} = {}) {
    if (clockState.disposed || !state) return;
    clockState.clockTransition = null;
    const previousWeather = clockState.weather;
    if (isWeatherMode(state.weather)) clockState.weather = state.weather;
    clockState.clock = readClock({clockV1:state,time:state.time ??
      Object.keys(PRESET_HOURS).find(mode=>PRESET_HOURS[mode]===state.hour)});
    if (clockState.clock.kind !== 'preset') applyClockLighting();
    else {
      const time = Object.keys(PRESET_HOURS).find(mode=>PRESET_HOURS[mode]===clockState.clock.hour);
      setTime(time, false, false);
      if (facade) {
        [clockState.facadeGlowCurrent,clockState.facadeGlowFrom,clockState.facadeGlowTarget,clockState.facadeGlowElapsed,clockState.facadeGlowDuration] = facade;
        cityBuildingKit?.setNightGlow(clockState.facadeGlowCurrent);
      }
    }
    if (previousWeather !== clockState.weather) refreshWeather();
    clockState.shadowDirty = true;
    if (notify) {syncNpcPoses();notifyState(true);}
  }

  function setTime(mode, notify = true, animate = true) {
    if (!Object.hasOwn(PRESET_HOURS, mode)) return;
    clockState.clockTransition = null;
    clockState.clock = presetClock(mode);
    clockState.clockSample = null;
    clockState.timeMode = mode;
    syncShadowPolicy();
    traffic.setTime(mode);
    archLighting?.setTime(mode);
    riverBoats.setTime(mode);
    heritageKit.setTime(mode);
    sourceModelKit.setTime(mode);
    nonGeoPropKit?.setTime?.(mode);
    for (const entry of entries.values()) for(const landmark of entry.refinedLandmarks)setLandmarkTime(landmark,mode);
    lighting.setTime(mode,clockState.weather);cityWater.setTime(mode,clockState.weather);cityClouds.setTime(mode,clockState.weather);streetscapeKit.setTime(mode);wuyiKit.setTime(mode);environmentKit.setTime(mode);streetLighting.setTime(mode);cityBuildingKit?.setTime?.(mode);
    const nextGlow = presetFacadeGlow(mode);
    // Start a lit preset above the visibility threshold for immediate capture.
    if (!animate) clockState.facadeGlowCurrent = nextGlow;
    else if (nextGlow > 0) clockState.facadeGlowCurrent = Math.max(.03,clockState.facadeGlowCurrent);
    clockState.facadeGlowFrom = clockState.facadeGlowCurrent;
    clockState.facadeGlowTarget = nextGlow;
    clockState.facadeGlowElapsed = 0;
    clockState.facadeGlowDuration = clockState.facadeGlowCurrent === nextGlow ? 0 : 1.2;
    cityBuildingKit?.setNightGlow?.(clockState.facadeGlowCurrent);
    clockState.shadowDirty = true;
    if (notify) {syncNpcPoses();notifyState(true);}
  }
  return {syncRealtimeClock,resetRealtimeClock,getClockState,applyClockLighting,setTimeFlow,setTimeOfDay,setClockHour,restoreClock,setTime};
}
