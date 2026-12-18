const welcome = document.getElementById('welcome');
const start = document.getElementById('start-button');
if (welcome && start) {
  let queued = false;
  start.addEventListener('click', () => {
    if (start.onclick || queued) return;
    queued = true;
    const status = document.getElementById('welcome-boot-status');
    if (status) status.textContent = '正在准备街区…';
    const observer = new MutationObserver(() => {
      if (!queued || !start.onclick || start.disabled) return;
      queued = false;
      observer.disconnect();
      start.click();
    });
    observer.observe(welcome, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-boot-state', 'data-scene-ready', 'disabled', 'aria-busy'],
    });
  });
}
