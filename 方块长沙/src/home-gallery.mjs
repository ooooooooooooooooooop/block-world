const manifestUrl = new URL('../assets/ui/home-gallery/manifest.json',import.meta.url);

export function bindHomeGallery(welcome) {
  const cards = [...welcome.querySelectorAll('.media-card')];
  for (const card of cards.filter(card => card.dataset.still)) {
    const source = cards.find(el => el.dataset.slot === card.dataset.still);
    card.querySelector('video').poster = source.querySelector('video').poster;
  }
  const visible = new Set(), failed = new Set();
  const narrow = matchMedia('(max-width: 800px)'), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let ready = false, away = false;
  function refresh() {
    const active = ready && !away && !reduced.matches && !navigator.connection?.saveData && !document.hidden && !welcome.hidden && !welcome.inert &&
      !document.querySelector('.dialog:not([hidden]),#character-editor:not([hidden]),dialog[open]');
    const candidates = cards.filter(card => visible.has(card) && !failed.has(card) && card.querySelector('video').dataset.src);
    const playing = active ? candidates.slice(0,narrow.matches ? 1 : 2) : [];
    for (const card of cards) {
      const video = card.querySelector('video');
      const play = playing.includes(card);
      if (!play && video.hasAttribute('src')) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    }
    for(const card of playing){
      const video = card.querySelector('video');
      if(video.getAttribute('src')===video.dataset.src)continue;
      video.src = video.dataset.src;
      video.play().catch(error=>{if(error.name !== 'AbortError' && video.hasAttribute('src') && video.paused){failed.add(card);refresh();}});
    }
  }
  const observer = new IntersectionObserver(entries=>{
    for(const entry of entries) entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target);
    refresh();
  },{threshold:0.1});
  for(const card of cards) observer.observe(card);
  window.addEventListener('pagehide',()=>{away=true;refresh();});
  window.addEventListener('pageshow',()=>{away=false;refresh();});
  const state = new MutationObserver(refresh);
  for(const el of [welcome,...document.querySelectorAll('.dialog,#character-editor,dialog')])
    state.observe(el,{attributes:true,attributeFilter:['inert','hidden','open']});
  document.addEventListener('visibilitychange',refresh);
  narrow.addEventListener('change',refresh);
  reduced.addEventListener('change',refresh);
  async function upgrade() {
    try {
      const response = await fetch(manifestUrl);
      if(!response.ok)return;
      const {cards:entries} = await response.json();
      for(const entry of entries){
        const card = cards.find(el=>el.dataset.slot===entry.slot);
        if(!card || !entry.src || !entry.poster)continue;
        const video = card.querySelector('video');
        video.poster = new URL(entry.poster,manifestUrl);
        video.dataset.src = new URL(entry.src,manifestUrl);
      }
      refresh();
    } catch { /* Bundles without the optional gallery pack use the four embedded posters. */ }
  }
  const start = ()=>{ready=true;refresh();void upgrade();};
  if(window.requestIdleCallback)window.requestIdleCallback(start,{timeout:1500});
  else setTimeout(start,0);
}
