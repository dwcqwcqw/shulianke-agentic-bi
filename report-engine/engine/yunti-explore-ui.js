// Translate library controls that bypass the Superset language pack.
(() => {
  const textLabels = new Map([
    ['No data', '暂无数据'],
    ['No results found', '未找到结果'],
    ['Loading...', '正在加载…'],
  ]);
  const attributes = new Map([
    ['Close', '关闭'],
    ['No data', '暂无数据'],
    ['Loading', '正在加载'],
    ['Search', '搜索'],
    ['Previous page', '上一页'],
    ['Next page', '下一页'],
  ]);
  const queryLabel = '[data-test="run-query-button"] > span';
  const selector = '.ant-empty-description, [aria-label], [title], ' + queryLabel;

  const translate = node => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const candidates = node.matches(selector) ? [node, ...node.querySelectorAll(selector)] : node.querySelectorAll(selector);
    for (const el of candidates) {
      if (el.matches('.ant-empty-description') && el.childElementCount === 0) {
        const value = textLabels.get(el.textContent.trim());
        if (value && el.firstChild?.nodeType === Node.TEXT_NODE) el.firstChild.nodeValue = value;
      }
      if (el.matches(queryLabel) && el.childElementCount === 0 &&
          ['图表保存', 'Update chart', 'Update Chart'].includes(el.textContent.trim())) {
        if (el.firstChild?.nodeType === Node.TEXT_NODE) el.firstChild.nodeValue = '更新图表';
      }
      for (const name of ['aria-label', 'title']) {
        const value = attributes.get(el.getAttribute(name));
        if (value) el.setAttribute(name, value);
      }
    }
  };

  translate(document.body);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'attributes') translate(record.target);
      else if (record.type === 'characterData') {
        const element = record.target.parentElement;
        if (element?.matches('.ant-empty-description, ' + queryLabel)) translate(element);
      } else {
        if (record.target.matches?.('.ant-empty-description, ' + queryLabel)) translate(record.target);
        for (const node of record.addedNodes) translate(node);
      }
    }
  });
  observer.observe(document.body, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-label', 'title'],
  });
})();

// The "View all charts" entry opens the full gallery. Category tabs remain available.
document.addEventListener('click', event => {
  const trigger = event.target.closest?.('span[role="button"]');
  if (!trigger || !['查看所有图表', 'View all charts'].includes(trigger.textContent.trim())) return;

  const selectAll = () => {
    const search = document.querySelector('[data-test="viz-type-control__search-input"]');
    const picker = search?.closest('[role="dialog"]');
    if (!picker?.getClientRects().length) return;
    const tab = picker.querySelector('[role="tab"][aria-label="所有图表"], [role="tab"][aria-label="All charts"]');
    if (!tab) return;
    observer.disconnect();
    clearTimeout(timeout);
    if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  };
  const observer = new MutationObserver(selectAll);
  observer.observe(document.body, { childList: true, subtree: true });
  const timeout = setTimeout(() => observer.disconnect(), 3000);
  requestAnimationFrame(selectAll);
}, true);

