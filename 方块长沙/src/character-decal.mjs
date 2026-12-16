import * as THREE from 'three';
import {DECAL_SIZE, encodeDecalPixels} from './character-freedom.mjs';

export function createCharacterDecal(torso, canvasFactory = () => globalThis.document?.createElement('canvas')) {
  let mesh, context, pixels;
  let placement;
  function dispose() {
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.material.map.dispose();
    mesh.material.dispose();
    mesh.geometry.dispose();
    mesh = context = pixels = undefined;
  }
  function position(next) {
    placement = next;
    if (!mesh || !placement) return;
    const {chestWidth,chestDepth,hemY,collarY,s,frontZ = -chestDepth/2,strapGap = Infinity} = placement;
    const side = Math.min(.54*chestWidth,.52*(collarY-hemY),strapGap-.012*s);
    mesh.scale.set(side,side,1);
    mesh.position.set(0,hemY+(collarY-hemY)*.62,frontZ-.002);
  }
  function update(bytes) {
    const artwork = bytes && encodeDecalPixels(bytes);
    if (!artwork) {
      dispose();
      return;
    }
    if (!mesh) {
      const canvas = canvasFactory();
      if (!canvas) return;
      canvas.width = canvas.height = DECAL_SIZE;
      context = canvas.getContext('2d');
      if (!context) return;
      pixels = context.createImageData(DECAL_SIZE,DECAL_SIZE);
      const map = new THREE.CanvasTexture(canvas);
      map.magFilter = map.minFilter = THREE.NearestFilter;
      map.generateMipmaps = false;
      map.colorSpace = THREE.SRGBColorSpace;
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({map,alphaTest:.5}));
      mesh.name = 'character-chest-decal';
      mesh.rotation.y = Math.PI;
      torso.add(mesh);
      position(placement);
    }
    pixels.data.set(bytes);
    context.putImageData(pixels,0,0);
    mesh.material.map.needsUpdate = true;
  }
  return {position,update,dispose};
}
