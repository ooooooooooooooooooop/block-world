import * as THREE from 'three';
import {createLightPoolDecals} from './light-pool-decals.mjs';

function modulateLampGlow(rawGlow, isNight) {
  const clamped = THREE.MathUtils.clamp(Number(rawGlow) || 0, 0, 1);
  if (!isNight || clamped <= 0.85) return clamped;
  // Soft highlight shoulder at full night prevents additive street light pools from blowing out to flat white.
  return 0.85 + (clamped - 0.85) * 0.35;
}

export function createEnvironmentLighting(parent, {setFacadeGlow, ...decalOptions} = {}) {
  const root = new THREE.Group();
  root.name = 'shared-street-light-pool';
  root.userData = {decorative:true, estimated:true};
  const decals = createLightPoolDecals(root,decalOptions);
  parent.add(root);
  let mode = 'day', disposed = false, lampGlow = 0, facadeGlow = 0;
  return {
    root,
    update(player,emitters) {
      if (!disposed) decals.update(player,emitters);
    },
    setLightingSample(sample) {
      mode = sample.time;
      lampGlow = modulateLampGlow(sample.glow.lamp, mode === 'night');
      facadeGlow = THREE.MathUtils.clamp(Number(sample.glow.facade) || 0, 0, 1);
      decals.setGlow(lampGlow);
      setFacadeGlow?.(sample.glow.facade);
    },
    setTime(value) {
      mode = value;
      lampGlow = modulateLampGlow(value === 'night' ? 1 : 0, value === 'night');
      facadeGlow = value === 'night' ? 1 : 0;
      decals.setGlow(lampGlow);
      setFacadeGlow?.(facadeGlow);
    },
    evidence() {
      const {mesh,selected} = decals;
      const visible = mesh.visible ? mesh.count : 0;
      return {
        capacity:mesh.instanceMatrix.count, mode, disposed, visible,
        lampGlow, facadeGlow,
        drawCalls:Number(visible > 0), selected:visible ? selected.map(e => ({...e})) : [],
        positions:visible ? selected.map(({id,x,y,z}) => ({id,x,y,z})) : [],
      };
    },
    dispose() {
      if (disposed) return;
      decals.dispose();
      root.removeFromParent();
      disposed = true;
    },
  };
}
