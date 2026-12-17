import {bindHomeGallery} from './home-gallery.mjs';
const welcome = document.getElementById('welcome');
const start = document.getElementById('start-button');
bindHomeGallery(welcome);
let queued = false;
start.addEventListener('click',()=>{
  if(start.onclick || queued)return;
  queued = true;
  document.getElementById('welcome-boot-status').textContent = '正在准备街区…';
  const observer = new MutationObserver(()=>{
    if(!start.onclick || start.disabled)return;
    observer.disconnect();
    queued = false;
    start.click();
  });
  observer.observe(welcome,{subtree:true,attributes:true,attributeFilter:['data-boot-state','disabled','aria-busy']});
});
