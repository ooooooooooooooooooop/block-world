const manifestUrl = new URL('../assets/ui/home-gallery/manifest.json',import.meta.url);

export function bindHomeGallery(welcome) {
  if (!welcome || typeof welcome.querySelectorAll !== 'function') return;
  const cards = [...welcome.querySelectorAll('.media-card')];
  for (const card of cards.filter(card => card?.dataset?.still)) {
    const source = cards.find(el => el?.dataset?.slot === card.dataset.still);
    const targetVideo = card.querySelector('video');
    const sourceVideo = source?.querySelector('video');
    if (targetVideo && sourceVideo) targetVideo.poster = sourceVideo.poster;
  }
  const visible = new Set(), failed = new Set();
  const narrow = matchMedia('(max-width: 800px)'), reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let ready = false, away = false;
  let featured = cards.find(card => card.dataset.featured === 'true') || cards.find(card => card.querySelector('video')?.dataset.src) || cards[0] || null;
  function syncFeatured() {
    for (const card of cards) {
      if (card === featured) card.dataset.featured = 'true';
      else delete card.dataset.featured;
    }
  }
  syncFeatured();
  function refresh() {
    const active = ready && !away && !reduced.matches && !navigator.connection?.saveData && !document.hidden && !welcome.hidden && !welcome.inert &&
      !document.querySelector('.dialog:not([hidden]),#character-editor:not([hidden]),dialog[open]');
    const candidates = cards.filter(card => visible.has(card) && !failed.has(card) && card.querySelector('video')?.dataset?.src);
    if (featured && candidates.includes(featured)) {
      candidates.sort((a, b) => (a === featured ? -1 : b === featured ? 1 : 0));
    }
    const playing = active ? candidates.slice(0,narrow.matches ? 1 : 2) : [];
    for (const card of cards) {
      const video = card.querySelector('video');
      if (!video) continue;
      const play = playing.includes(card);
      if (!play && video.hasAttribute('src')) {
        delete video.dataset.playing;
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
    }
    for(const card of playing){
      const video = card.querySelector('video');
      if(!video || video.getAttribute('src')===video.dataset.src)continue;
      video.src = video.dataset.src;
      video.play().then(()=>{
        if(video.hasAttribute('src') && !video.paused) video.dataset.playing = 'true';
      }).catch(error=>{if(error.name !== 'AbortError' && video.hasAttribute('src') && video.paused){delete video.dataset.playing;failed.add(card);refresh();}});
    }
  }
  for (const card of cards) {
    const video = card.querySelector('video');
    if (typeof video?.addEventListener === 'function') {
      video.addEventListener('playing', () => { video.dataset.playing = 'true'; });
      video.addEventListener('emptied', () => { delete video.dataset.playing; });
    }
    if (typeof card.addEventListener === 'function') {
      const focusCard = () => {
        if (featured === card) return;
        featured = card;
        syncFeatured();
        refresh();
      };
      card.addEventListener('pointerenter', focusCard);
      card.addEventListener('click', focusCard);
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
        if (!video) continue;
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
