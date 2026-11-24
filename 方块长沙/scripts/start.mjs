import {spawn} from 'node:child_process';
import {mkdirSync,openSync,closeSync} from 'node:fs';
import {resolve,normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
const args=process.argv.slice(2),option=(key,fallback)=>args.includes(key)?args[args.indexOf(key)+1]:fallback;
const lan=args.includes('--lan'),gameRoot=fileURLToPath(new URL('../',import.meta.url)),root=resolve(option('--directory',lan?resolve(gameRoot,'dist'):gameRoot)),port=Number(option('--port',process.env.PORT??(lan?4175:4173)));
if(lan&&root!==resolve(gameRoot,'dist'))throw Error('局域网启动目录必须是本游戏的 dist。');
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid local port');
const url=`http://127.0.0.1:${port}`,same=(a,b)=>normalize(a).toLowerCase()===normalize(b).toLowerCase();
async function health(){try{const r=await fetch(url+'/__game_health',{signal:AbortSignal.timeout(800)});return r.ok?await r.json():null;}catch{return null;}}
try{
 let status=await health(),reused=Boolean(status&&status.application==='block-changsha-server'&&same(status.root,root));
 if(reused&&((status.mode??'local')!==(lan?'lan':'local')))throw Error(`端口 ${port} 的服务模式不同，请使用其他端口。`);
 if(status&&!reused)throw Error(`端口 ${port} 正由另一个目录提供服务：${status.root}`);
 if(args.includes('--stop')){
  if(!lan)throw Error('停止命令仅用于局域网服务。');
  if(reused){const response=await fetch(url+'/__game_shutdown',{method:'POST',headers:{'X-Block-Changsha':'launcher'},signal:AbortSignal.timeout(3000)});if(!response.ok)throw Error('局域网服务拒绝停止请求。');}
  console.log(JSON.stringify({stopped:true,url,alreadyStopped:!reused}));process.exit(0);
 }
 if(!reused){
  const logDirectory=resolve(lan?gameRoot:root,'build');mkdirSync(logDirectory,{recursive:true});const log=openSync(resolve(logDirectory,lan?'lan-server.log':'server.log'),'a');
  const child=spawn(process.execPath,[fileURLToPath(new URL('./serve.mjs',import.meta.url)),root,...(lan?['--lan']:[])],{cwd:root,env:{...process.env,PORT:String(port)},detached:true,stdio:['ignore',log,log],windowsHide:true});closeSync(log);child.unref();
  for(let i=0;i<50;i++){await new Promise(r=>setTimeout(r,150));status=await health();if(status&&status.application==='block-changsha-server'&&same(status.root,root))break;}
  if(!status||!same(status.root,root))throw Error(`游戏服务未就绪，请查看 ${resolve(logDirectory,lan?'lan-server.log':'server.log')}。`);
 }
 if(!args.includes('--no-open')){
  const openUrl=url+(lan?'/__lan':'');
  const command=process.platform==='win32'?['cmd.exe',['/d','/c','start','',openUrl]]:process.platform==='darwin'?['open',[openUrl]]:['xdg-open',[openUrl]];
  const browser=spawn(command[0],command[1],{detached:true,stdio:'ignore',windowsHide:true});browser.unref();
 }
 console.log(JSON.stringify({ready:true,url,root,reused,mode:lan?'lan':'local',...(lan?{connectionPage:url+'/__lan',addresses:status.addresses}:{})}));
}catch(e){console.error(e.message);process.exitCode=1;}
