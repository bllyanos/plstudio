// Loaded before first paint so the page never flashes the wrong theme or color.
(() => {
  const root = document.documentElement;
  try {
    root.dataset.theme = localStorage.getItem('plstudio.theme') === 'light' ? 'light' : 'dark';
    const [h, c] = (localStorage.getItem('plstudio.tint') ?? '').split(' ').map(Number);
    if (c && c < 1) for (const [k, v] of [['--h', h], ['--c', c]]) root.style.setProperty(k, v);
  } catch { /* storage blocked: keep the defaults */ }
})();
