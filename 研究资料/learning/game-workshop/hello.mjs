// U04: a complete small program. The manual explains each numbered line group.
import * as THREE from 'three';
// 1. Renderer draws a scene from a camera into a canvas.
const canvas=document.querySelector('#view');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
const scene=new THREE.Scene();scene.background=new THREE.Color(0xd3e7e6);
const camera=new THREE.PerspectiveCamera(55,1,0.1,100);
camera.position.set(4,3,5);camera.lookAt(0,0.5,0);
// 2. Geometry is shape. Material is surface. Mesh combines them with a transform.
const geometry=new THREE.BoxGeometry(1,1,1);
const material=new THREE.MeshLambertMaterial({color:0xd09959});
const cube=new THREE.Mesh(geometry,material);cube.position.y=0.5;scene.add(cube);
scene.add(new THREE.GridHelper(10,10,0x788f87,0xa9b9ad));
scene.add(new THREE.AxesHelper(2));
scene.add(new THREE.HemisphereLight(0xffffff,0x637958,2));
const sun=new THREE.DirectionalLight(0xffedca,2);sun.position.set(3,5,4);scene.add(sun);
// 3. Animation uses elapsed seconds rather than a fixed amount per rendered frame.
function frame(milliseconds){
 const seconds=milliseconds/1000;
 cube.rotation.y=seconds*0.5;
 const width=canvas.clientWidth,height=canvas.clientHeight;
 renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();
 renderer.render(scene,camera);requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.workshopHello={renderer,scene,camera,cube};
