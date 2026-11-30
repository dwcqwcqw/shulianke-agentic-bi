(() => {
  if (parent === window) return;
  const origins = ['http://127.0.0.1:8794', 'http://localhost:8794'];
  const handle = event => {
    if (!event.target.closest('[data-test="slice-container"] canvas, [data-test="slice-container"] svg')) return;
    const tooltip = [...document.querySelectorAll('div[style*="position: absolute"][style*="pointer-events: none"]')]
      .reverse().find(node => node.textContent.trim() && node.getBoundingClientRect().width > 0 &&
        getComputedStyle(node).visibility === 'visible' && getComputedStyle(node).opacity !== '0');
    if (!tooltip) return;
    const labels = [...tooltip.querySelectorAll('*')].filter(node => !node.childElementCount)
      .map(node => node.textContent.trim()).filter(Boolean).slice(0, 40);
    if (!labels.length) return;
    event.preventDefault();
    for (const origin of origins) parent.postMessage({
      type: 'yunti-native-point', labels, x: event.clientX, y: event.clientY,
    }, origin);
  };
  document.addEventListener('click', handle);
  document.addEventListener('contextmenu', handle);
})();
