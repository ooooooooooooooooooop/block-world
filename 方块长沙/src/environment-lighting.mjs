import * as THREE from 'three';
import {createLightPoolDecals} from './light-pool-decals.mjs';

export function createEnvironmentLighting(parent, {setFacadeGlow, ...decalOptions} = {}) {
  const root = new THREE.Group();
  root.name = 'shared-street-light-pool';
  root.userData = {decorative:true, estimated:true};
  const decals = createLightPoolDecals(root,decalOptions);
  parent.add(root);
  let mode = 'day', disposed = false;
  return {
    root,
    update(player,emitters) {
      if (!disposed) decals.update(player,emitters);
    },
    setLightingSample(sample) {
      mode = sample.time;
      decals.setGlow(sample.glow.lamp);
      setFacadeGlow?.(sample.glow.facade);
    },
    setTime(value) {
      mode = value;
      decals.setGlow(value === 'night' ? 1 : 0);
      setFacadeGlow?.(value === 'night' ? 1 : 0);
    },
    evidence() {
      const {mesh,selected} = decals;
      const visible = mesh.visible ? mesh.count : 0;
      return {
        capacity:mesh.instanceMatrix.count, mode, disposed, visible,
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
