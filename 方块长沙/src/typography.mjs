// CSS owns the font stack; DOM, maps and rasterized signs read the same definition.
export function fontStack(doc=globalThis.document) {
  if (!doc?.documentElement) return 'sans-serif';
  const stack=doc.defaultView.getComputedStyle(doc.documentElement).getPropertyValue('--ui-font').trim();
  if (!stack) throw new Error('Missing shared --ui-font definition');
  return stack;
}
export function canvasFont(size,weight=400,doc=globalThis.document,family) {
  if (!Number.isFinite(size)||size<=0) throw new RangeError('Text size must be positive');
  return `${weight} ${size}px ${family ?? fontStack(doc)}`;
}
export async function loadCityFonts(doc=globalThis.document,sampleText) {
  const sample=sampleText??doc?.querySelector?.('#welcome-actions h1')?.textContent??'方块长沙';
  if(doc?.fonts?.load && sample)await doc.fonts.load('600 16px '+fontStack(doc).split(',')[0],sample);
}

// Keep only the pixels underneath pending labels, including their atlas coordinates.
// Repaint each font batch together and upload changed textures on the normal render loop.
const canvasVersions=new WeakMap(),textureVersions=new WeakMap(),sceneVersions=new WeakMap();
let revision=0,refreshTimer,signFontsActive=false;
const glyphRequests=new Map();
export function allowSignFonts(){
  signFontsActive=true;
  if(refreshTimer || !glyphRequests.size)return;
  refreshTimer=setTimeout(()=>{
    refreshTimer=undefined;
    for(const [face,{doc,glyphs,labels}] of glyphRequests){
      doc.fonts.load(face,[...glyphs].join('')).then(()=>{
        revision++;
        for(const label of labels){
          label.paint();
          canvasVersions.set(label.canvas,revision);
        }
      },()=>{});
    }
    glyphRequests.clear();
  },0);
}
export function refreshSignTextures(scene){
  if(!revision || sceneVersions.get(scene)===revision)return;
  sceneVersions.set(scene,revision);
  scene.traverse(node=>{
    const materials=Array.isArray(node.material)?node.material:[node.material];
    for(const material of materials){
      const texture=material?.map,canvas=texture?.image;
      const version=canvasVersions.get(canvas);
      if(version && textureVersions.get(texture)!==version){
        texture.needsUpdate=true;textureVersions.set(texture,version);
      }
    }
  });
}
function deferLabel(context,text,options){
  const {canvas}=context,doc=canvas.ownerDocument;
  if(!doc?.fonts?.check || !context.getTransform)return false;
  const {family,weight,x,y,width,height}=options;
  const face=weight+' 16px '+family.split(',')[0];
  if(doc.fonts.check(face,text))return false;
  const matrix=context.getTransform();
  if(matrix.b || matrix.c || matrix.a<=0 || matrix.d<=0)return false;
  const left=Math.floor(matrix.e+x*matrix.a),top=Math.floor(matrix.f+y*matrix.d);
  const copy=doc.createElement('canvas');
  copy.width=Math.ceil(matrix.e+(x+width)*matrix.a)-left;
  copy.height=Math.ceil(matrix.f+(y+height)*matrix.d)-top;
  if(!copy.width || !copy.height)return false;
  copy.getContext('2d').drawImage(canvas,left,top,copy.width,copy.height,0,0,copy.width,copy.height);
  const label={canvas,paint(){
    context.save();context.resetTransform();context.clearRect(left,top,copy.width,copy.height);
    context.drawImage(copy,left,top);context.setTransform(matrix);
    paintFittedText(context,text,options);context.restore();
  }};
  const request=glyphRequests.get(face)??{doc,glyphs:new Set(),labels:[]};
  for(const glyph of text)request.glyphs.add(glyph);
  request.labels.push(label);glyphRequests.set(face,request);
  if(signFontsActive)allowSignFonts();
  return true;
}
export function drawFittedText(context,text,{width,height,x=0,y=0,padding=.12,weight=600,color='#fff1cb',maxHeight=.62,family=fontStack(context.canvas.ownerDocument)}={}) {
  const options={width,height,x,y,padding,weight,color,maxHeight,family};
  if(deferLabel(context,String(text),options)){
    return paintFittedText(context,text,{...options,family:family.split(',').slice(1).join(',')||'sans-serif'});
  }
  return paintFittedText(context,text,options);
}
function paintFittedText(context,text,{width,height,x,y,padding,weight,color,maxHeight,family}){
  let size=height*maxHeight;
  context.font=canvasFont(size,weight,context.canvas.ownerDocument,family);
  const available=Math.max(0,width-2*height*padding);
  const fit=Math.min(1,available/Math.max(1,context.measureText(String(text)).width));
  if(fit<1){size*=fit;context.font=canvasFont(size,weight,context.canvas.ownerDocument,family);}
  context.fillStyle=color;context.textAlign='center';context.textBaseline='middle';
  context.fillText(String(text),x+width/2,y+height*.52);
  return {font:context.font,size};
}
