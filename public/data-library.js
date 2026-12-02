import { showLoading } from './watch-spinner.js';

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function action(label, className = 'outline action-button') {
  const button = node('button', label, className);
  button.type = 'button';
  return button;
}

async function readCsv(file) {
  if (!/\.csv$/i.test(file.name) || !file.size || file.size > 1024 * 1024) {
    throw new Error('请选择 1 MB 以内的非空 CSV 文件。');
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error('无法读取文件，请将 CSV 保存为 UTF-8 后重试。'); }
}

export function createDataLibrary({ api, toast, selected, select, remove, changes, personal }) {
  const get = id => document.getElementById(id);
  const picker = get('data-picker');
  const pickerForm = get('data-picker-form');
  const detail = get('data-detail');
  const detailStatus = get('data-detail-status');
  const edit = get('data-edit-form');
  const confirm = get('data-delete-confirm');
  const confirmButton = get('confirm-data-delete');
  const endpoint = '/api/personal/sources';
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
  let library = { uploads: [], samples: [] };
  let loading;
  let ready = false;
  let active;
  let detailRequest = 0;

  function section(title, sources, content, empty) {
    const group = node('section', undefined, 'data-source-group');
    group.append(node('h3', title));
    if (!sources.length) {
      group.append(node('p', empty, 'data-source-meta'));
      return group;
    }
    const list = node('ul', undefined, 'data-source-list');
    list.append(...sources.map(content));
    group.append(list);
    return group;
  }

  function meta(source) {
    return source.rowCount.toLocaleString('zh-CN') + ' 行 · ' +
      (source.kind === 'demo' ? '只读 · ' + source.coverage
        : source.createdAt ? dateFormat.format(new Date(source.createdAt)) : '已上传');
  }

  function row(source) {
    const item = node('li');
    const description = node('div', undefined, 'data-source-description');
    description.append(node('strong', source.name), node('p', meta(source), 'data-source-meta'));
    item.append(description);
    if (source.kind === 'demo') {
      const download = node('a', '下载', 'outline action-button');
      download.href = '/api/data-library/samples/' + encodeURIComponent(source.id) + '/download';
      download.download = source.name + '.csv';
      download.setAttribute('aria-label', '下载 ' + source.name);
      item.append(download);
    } else {
      const view = action('查看与编辑');
      view.setAttribute('aria-label', '查看与编辑 ' + source.name);
      view.addEventListener('click', () => void openDetail(source.id));
      item.append(view);
    }
    return item;
  }

  function renderLibrary() {
    get('library-sources').replaceChildren(
      section('已上传', library.uploads, row, '还没有上传文件。'),
      section('内部模拟数据', library.samples, row, '当前没有可用的模拟数据。'),
    );
  }

  function load(force = false) {
    if (loading) return force ? loading.catch(() => {}).then(() => load(true)) : loading;
    if (ready && !force) return Promise.resolve(library);
    showLoading(get('library-status'), '正在加载数据…');
    loading = (async () => {
      try {
        library = await (await api('/api/data-library')).json();
        ready = true;
        renderLibrary();
        get('library-status').textContent = '';
        changes();
        return library;
      } catch (error) {
        get('library-status').textContent = error.message;
        throw error;
      } finally { loading = null; }
    })();
    return loading;
  }

  async function openPicker() {
    const list = get('data-picker-sources');
    const status = get('data-picker-status');
    list.replaceChildren();
    pickerForm.querySelector('[type=submit]').disabled = true;
    showLoading(status, '正在加载数据…');
    picker.showModal();
    try {
      await load(true);
      if (!picker.open) return;
      const selection = selected();
      const chosen = new Set(selection ?? library.samples.map(source => source.id));
      const option = source => {
        const item = node('li');
        const label = node('label', undefined, 'data-picker-option');
        const check = node('input');
        check.type = 'checkbox';
        check.name = 'source';
        check.value = source.id;
        check.checked = chosen.has(source.id);
        const description = node('span', undefined, 'data-source-description');
        description.append(node('strong', source.name), node('span', meta(source), 'data-source-meta'));
        label.append(check, description);
        item.append(label);
        return item;
      };
      list.replaceChildren(
        section('已上传', library.uploads, option, '还没有上传文件。'),
        section('内部模拟数据', library.samples, option, '当前没有可用的模拟数据。'),
      );
      status.textContent = personal ? '可多选本轮数据。未选择文件或附件时，默认使用全部演示数据。' : '可多选本轮需要分析的数据。';
      pickerForm.querySelector('[type=submit]').disabled = false;
    } catch (error) { status.textContent = error.message; }
  }

  function drawPreview(source) {
    const grid = node('table', undefined, 'access-table');
    const head = grid.createTHead().insertRow();
    for (const column of source.columns) {
      const cell = node('th', column);
      cell.scope = 'col';
      head.append(cell);
    }
    const rows = grid.createTBody();
    for (const row of source.rows) {
      const tr = rows.insertRow();
      for (const value of row) tr.insertCell().textContent = value;
    }
    get('data-preview').replaceChildren(grid);
    get('data-detail-title').textContent = source.name;
    detailStatus.textContent = meta(source) + (source.rowCount > source.rows.length ? ' · 预览前 ' + source.rows.length + ' 行' : '');
    edit.hidden = source.kind === 'demo';
    edit.reset();
    edit.elements.sourceName.value = source.name;
  }

  async function openDetail(id) {
    const request = ++detailRequest;
    active = null;
    showLoading(detailStatus, '正在加载…');
    get('data-detail-title').textContent = '数据详情';
    get('data-preview').replaceChildren();
    edit.hidden = true;
    if (!detail.open) detail.showModal();
    try {
      const source = await (await api(endpoint + '/' + id)).json();
      if (!detail.open || request !== detailRequest) return;
      active = source;
      drawPreview(source);
    } catch (error) { if (detail.open && request === detailRequest) detailStatus.textContent = error.message; }
  }

  pickerForm.addEventListener('submit', event => {
    event.preventDefault();
    const ids = new FormData(pickerForm).getAll('source');
    const unchangedDefault = selected() === undefined && ids.length === library.samples.length &&
      library.samples.every(source => ids.includes(source.id));
    if (unchangedDefault || select(ids)) picker.close();
  });
  edit.addEventListener('submit', async event => {
    event.preventDefault();
    const source = active;
    const button = edit.querySelector('[type=submit]');
    button.disabled = get('data-delete').disabled = true;
    try {
      const file = edit.elements.replacement.files[0];
      const name = edit.elements.sourceName.value.trim();
      const content = file ? await readCsv(file) : undefined;
      await api(endpoint + '/' + source.id, { name, content, revision: source.revision }, undefined, 'PUT');
      toast('数据文件已更新。');
      if (detail.open && active === source) await openDetail(source.id);
      await load(true);
    } catch (error) { detailStatus.textContent = error.message; }
    finally { button.disabled = get('data-delete').disabled = false; }
  });
  get('data-delete').addEventListener('click', () => {
    get('data-delete-name').textContent = active.name;
    get('data-delete-status').textContent = '';
    confirm.showModal();
  });
  confirmButton.addEventListener('click', async () => {
    const source = active;
    confirmButton.disabled = true;
    try {
      await api(endpoint + '/' + source.id, { revision: source.revision }, undefined, 'DELETE');
      remove(source.id);
      confirm.close();
      detail.close();
      toast('数据文件已删除。');
      await load(true);
    } catch (error) {
      if (confirm.open) get('data-delete-status').textContent = error.message;
      else toast(error.message);
    } finally { confirmButton.disabled = false; }
  });

  return {
    load,
    openPicker,
    source: id => library.uploads.find(item => item.id === id) ?? library.samples.find(item => item.id === id),
    upload: async file => (await api(endpoint, { name: file.name, content: await readCsv(file) })).json(),
  };
}
