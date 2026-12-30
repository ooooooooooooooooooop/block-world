// getRandomValues is also available on plain HTTP LAN origins. Keep local
// identifiers and content verification working without weakening either one.
export function photoId(cryptoApi=globalThis.crypto){
 if(cryptoApi.randomUUID)return cryptoApi.randomUUID();
 const bytes=cryptoApi.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
 return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

const K=new Int32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
const W_SCRATCH=new Int32Array(64);
const STATE_SCRATCH=new Int32Array(8);
const TAIL_BUF=new Uint8Array(128);
const UTF8_SCRATCH=new Uint8Array(65536);
const utf8Encoder=new TextEncoder();
const HEX='0123456789abcdef';
function hex32(n){
 return HEX[(n>>>28)&15]+HEX[(n>>>24)&15]+HEX[(n>>>20)&15]+HEX[(n>>>16)&15]+
  HEX[(n>>>12)&15]+HEX[(n>>>8)&15]+HEX[(n>>>4)&15]+HEX[n&15];
}
function initState(st){
 st[0]=0x6a09e667|0;st[1]=0xbb67ae85|0;st[2]=0x3c6ef372|0;st[3]=0xa54ff53a|0;
 st[4]=0x510e527f|0;st[5]=0x9b05688c|0;st[6]=0x1f83d9ab|0;st[7]=0x5be0cd19|0;
}
function formatState(st){
 return hex32(st[0])+hex32(st[1])+hex32(st[2])+hex32(st[3])+
  hex32(st[4])+hex32(st[5])+hex32(st[6])+hex32(st[7]);
}
function writeBitLength(buf,end,totalBytes){
 const hi=Math.floor(totalBytes/0x20000000),lo=(totalBytes*8)>>>0;
 buf[end-8]=(hi>>>24)&255;buf[end-7]=(hi>>>16)&255;buf[end-6]=(hi>>>8)&255;buf[end-5]=hi&255;
 buf[end-4]=(lo>>>24)&255;buf[end-3]=(lo>>>16)&255;buf[end-2]=(lo>>>8)&255;buf[end-1]=lo&255;
}
function compressRange(st,src,start,end){
 let s0=st[0],s1=st[1],s2=st[2],s3=st[3],s4=st[4],s5=st[5],s6=st[6],s7=st[7];
 const w=W_SCRATCH,k=K;
 for(let offset=start;offset<end;offset+=64){
  for(let i=0;i<16;i++){
   const o=offset+(i<<2);
   w[i]=(src[o]<<24)|(src[o+1]<<16)|(src[o+2]<<8)|src[o+3];
  }
  for(let i=16;i<64;i++){
   const x=w[i-15],y=w[i-2];
   const sig0=((x>>>7)|(x<<25))^((x>>>18)|(x<<14))^(x>>>3);
   const sig1=((y>>>17)|(y<<15))^((y>>>19)|(y<<13))^(y>>>10);
   w[i]=(w[i-16]+sig0+w[i-7]+sig1)|0;
  }
  let a=s0,b=s1,c=s2,d=s3,e=s4,f=s5,g=s6,h=s7,t1,t2;
  for(let i=0;i<64;i+=8){
   t1=(h+(((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7)))+(g^(e&(f^g)))+k[i]+w[i])|0;
   t2=((((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10)))+((a&b)|(c&(a|b))))|0;d=(d+t1)|0;h=(t1+t2)|0;
   t1=(g+(((d>>>6)|(d<<26))^((d>>>11)|(d<<21))^((d>>>25)|(d<<7)))+(f^(d&(e^f)))+k[i+1]+w[i+1])|0;
   t2=((((h>>>2)|(h<<30))^((h>>>13)|(h<<19))^((h>>>22)|(h<<10)))+((h&a)|(b&(h|a))))|0;c=(c+t1)|0;g=(t1+t2)|0;
   t1=(f+(((c>>>6)|(c<<26))^((c>>>11)|(c<<21))^((c>>>25)|(c<<7)))+(e^(c&(d^e)))+k[i+2]+w[i+2])|0;
   t2=((((g>>>2)|(g<<30))^((g>>>13)|(g<<19))^((g>>>22)|(g<<10)))+((g&h)|(a&(g|h))))|0;b=(b+t1)|0;f=(t1+t2)|0;
   t1=(e+(((b>>>6)|(b<<26))^((b>>>11)|(b<<21))^((b>>>25)|(b<<7)))+(d^(b&(c^d)))+k[i+3]+w[i+3])|0;
   t2=((((f>>>2)|(f<<30))^((f>>>13)|(f<<19))^((f>>>22)|(f<<10)))+((f&g)|(h&(f|g))))|0;a=(a+t1)|0;e=(t1+t2)|0;
   t1=(d+(((a>>>6)|(a<<26))^((a>>>11)|(a<<21))^((a>>>25)|(a<<7)))+(c^(a&(b^c)))+k[i+4]+w[i+4])|0;
   t2=((((e>>>2)|(e<<30))^((e>>>13)|(e<<19))^((e>>>22)|(e<<10)))+((e&f)|(g&(e|f))))|0;h=(h+t1)|0;d=(t1+t2)|0;
   t1=(c+(((h>>>6)|(h<<26))^((h>>>11)|(h<<21))^((h>>>25)|(h<<7)))+(b^(h&(a^b)))+k[i+5]+w[i+5])|0;
   t2=((((d>>>2)|(d<<30))^((d>>>13)|(d<<19))^((d>>>22)|(d<<10)))+((d&e)|(f&(d|e))))|0;g=(g+t1)|0;c=(t1+t2)|0;
   t1=(b+(((g>>>6)|(g<<26))^((g>>>11)|(g<<21))^((g>>>25)|(g<<7)))+(a^(g&(h^a)))+k[i+6]+w[i+6])|0;
   t2=((((c>>>2)|(c<<30))^((c>>>13)|(c<<19))^((c>>>22)|(c<<10)))+((c&d)|(e&(c|d))))|0;f=(f+t1)|0;b=(t1+t2)|0;
   t1=(a+(((f>>>6)|(f<<26))^((f>>>11)|(f<<21))^((f>>>25)|(f<<7)))+(h^(f&(g^h)))+k[i+7]+w[i+7])|0;
   t2=((((b>>>2)|(b<<30))^((b>>>13)|(b<<19))^((b>>>22)|(b<<10)))+((b&c)|(d&(b|c))))|0;e=(e+t1)|0;a=(t1+t2)|0;
  }
  s0=(s0+a)|0;s1=(s1+b)|0;s2=(s2+c)|0;s3=(s3+d)|0;
  s4=(s4+e)|0;s5=(s5+f)|0;s6=(s6+g)|0;s7=(s7+h)|0;
 }
 st[0]=s0;st[1]=s1;st[2]=s2;st[3]=s3;st[4]=s4;st[5]=s5;st[6]=s6;st[7]=s7;
}
export function feedUtf8Chunks(str,onChunk){
 if(str.length===0)return;
 let offset=0;
 while(offset<str.length){
  const slice=offset===0?str:str.slice(offset);
  const {read,written}=utf8Encoder.encodeInto(slice,UTF8_SCRATCH);
  if(written>0)onChunk(UTF8_SCRATCH,0,written);
  offset+=read;
 }
}
export function createSha256(){
 const st=new Int32Array(8);
 initState(st);
 const block=new Uint8Array(64);
 let blockLen=0,totalBytes=0;
 function updateBytes(bytes,start=0,end=bytes.length){
  let pos=start;
  totalBytes+=end-start;
  if(blockLen>0){
   const need=64-blockLen,avail=end-pos;
   if(avail<need){
    block.set(bytes.subarray(pos,end),blockLen);
    blockLen+=avail;
    return;
   }
   block.set(bytes.subarray(pos,pos+need),blockLen);
   compressRange(st,block,0,64);
   pos+=need;
   blockLen=0;
  }
  const fullLen=(end-pos)&~63;
  if(fullLen>0){
   compressRange(st,bytes,pos,pos+fullLen);
   pos+=fullLen;
  }
  if(pos<end){
   block.set(bytes.subarray(pos,end),0);
   blockLen=end-pos;
  }
 }
 function updateString(str){
  feedUtf8Chunks(str,updateBytes);
 }
 function digest(){
  const rem=blockLen;
  const tailLen=rem<56?64:128;
  for(let i=0;i<rem;i++)TAIL_BUF[i]=block[i];
  TAIL_BUF[rem]=128;
  TAIL_BUF.fill(0,rem+1,tailLen-8);
  writeBitLength(TAIL_BUF,tailLen,totalBytes);
  compressRange(st,TAIL_BUF,0,tailLen);
  return formatState(st);
 }
 return {updateBytes,updateString,digest};
}
export function sha256Bytes(input){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
 const len=bytes.length;
 const fullEnd=len&~63;
 initState(STATE_SCRATCH);
 if(fullEnd>0)compressRange(STATE_SCRATCH,bytes,0,fullEnd);
 const rem=len-fullEnd;
 const tailLen=rem<56?64:128;
 for(let i=0;i<rem;i++)TAIL_BUF[i]=bytes[fullEnd+i];
 TAIL_BUF[rem]=128;
 TAIL_BUF.fill(0,rem+1,tailLen-8);
 writeBitLength(TAIL_BUF,tailLen,len);
 compressRange(STATE_SCRATCH,TAIL_BUF,0,tailLen);
 return formatState(STATE_SCRATCH);
}
export async function sha256(input,cryptoApi=globalThis.crypto){
 if(!cryptoApi?.subtle)return sha256Bytes(input);
 return Array.from(new Uint8Array(await cryptoApi.subtle.digest('SHA-256',input)),n=>n.toString(16).padStart(2,'0')).join('');
}
