import * as THREE from 'three';
import {CHARACTER_BODY,makeBlockPerson} from './character.mjs';
import {createPixelPalette} from './pixel-surfaces.mjs';
import {DEFAULT_PLAYER_APPEARANCE} from './player-appearance.mjs';

/**
 * One canvas with its own renderer and textures. Construct when the editor opens
 * and dispose when it closes. Call resize after its visible size changes.
 */
export function createPlayerPreview({
  canvas,
  appearance = DEFAULT_PLAYER_APPEARANCE,
  view = 'face',
  rendererFactory = options => new THREE.WebGLRenderer(options),
} = {}) {
  if (!canvas) throw new TypeError('createPlayerPreview requires a canvas');
  const renderer = rendererFactory({canvas,alpha:true,antialias:true});
  const surfaces = createPixelPalette();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,10);
  const person = makeBlockPerson({surfaces,playerAppearance:appearance});
  const fill = new THREE.HemisphereLight(0xffffff,0xd3bdad,1.65);
  const key = new THREE.DirectionalLight(0xffffff,1.35);
  key.position.set(-2,3,-4);
  scene.add(person.root,fill,key);

  let currentView = view === 'full' ? 'full' : 'face';
  let width = 0, height = 0, pixelRatio = 0;
  let dirty = true, disposed = false;
  const fullBounds=new THREE.Box3(), partBounds=new THREE.Box3();
  function framing() {
    const {crownY,topY}=person.getBodyAnchors();
    if(currentView==='face'){
      const bottom=crownY-CHARACTER_BODY.headHeight-.036, top=topY+.026;
      return {width:.224,height:top-bottom,targetY:(top+bottom)/2,cameraX:0};
    }
    person.root.updateMatrixWorld(true);
    fullBounds.makeEmpty();
    person.root.traverseVisible(part=>{
      if(part.isMesh)fullBounds.union(partBounds.setFromObject(part));
    });
    const halfX=Math.max(Math.abs(fullBounds.min.x),Math.abs(fullBounds.max.x));
    const halfZ=Math.max(Math.abs(fullBounds.min.z),Math.abs(fullBounds.max.z));
    return {width:2*(halfX+.24*halfZ)+.12,height:fullBounds.max.y-fullBounds.min.y+.16,
      targetY:(fullBounds.max.y+fullBounds.min.y)/2,cameraX:.72};
  }
  function resize() {
    if (disposed) return false;
    const nextWidth = canvas.clientWidth, nextHeight = canvas.clientHeight;
    if (!(nextWidth > 0 && nextHeight > 0)) return false;
    const nextRatio = Math.min(2, canvas.ownerDocument?.defaultView?.devicePixelRatio || 1);
    if (width !== nextWidth || height !== nextHeight || pixelRatio !== nextRatio) {
      width=nextWidth;
      height=nextHeight;
      pixelRatio=nextRatio;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width,height,false);
      dirty=true;
    }
    if (!dirty) return false;
    const {width:frameWidth,height:frameHeight,targetY,cameraX}=framing();
    const aspect = width / height;
    const halfHeight = Math.max(frameHeight,frameWidth/aspect) / 2;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.bottom = -halfHeight;
    camera.top = halfHeight;
    camera.position.set(cameraX,targetY,-3);
    camera.lookAt(0,targetY,0);
    camera.updateProjectionMatrix();
    renderer.render(scene,camera);
    dirty=false;
    return true;
  }

  function setAppearance(value) {
    if (disposed) return false;
    if (person.setPlayerAppearance(value)) dirty=true;
    return resize();
  }
  function setView(value) {
    if (disposed || (value !== 'face' && value !== 'full')) return false;
    if (currentView !== value) {
      currentView=value;
      dirty=true;
    }
    return resize();
  }
  function dispose() {
    if (disposed) return;
    disposed=true;
    const materials = new Set();
    person.root.traverse(part => {
      if (!part.isMesh) return;
      part.geometry.dispose();
      materials.add(part.material);
    });
    for (const material of materials) material.dispose();
    surfaces.dispose();
    scene.clear();
    renderer.dispose();
  }
  try {
    resize();
  } catch (error) {
    dispose();
    throw error;
  }
  return {setAppearance,setView,resize,dispose};
}