// Connect the embedded toolbar and notify the workbench after a successful save.
(() => {
  if (window.parent === window) return;
  const cloud = location.pathname.startsWith('/native-chart/');
  const workbenchOrigins = cloud ? [location.origin] : ['http://127.0.0.1:8794', 'http://localhost:8794'];
  if (cloud) document.documentElement.classList.add('bookln-cloud-editor');
  const download = document.createElement('button');
  download.type = 'button';
  download.className = 'yunti-report-download';
  const downloadLabel = cloud ? '下载 HTML' : '下载 PDF';
  download.title = '下载当前报表';
  download.textContent = downloadLabel;
  const mountDownload = () => {
    const toolbar = document.querySelector('.right-button-panel');
    if (context && toolbar && download.parentElement !== toolbar) toolbar.append(download);
  };
  const showProgress = busy => {
    download.disabled = busy;
    download.textContent = busy ? '下载中…' : downloadLabel;
    download.setAttribute('aria-busy', String(busy));
  };
  let context;
  let pendingSave;
  let lastControlEdit = -Infinity;
  document.addEventListener('input', event => {
    if (event.target.closest?.('.controls-column')) lastControlEdit = performance.now();
  }, true);
  const finishSave = (success, notify = true) => {
    const save = pendingSave;
    if (!save) return;
    pendingSave = undefined;
    clearInterval(save.poll);
    clearTimeout(save.timeout);
    if (!success) {
      document.querySelector('[data-test="save-modal-footer"] #btn_cancel')?.click();
      if (notify) window.parent.postMessage({ type: 'yunti-chart-save-failed', syncId: save.syncId }, save.origin);
    }
    const release = () => {
      if (!document.querySelector('[data-test="save-modal-footer"]')) {
        document.body.classList.remove('yunti-saving');
        document.querySelector('[data-test="query-save-button"]')?.removeAttribute('aria-busy');
        return true;
      }
      return false;
    };
    if (!release()) {
      const modal = new MutationObserver(() => { if (release()) modal.disconnect(); });
      modal.observe(document.body, { childList: true, subtree: true });
    }
  };
  // Reuse the native save action for its current form configuration, ownership and dashboard membership.
  // The confirmation UI stays hidden while its existing submit action runs.
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-test="query-save-button"]');
    if (!button || button.disabled) return;
    if (pendingSave || document.body.classList.contains('yunti-saving')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const existingId = Number(new URL(location.href).searchParams.get('slice_id'));
    if (!context || (cloud && !existingId)) {
      if (cloud) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    }
    try { sessionStorage.removeItem('save_chart_recent_dashboard'); } catch {}
    button.setAttribute('aria-busy', 'true');
    document.body.classList.add('yunti-saving');
    const save = { ...context, existingId };
    pendingSave = save;
    save.timeout = setTimeout(() => finishSave(false), 30000);
    save.poll = setInterval(() => {
      // Superset's TextControl publishes changes after FAST_DEBOUNCE (250 ms).
      if (performance.now() - lastControlEdit < 300) return;
      const overwrite = document.querySelector('[data-test="save-overwrite-radio"]');
      const name = document.querySelector('[data-test="new-chart-name"]');
      const submit = document.querySelector('[data-test="btn-modal-save"]');
      if (!overwrite || !name || !submit) return;
      if (save.existingId && overwrite.disabled) return finishSave(false);
      if (save.existingId && !overwrite.checked) {
        overwrite.click();
        return;
      }
      if (!save.existingId && name.value !== save.title) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, save.title);
        name.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
      if (submit.disabled) return;
      if (cloud) {
        const query = document.querySelector('[data-test="run-query-button"]');
        if (!query || query.disabled) return;
        if (query.classList.contains('ant-btn-primary')) {
          if (!save.refreshing) {
            save.refreshing = true;
            query.click();
          }
          return;
        }
      }
      clearInterval(save.poll);
      save.preview = cloud ? chartPreview().catch(() => undefined) : undefined;
      save.submitted = true;
      submit.click();
    }, 40);
  }, true);

  window.addEventListener('message', event => {
    if (event.source !== window.parent || !workbenchOrigins.includes(event.origin)) return;
    const { type, syncId, busy, title, acknowledgeSave, success } = event.data ?? {};
    if (type === 'yunti-edit-context' && /^[a-f0-9-]{36}$/.test(syncId) &&
        typeof title === 'string' && title.length > 0 && title.length <= 96) {
      context = { origin: event.origin, syncId, title, acknowledgeSave: acknowledgeSave === true };
      mountDownload();
    }
    if (type === 'yunti-report-download-status' && event.origin === context?.origin && syncId === context.syncId) {
      showProgress(busy === true);
    }
    if (type === 'yunti-chart-save-status' && event.origin === pendingSave?.origin && syncId === pendingSave.syncId &&
        pendingSave.awaitingReport) {
      finishSave(success === true, false);
    }
  });
  download.addEventListener('click', () => {
    if (!context) return;
    showProgress(true);
    window.parent.postMessage({ type: 'yunti-report-download', syncId: context.syncId }, context.origin);
  });
  new MutationObserver(() => {
    if (!download.isConnected) mountDownload();
  }).observe(document.body, { childList: true, subtree: true });

  async function chartPreview() {
    const stage = document.querySelector('[data-test="slice-container"], #slice-container, [data-test="chart-container"], .slice_container');
    if (!stage) return;
    const table = stage.querySelector('table');
    if (table) {
      const cells = row => [...row.cells].map(cell => cell.textContent.trim().slice(0, 220));
      const header = table.tHead?.rows[0];
      const rows = [...(table.tBodies[0]?.rows ?? [])].slice(0, 120).map(cells);
      if (header && rows.length) return { headers: cells(header), rows };
    }
    const canvases = [...stage.querySelectorAll('canvas')].filter(canvas => canvas.width && canvas.height && canvas.getClientRects().length);
    const svg = canvases.length ? null : stage.querySelector('svg');
    if (!canvases.length && !svg) return;
    const bounds = (svg ?? stage).getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1.5, 1100 / bounds.width, 860 / bounds.height);
    canvas.width = Math.ceil(bounds.width * scale);
    canvas.height = Math.ceil(bounds.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    if (svg) {
      const source = svg.cloneNode(true);
      source.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const rendered = svg.querySelectorAll('*');
      for (const [index, element] of [...source.querySelectorAll('*')].entries()) {
        const style = getComputedStyle(rendered[index]);
        for (const key of ['fill', 'stroke', 'stroke-width', 'font-size', 'font-family', 'font-weight', 'opacity']) {
          element.style.setProperty(key, style.getPropertyValue(key));
        }
      }
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(source)], { type: 'image/svg+xml' }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        ctx.drawImage(image, 0, 0, bounds.width, bounds.height);
      } finally { URL.revokeObjectURL(url); }
    } else {
      for (const layer of canvases) {
        const box = layer.getBoundingClientRect();
        ctx.drawImage(layer, box.x - bounds.x, box.y - bounds.y, box.width, box.height);
      }
    }
    const image = canvas.toDataURL('image/png');
    if (image.length <= 780000) return { image };
  }

  const request = window.fetch.bind(window);
  window.fetch = (input, params) => {
    const save = pendingSave;
    const method = String(params?.method ?? input?.method ?? 'GET').toUpperCase();
    const response = request(input, params);
    if (!save?.submitted || save.writing || !['POST', 'PUT'].includes(method)) return response;
    let url;
    try { url = new URL(input?.url ?? input, location.href); } catch { return response; }
    if (url.origin !== location.origin) return response;
    const pathname = cloud ? url.pathname.replace(/^\/native-chart/, '') : url.pathname;
    const match = /^\/api\/v1\/chart\/(\d+)?\/?$/.exec(pathname);
    if (!match || (save.existingId ? method !== 'PUT' || Number(match[1]) !== save.existingId : method !== 'POST' || match[1])) {
      return response;
    }
    save.writing = true;
    void response.then(async saved => {
      if (pendingSave !== save) return;
      if (!saved.ok) {
        return finishSave(false);
      }
      const data = await saved.clone().json().catch(() => null);
      const chartId = Number(data?.id ?? match[1]);
      if (!Number.isSafeInteger(chartId) || chartId < 1 || (save.existingId && save.existingId !== chartId)) {
        return finishSave(false);
      }
      const preview = await save.preview;
      if (pendingSave !== save) return;
      save.awaitingReport = true;
      window.parent.postMessage({ type: 'yunti-chart-saved', syncId: save.syncId, chartId, preview }, save.origin);
      if (!save.acknowledgeSave) finishSave(true);
    }).catch(() => {
      if (pendingSave === save) finishSave(false);
    });
    return response;
  };

  for (const origin of workbenchOrigins) window.parent.postMessage({ type: 'yunti-edit-ready' }, origin);
})();
