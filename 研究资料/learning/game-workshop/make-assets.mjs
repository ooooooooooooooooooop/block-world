// U07: editable source for three original teaching assets. No downloaded artwork.
import * as THREE from 'three';
import {mkdir,writeFile} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=resolve(dirname(fileURLToPath(import.meta.url)),'assets');
await mkdir(dir,{recursive:true});
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;}return(c^0xffffffff)>>>0;}
function chunk(type,body){const name=Buffer.from(type);const size=Buffer.alloc(4);size.writeUInt32BE(body.length);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([name,body])));return Buffer.concat([size,name,body,crc]);}
async function png(name,size,pixel){const rows=Buffer.alloc(size*(size*4+1));for(let y=0;y<size;y++){const offset=y*(size*4+1);for(let x=0;x<size;x++)pixel(x,y).forEach((v,i)=>rows[offset+1+x*4+i]=v);}
 const header=Buffer.alloc(13);header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
 await writeFile(resolve(dir,name),Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));}
await png('checker.png',64,(x,y)=>((Math.floor(x/8)+Math.floor(y/8))%2?[230,196,119,255]:[67,100,113,255]));
await png('window.png',32,(x,y)=>{
 if(x<3||x>28||y<3||y>28||x===15||x===16||y===15||y===16)return[232,218,181,255];
 if(y<7||x<6)return[167,211,218,255];
 return[51+Math.floor(y/5),106+Math.floor(y/3),128+Math.floor(y/3),255];
});
// A one metre wide, two metre high column, pivot at the bottom. Native glTF 2.
const geometry=new THREE.BoxGeometry(1,2,1);geometry.translate(0,1,0);
const blocks=[],views=[],accessors=[];let length=0;
function add(array,type,components,min,max){const padding=(4-length%4)%4;if(padding){blocks.push(Buffer.alloc(padding));length+=padding;}
 const bytes=Buffer.from(array.buffer,array.byteOffset,array.byteLength);const view=views.length;
 views.push({buffer:0,byteOffset:length,byteLength:bytes.length});blocks.push(bytes);length+=bytes.length;
 const accessor={bufferView:view,componentType:array instanceof Float32Array?5126:5123,count:array.length/components,type};
 if(min)accessor.min=min;if(max)accessor.max=max;accessors.push(accessor);return accessors.length-1;}
const position=add(geometry.attributes.position.array,'VEC3',3,[-0.5,0,-0.5],[0.5,2,0.5]);
const normal=add(geometry.attributes.normal.array,'VEC3',3);
const uv=add(geometry.attributes.uv.array,'VEC2',2);
const indices=add(geometry.index.array,'SCALAR',1);
const model={asset:{version:'2.0',generator:'Island Workshop original procedural asset'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:'Column_1x2x1_m'}],meshes:[{primitives:[{attributes:{POSITION:position,NORMAL:normal,TEXCOORD_0:uv},indices,material:0}]}],materials:[{name:'Stone',pbrMetallicRoughness:{baseColorFactor:[0.82,0.79,0.67,1],roughnessFactor:0.85,metallicFactor:0}}],buffers:[{uri:'data:application/octet-stream;base64,'+Buffer.concat(blocks).toString('base64'),byteLength:length}],bufferViews:views,accessors};
await writeFile(resolve(dir,'column.gltf'),JSON.stringify(model,null,2));geometry.dispose();
console.log('Generated checker.png, window.png and column.gltf (1 x 2 x 1 metres).');
