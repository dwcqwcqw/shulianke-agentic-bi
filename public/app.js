import { defaultCharts, defaultFilters, resolveCharts, resolveFilters } from './ecommerce-data.js';
import { createOperationsPanel, operationsNavigationSections, operationsRoute } from './operations.js';
import { attachmentChunkBytes, attachmentHelp, attachmentLimit, attachmentSizeLimit, attachmentTypes, totalAttachmentBytes } from './attachment-limits.js';
import { permissionsView } from './permissions.js';
import { createDataLibrary } from './data-library.js';
import { showLoading, watchSpinner } from './watch-spinner.js';

const $ = id => document.getElementById(id);
function finishStartup() {
  $('startup-status').hidden = true;
  $('app-shell').inert = false;
}
document.addEventListener('load', event => {
  if (event.target.matches?.('.watch-frame > iframe')) event.target.parentElement.removeAttribute('data-loading');
}, true);

const auth = await fetch('/api/auth/session', { cache: 'no-store' }).then(response => {
  if (!response.ok) throw new Error('账号服务暂不可用');
  return response.json();
}).catch(() => ({ required: true, authenticated: false }));
function goToLogin() {
  location.replace('/login?' + new URLSearchParams({ next: location.pathname + location.search + location.hash }));
}
if (auth.required && !auth.authenticated) {
  goToLogin();
  throw new Error('请登录');
}
const user = auth.user;
const displayBrand = text => String(text ?? '')
  .replace(/\bSupersetApiError:\s*/gi, '')
  .replace(/(?:Apache\s+)?Superset\s*(?:原生)?(?:图表)?编辑器/gi, '图表编辑器')
  .replace(/本地\s+(?:Apache\s+)?Superset/gi, '本地分析服务')
  .replace(/\b(?:Apache\s+)?Superset\b/gi, '分析服务');
const icons = {
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  user:'<circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  filter:'<path d="M3 5h18l-7 8v5l-4 2v-7Z"/>',
  wallet:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18m-5 5h2"/>',
  receipt:'<path d="M5 4h14v16l-3-2-4 2-4-2-3 2ZM8 8h8m-8 4h8"/>',
  overview:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16m-9 0v10"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  plug:'<path d="M9 3v4m6-4v4M6 7h12v3a6 6 0 0 1-12 0V7Zm6 9v5"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  sidebar:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  'arrow-right':'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  bars:'<path d="M4 20h16M6 16v-5m6 5V5m6 11V9"/>',
  file:'<path d="M6 3h8l4 4v14H6V3Zm8 0v5h4M9 12h6m-6 4h5"/>',
  paperclip:'<path d="m9 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-5 12 7-7"/>',
  'arrow-up':'<path d="M12 20V4M6 10l6-6 6 6"/>', stop:'<rect x="6" y="6" width="12" height="12" rx="2"/>',
  play:'<path d="m9 5 11 7-11 7Z"/>', pause:'<path d="M9 5v14m6-14v14"/>',
  search:'<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  x:'<path d="m6 6 12 12M18 6 6 18"/>',
  chat:'<path d="M20 11a8 8 0 0 1-8 8H5l1.5-3A8 8 0 1 1 20 11Z"/>',
  login:'<path d="M10 17l5-5-5-5M15 12H3m9-8h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7"/>',
  logout:'<path d="M14 17l5-5-5-5m5 5H7m5-8H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
};
const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true">' + (icons[name] ?? icons.layers) + '</svg>';
const iconTag = name => '<span data-icon="' + name + '">' + icon(name) + '</span>';
document.querySelectorAll('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const historyDateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const emptyChat = () => ({ id: crypto.randomUUID(), title: '', messages: [], files: [], sample: false, skill: '', plugin: '', updated: Date.now(), draft: '' });
const storageKey = 'data-studio:v1';
const personal = user?.role === 'personal' && !user.granular;
let snapshotTimer;
let pendingSnapshot;
let savingSnapshot = false;
const hasAtlas = !user || user.role === 'admin';
const atlasSession = 'df48db11-9921-4dfa-a867-a77325a0dce7';

function reportLinkFromLocation() {
  const query = new URLSearchParams(location.search);
  const session = query.get('reportSession');
  const name = query.get('report');
  if (/^[a-f0-9-]{36}$/.test(session ?? '') && /^[^/\\]+\.html$/i.test(name ?? '')) return { session, name };
  return null;
}

function loadLocal() {
  try { return JSON.parse(localStorage.getItem(storageKey)) ?? {}; } catch { return {}; }
}
const saved = user ? await fetch('/api/workspace', { cache: 'no-store' }).then(response => {
  if (response.status === 401) goToLogin();
  if (!response.ok) throw new Error('对话暂无法加载，请刷新重试。');
  return response.json();
}).catch(error => {
  $('home-description').textContent = error.message;
  $('composer').hidden = true;
  finishStartup();
  throw error;
}) : loadLocal();
const state = {
  chats: Array.isArray(saved.chats) ? saved.chats : [],
  id: saved.id,
  page: 'workspace',
  skills: [],
  plugins: [],
  sample: false,
  account: null,
  supersetOnline: null,
  searchVersion: 0,
  running: null,
  editId: null,
  reportLink: reportLinkFromLocation(),
  nativeEditor: null,
  reportRevisions: new Map(),
  uploading: new Set(),
  pendingAttachments: new Map(),
  cloudAttachments: Boolean(auth.guest || user),
};
const current = () => state.chats.find(chat => chat.id === state.id);
const pendingAttachments = chat => chat ? state.pendingAttachments.get(chat.id) ?? [] : [];
if (!current() || (!state.reportLink && current().mode !== 'brain')) {
  const brain = state.chats.find(chat => chat.mode === 'brain');
  if (brain) state.id = brain.id;
  else addChat({ mode: 'brain' });
}
const ecommerceDefaults = { charts: defaultCharts, filters: defaultFilters };
const isEcommerce = chat => chat.mode === 'ecommerce';
const ecommerceState = chat => chat.ecommerce ?? ecommerceDefaults;
const demoQuestion = '用内部模拟数据给我做一份经营概览，看看访客、企微导粉和净支付，再指出一个值得追查的差异。';
const questionSuggestions = [
  ...(user ? [
    ['体验一份经营分析', demoQuestion],
    ['哪些场景的加企微率最高？'],
  ] : [
    ['看月度转化趋势', '用电商会话样例画一张全体访客的月度购买转化率折线图。哪月最高？下一步查什么？'],
    ['拆解 5 月和 11 月差异', '用电商会话样例分析全部访客 5 月和 11 月的购买转化差异。分成月度趋势、流量组归因两份报告。'],
  ]),
  ['一共新增了多少企微用户？'],
  ['访客到 AI 私域，哪一步流失最多？'],
  ['哪些来源场景的导粉最多？'],
  ['哪些来源商品的单粉净支付最高？'],
  ['哪些来源商品的复购率更高？'],
  ['按来源场景对比净支付与退款'],
  ['按来源场景汇总商家分成'],
  ['用访客、导粉和净支付做一份简报'],
];
const questionSuggestion = $('question-suggestion');
let suggestionIndex = 0;
let composingQuestion = false;

function updateDemoLink() {
  const url = new URL(location.href);
  if (state.page === 'workspace' && isEcommerce(current())) url.searchParams.set('demo', 'echarts');
  else url.searchParams.delete('demo');
  if (url.href !== location.href) history.replaceState(null, '', url);
}

let ecommerceView;
let ecommerceLoading;
function renderEcommerce() {
  const host = $('ecommerce-report');
  const update = () => {
    if (state.page === 'workspace' && isEcommerce(current()) && !host.hidden) ecommerceView.render(ecommerceState(current()));
  };
  if (ecommerceView) return update();
  if (ecommerceLoading || host.hidden) return;
  const progress = document.createElement('p');
  progress.className = 'ec-load';
  progress.role = 'status';
  showLoading(progress, '正在加载电商样例…');
  host.replaceChildren(progress);
  ecommerceLoading = import('./ecommerce-view.js')
    .then(({ createEcommerceView }) => createEcommerceView(host, filters => {
      if (!isEcommerce(current())) return;
      current().ecommerce = { ...ecommerceState(current()), filters };
      persist();
      renderEcommerce();
    }))
    .then(view => { ecommerceView = view; update(); })
    .catch(error => {
      progress.textContent = error.message;
      const retry = document.createElement('button');
      retry.className = 'outline action-button';
      retry.type = 'button';
      retry.textContent = '重新加载';
      retry.onclick = renderEcommerce;
      host.replaceChildren(progress, retry);
    })
    .finally(() => { ecommerceLoading = null; });
}

function persist() {
  const chats = state.chats.slice(0, 30).map(chat => ({
    ...chat,
    messages: chat.messages.slice(-40).filter(item => !item.pending).map(item => ({ ...item, text: item.text.slice(0, 50000) })),
  }));
  if (user) {
    pendingSnapshot = { chats, id: state.id };
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(saveSnapshot, 250);
  } else {
    try { localStorage.setItem(storageKey, JSON.stringify({ chats, id: state.id })); } catch {}
  }
}
async function saveSnapshot() {
  if (!pendingSnapshot || savingSnapshot || document.body.hidden) return;
  savingSnapshot = true;
  const snapshot = pendingSnapshot;
  pendingSnapshot = null;
  try { await api('/api/workspace', snapshot); }
  catch (error) { if (!document.body.hidden) toast('对话未保存 · ' + error.message); }
  finally {
    savingSnapshot = false;
    if (pendingSnapshot) void saveSnapshot();
  }
}
function addChat(properties = {}) {
  const chat = { ...emptyChat(), ...properties };
  state.chats.unshift(chat);
  state.id = chat.id;
  persist();
}
async function api(path, body, signal, method = 'POST') {
  const response = await fetch(path, body === undefined ? {} : {
    method, headers: { 'Content-Type': 'application/json', 'X-Data-Studio': '1' }, body: JSON.stringify(body), signal,
  });
  if (!response.ok) {
    if (response.status === 401 && user && path !== '/api/auth/password') signOutLocally();
    const value = await response.json().catch(() => ({}));
    if (typeof value?.error === 'string' && value.error) throw new Error(displayBrand(value.error));
    const requestId = response.headers.get('x-cloudbase-request-id');
    const trace = /^[\w-]{8,96}$/.test(requestId ?? '') ? '，请求 ID ' + requestId : '';
    const failure = [502, 503, 504].includes(response.status) ? '云端服务暂时无法响应' : '服务请求失败';
    throw new Error(failure + '（HTTP ' + response.status + trace + '）。');
  }
  return response;
}

async function uploadBatch(session, attachments, signal, onProgress) {
  const { id } = await (await api('/api/attachment-batch', {
    session, files: attachments.map(({ name, file }) => ({ name, size: file.size })),
  }, signal)).json();
  const total = attachments.reduce((sum, item) => sum + item.file.size, 0);
  let uploaded = 0;
  try {
    for (const [index, { file }] of attachments.entries()) {
      for (let offset = 0; offset < file.size; offset += attachmentChunkBytes) {
        const part = file.slice(offset, offset + attachmentChunkBytes);
        const query = new URLSearchParams({ session, id, index, offset });
        const response = await fetch('/api/attachment-chunk?' + query, { method: 'POST', signal,
          headers: { 'Content-Type': 'application/octet-stream', 'X-Data-Studio': '1' }, body: part });
        if (!response.ok) {
          const value = await response.json().catch(() => ({}));
          throw new Error(value.error ?? '附件传输中断，请重新发送。');
        }
        uploaded += part.size;
        onProgress(Math.floor(100 * uploaded / total));
      }
    }
    return id;
  } catch (error) {
    void api('/api/attachment-batch', { session, discard: id }).catch(() => {});
    throw error;
  }
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3400);
}
const renderOperations = createOperationsPanel($('dashboard-view'), $('operations-nav'), iconTag, user, api);
const dashboardSections = operationsNavigationSections(user);
const renderPermissions = permissionsView(api, signOutLocally);
const names = { workspace: '经营大脑', dashboard: '数据面板', 'my-data': '我的数据', plugins: '插件', skills: '自建技能', permissions: '权限设置' };
const dataLibrary = user && createDataLibrary({
  api, toast, personal, selected: () => {
    const chat = current();
    if (personal && !chat.sourceIds?.length && !pendingAttachments(chat).length) return undefined;
    return chat.sourceIds ?? [];
  },
  select: ids => {
    setSources(current(), ids);
    return true;
  },
  startChat: ids => {
    startNewAnalysis();
    setSources(current(), ids);
  },
  remove: ids => {
    for (const chat of state.chats) {
      if (!chat.sourceIds?.some(id => ids.has(id))) continue;
      chat.sourceIds = chat.sourceIds.filter(id => !ids.has(id));
      delete chat.reportReference;
    }
    persist();
    renderInputs();
  },
  changes: renderInputs,
});
const officialDirectory = 'https://openai.com/business/plugins/';

const mobileNavigation = matchMedia('(max-width: 700px)');
const navigationKey = 'data-studio:nav-collapsed';
let navigationCollapsed = false;
try { navigationCollapsed = localStorage.getItem(navigationKey) === '1'; } catch {}

function toggleNavigation(open) {
  const sidebar = $('sidebar');
  const button = $('toggle-menu');
  const mobile = mobileNavigation.matches;
  const drawerOpen = mobile && open;
  const expanded = mobile ? drawerOpen : !navigationCollapsed;
  const label = mobile ? (expanded ? '关闭导航' : '打开导航') : (expanded ? '折叠导航' : '展开导航');
  sidebar.classList.toggle('open', drawerOpen);
  sidebar.inert = mobile && !drawerOpen;
  sidebar.closest('.shell').classList.toggle('nav-collapsed', !mobile && navigationCollapsed);
  $('nav-backdrop').hidden = !drawerOpen;
  button.setAttribute('aria-expanded', String(expanded));
  button.setAttribute('aria-label', label);
  button.title = label;
  button.firstElementChild.innerHTML = icon(mobile ? 'menu' : 'sidebar');
}

function showWorkspaceView(view) {
  $('workspace-view').dataset.view = view;
  $('show-conversation').setAttribute('aria-pressed', String(view === 'chat'));
  $('show-report').setAttribute('aria-pressed', String(view === 'report'));
}

const homeVideo = $('home-background-video');
const homeMotionControl = $('home-background-motion');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let homeMotionPaused = false;
homeVideo.muted = true;

function syncHomeBackground() {
  const workspace = $('workspace-view');
  const chat = current();
  const active = state.page === 'workspace' && chat.mode === 'brain' &&
    !chat.messages.length && !workspace.classList.contains('with-report');
  const animate = active && !reducedMotion.matches;
  workspace.classList.toggle('with-home-background', active);
  $('home-background').hidden = !active;
  homeMotionControl.hidden = !animate;
  if (animate && !document.hidden && !homeMotionPaused) {
    if (!homeVideo.hasAttribute('src')) homeVideo.src = homeVideo.dataset.src;
    if (homeVideo.paused) void homeVideo.play().catch(() => {});
  } else if (!homeVideo.paused) {
    homeVideo.pause();
  }
}

function updateHomeMotionControl() {
  const paused = homeVideo.paused;
  const label = paused ? '播放背景动画' : '暂停背景动画';
  homeMotionControl.setAttribute('aria-label', label);
  homeMotionControl.title = label;
  homeMotionControl.innerHTML = iconTag(paused ? 'play' : 'pause');
}

homeMotionControl.addEventListener('click', () => {
  homeMotionPaused = !homeVideo.paused;
  syncHomeBackground();
});
homeVideo.addEventListener('play', updateHomeMotionControl);
homeVideo.addEventListener('pause', updateHomeMotionControl);
reducedMotion.addEventListener('change', syncHomeBackground);
document.addEventListener('visibilitychange', syncHomeBackground);

function syncWorkspaceViews(hasPanel, editing = false) {
  const workspace = $('workspace-view');
  if (!hasPanel) showWorkspaceView('chat');
  else if (!workspace.classList.contains('with-report')) showWorkspaceView('report');
  workspace.classList.toggle('with-report', hasPanel);
  $('workspace-switch').hidden = !hasPanel;
  $('show-report').textContent = editing ? '编辑器' : '报表';
  syncHomeBackground();
}

function page(path) {
  let section = operationsRoute(path);
  if (section && !dashboardSections.includes(section)) section = dashboardSections[0] ?? '';
  const available = Object.hasOwn(names, path) && (!user || !['plugins', 'skills'].includes(path)) &&
    (!['permissions', 'my-data'].includes(path) || user) && (path !== 'dashboard' || section);
  const name = section ? 'dashboard' : available ? path : 'workspace';
  state.page = name;
  const hash = '#' + (section ? 'dashboard/' + section : name);
  if (location.hash !== hash) history.replaceState(null, '', hash);
  renderOperations(section);
  $('page-title').textContent = name === 'workspace' && current().title ? current().title : name === 'permissions' && user?.role !== 'admin' ? '账号设置' : names[name];
  for (const key of Object.keys(names)) $(key + '-view').hidden = key !== name;
  $('workspace-actions').hidden = name !== 'workspace';
  $('chat-history').open = false;
  if (name !== 'workspace') $('reopen-ecommerce-report').hidden = true;
  document.querySelectorAll('.navigation [data-page]').forEach(button => {
    const active = button.dataset.page === name;
    button.classList.toggle('active', active);
    if (active && button.dataset.page !== 'dashboard') button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const navigateFromDrawer = section && mobileNavigation.matches && $('sidebar').classList.contains('open');
  toggleNavigation(false);
  if (navigateFromDrawer) $('dashboard-view').querySelector('h2').focus();
  if (name === 'plugins') renderPlugins();
  if (name === 'skills') renderSkills();
  if (name === 'permissions') renderPermissions(user);
  if (name === 'my-data') void dataLibrary.load(true).catch(() => {});
  updateDemoLink();
  if (name === 'workspace') renderWorkspace();
  else syncHomeBackground();
}

function historyTime(updated, currentYear) {
  if (!Number.isFinite(updated) || updated <= 0) return '';
  const date = new Date(updated);
  if (!Number.isFinite(date.getTime())) return '';
  const { year, month, day, hour, minute } = Object.fromEntries(historyDateTime.formatToParts(date)
    .map(({ type, value }) => [type, value]));
  const short = month + '/' + day + ' ' + hour + ':' + minute;
  const full = year + '/' + short;
  return '<time datetime="' + date.toISOString() + '" title="最近活动 · ' + full + '（北京时间）">' +
    (year === currentYear ? short : full) + '</time>';
}

function recent() {
  const list = state.chats.filter(chat => chat.title).slice(0, 12);
  const currentYear = historyDateTime.formatToParts().find(part => part.type === 'year').value;
  $('recent-chats').innerHTML = list.length ? list.map(chat =>
    '<button type="button" data-chat="' + escape(chat.id) + '"' + (chat.id === state.id ? ' aria-current="true"' : '') + '>' +
    '<span class="history-title" title="' + escape(chat.title) + '">' + escape(chat.title) + '</span>' +
    historyTime(chat.updated, currentYear) + '</button>').join('') : '<p>暂无记录</p>';
}

function skillById(id) {
  return state.skills.find(skill => skill.id === id);
}

function pluginById(id) {
  return state.plugins.find(plugin => plugin.id === id);
}

function currentPlugin() {
  const selected = pluginById(current().plugin);
  return selected?.enabled ? selected : state.plugins[0];
}

function selectSkill(id) {
  const skill = skillById(id);
  if (!skill) return;
  current().skill = id;
  persist();
  $('skill-picker').close();
  page('workspace');
  $('question').focus();
}

function selectPlugin(id) {
  const plugin = pluginById(id);
  if (!plugin?.enabled) return;
  current().plugin = id;
  persist();
  $('plugin-picker').close();
  page('workspace');
  $('question').focus();
}

function pluginIcon(plugin) {
  return plugin.id.startsWith('data-analytics@')
    ? '<img class="library-icon" src="/mark.svg" alt="" width="36" height="36">'
    : '<span class="library-icon">' + iconTag('plug') + '</span>';
}

function pluginLinks(plugin) {
  if (!plugin.apps?.length) return '';
  const links = plugin.apps.map(app => {
    if (!app.url) return escape(app.name);
    let href;
    try { href = new URL(app.url); } catch {}
    if (href?.protocol !== 'https:') return escape(app.name);
    return '<a href="' + escape(href.href) + '" target="_blank" rel="noopener noreferrer">' + escape(app.name) + '</a>';
  });
  return '<p class="auth-links">应用授权：' + links.join('、') + '。若已授权，可直接使用。</p>';
}

function renderPlugins() {
  const active = currentPlugin()?.id;
  $('plugin-list').innerHTML = state.plugins.map(plugin => {
    const id = escape(plugin.id);
    return '<article class="library-row">' + pluginIcon(plugin) + '<div class="library-copy"><h3>' + escape(plugin.name) +
      '</h3><p>' + escape(plugin.description) + '</p>' + pluginLinks(plugin) + '</div>' +
      (plugin.enabled
        ? (plugin.id === active ? '<span class="use-state">当前使用</span>' :
          '<button class="outline row-button" type="button" data-use-plugin="' + id + '">用于分析</button>')
        : '<span class="use-state muted">待启用</span>') + '</article>';
  }).join('');
}

function renderPluginPicker() {
  const active = currentPlugin()?.id;
  $('plugin-picker-results').innerHTML = state.plugins.length ?
    state.plugins.map(plugin => '<button class="picker-row" type="button" data-use-plugin="' + escape(plugin.id) + '"' +
      (plugin.enabled ? '' : ' disabled') + '>' + pluginIcon(plugin) + '<span class="picker-copy"><strong>' +
      escape(plugin.name) + '</strong><small>' + escape(plugin.description) + '</small></span>' +
      (plugin.id === active ? '<span class="use-state">当前使用</span>' : iconTag('arrow-right')) + '</button>').join('')
    : '<p class="empty">还没有添加插件。</p>';
}

function renderSkills() {
  $('skill-list').innerHTML = state.skills.length ? state.skills.map(skill => {
    const id = escape(skill.id);
    return '<article class="library-row"><span class="library-icon">' + iconTag('layers') +
      '</span><div class="library-copy"><h3>' + escape(skill.name) + '</h3><p>' + escape(skill.description) +
      '</p></div><div class="library-actions"><button type="button" class="quiet-button" data-edit-skill="' + id +
      '">编辑</button><button class="outline row-button" data-use-skill="' + id + '" type="button">用于分析</button></div></article>';
  }).join('') : '<p class="empty">还没有自建技能。</p>';
}

function renderSkillPicker() {
  $('picker-results').innerHTML = state.skills.length ? state.skills.map(skill =>
    '<button class="picker-row" type="button" data-use-skill="' + escape(skill.id) +
    '"><span class="library-icon">' + iconTag('layers') + '</span><span class="picker-copy"><strong>' +
    escape(skill.name) + '</strong><small>' + escape(skill.description) + '</small></span>' + iconTag('arrow-right') + '</button>').join('')
    : '<p class="empty">还没有自建技能。</p>';
}

function editSkill(id) {
  const skill = id && skillById(id);
  state.editId = skill?.id ?? null;
  $('editor-title').textContent = skill ? '编辑技能' : '新建技能';
  const form = $('skill-form');
  form.reset();
  for (const field of ['name','description','instructions']) form.elements[field].value = skill?.[field] ?? '';
  $('skill-error').textContent = '';
  $('skill-picker').close();
  $('skill-editor').showModal();
}

function useSample() {
  if (!state.sample) return;
  const chat = current();
  chat.sample = true;
  if (!chat.draft) chat.draft = '对比前后各四周，解释整体付费转化率的变化，并按渠道给出证据。';
  persist();
  renderWorkspace();
  $('question').focus();
}

function setSources(chat, ids) {
  if (JSON.stringify(chat.sourceIds ?? []) !== JSON.stringify(ids)) delete chat.reportReference;
  chat.sourceIds = ids;
  persist();
  if (chat === current()) renderInputs();
}

async function useInternalDemo(message) {
  const chat = current();
  if (state.running || state.uploading.has(chat.id)) return;
  try {
    const { samples } = await dataLibrary.load();
    if (chat !== current() || state.page !== 'workspace' || state.running || state.uploading.has(chat.id)) return;
    setSources(chat, samples.map(source => source.id));
    void sendMessage(message);
  } catch (error) { toast(error.message); }
}

function renderInputs() {
  const chat = current();
  const skill = skillById(chat.skill);
  const demo = isEcommerce(chat);
  const brain = chat.mode === 'brain';
  const legacy = !demo && !brain;
  $('home-description').textContent = brain && chat.sourceIds?.length
    ? '已选 ' + chat.sourceIds.length + ' 个数据文件，输入问题开始分析。'
    : personal && brain ? '默认使用全部演示数据，也可以上传你的数据开启分析。'
    : user && brain ? '用内部模拟数据体验或上传你的数据开启分析。'
    : brain ? '问经营指标、分析变化，或生成一份报表。'
    : demo ? '问转化趋势、流量组差异，或直接点图筛选。' : '上传数据，或直接输入你的问题。';
  for (const id of ['choose-plugin', 'composer-divider', 'choose-skill']) $(id).hidden = !legacy;
  $('active-plugin').textContent = currentPlugin()?.name || '选择插件';
  const reference = chat.mode === 'brain' ? chat.reportReference : null;
  const caption = reference ? '引用 ' + reference.title : '';
  $('report-context').hidden = !reference;
  $('report-context-title').textContent = caption;
  $('report-context-title').title = caption;
  const chip = (label, kind, id = '') => '<div class="chip"><span>' + escape(label) +
    '</span><button type="button" data-remove-' + kind + '="' + escape(id) + '" aria-label="移除 ' + escape(label) + '">' + iconTag('x') + '</button></div>';
  const items = [...chat.files, ...pendingAttachments(chat)].map(file => chip(file.name, 'file', file.id));
  for (const id of chat.sourceIds ?? []) {
    const source = dataLibrary?.source(id);
    items.push(chip(source?.name ?? '已选数据', 'source', id));
  }
  if (skill) items.unshift(chip(skill.name, 'skill'));
  if (chat.sample) items.push(chip('内置增长数据', 'sample'));
  $('active-inputs').innerHTML = items.join('');
  $('active-inputs').hidden = !items.length;
  renderQuestionSuggestion();
}
function inline(text) {
  return escape(text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
function formatAnswer(text, allowLocalChart) {
  const blocks = [];
  let fenced = null;
  let bucket = [];
  let lines = text.split(/\r?\n/);
  const flush = () => {
    if (bucket.length) blocks.push('<p>' + bucket.map(inline).join('<br>') + '</p>');
    bucket = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('```')) {
      if (fenced) {
        if (allowLocalChart && fenced.kind === 'studio-chart') {
          const chart = renderChart(fenced.lines.join('\n'));
          blocks.push(chart || '<pre><code>' + escape(fenced.lines.join('\n')) + '</code></pre>');
        } else blocks.push('<pre><code>' + escape(fenced.lines.join('\n')) + '</code></pre>');
        fenced = null;
      } else { flush(); fenced = { kind: line.trim().slice(3), lines: [] }; }
      continue;
    }
    if (fenced) { fenced.lines.push(line); continue; }
    if (!line.trim()) { flush(); continue; }
    const header = /^(#{1,5})\s+(.*)$/.exec(line);
    if (header) {
      flush();
      const size = Math.min(4, header[1].length + 1);
      blocks.push('<h' + size + '>' + inline(header[2]) + '</h' + size + '>');
      continue;
    }
    const listStart = /^\s*(-|\*|\d+[.)])\s+(.*)$/;
    const item = listStart.exec(line);
    if (item) {
      flush();
      const tag = /^\d/.test(item[1]) ? 'ol' : 'ul';
      const entries = [item[2]];
      while (i + 1 < lines.length) {
        const next = listStart.exec(lines[i + 1]);
        if (!next || (/^\d/.test(next[1]) ? 'ol' : 'ul') !== tag) break;
        entries.push(next[2]); i++;
      }
      blocks.push('<' + tag + '>' + entries.map(value => '<li>' + inline(value) + '</li>').join('') + '</' + tag + '>');
      continue;
    }
    if (/^\s*\|/.test(line) && /^\s*\|\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      flush();
      const cells = (value, tag) => value.trim().replace(/^\||\|$/g, '').split('|').map(item => '<' + tag + '>' +
        inline(item.trim()) + '</' + tag + '>').join('');
      const columns = cells(line, 'th');
      i++;
      const rows = [];
      while (/^\s*\|/.test(lines[i + 1] ?? '')) { rows.push('<tr>' + cells(lines[++i], 'td') + '</tr>'); }
      blocks.push('<div class="table-scroll"><table><thead><tr>' + columns + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>');
      continue;
    }
    bucket.push(line);
  }
  if (fenced) blocks.push('<pre><code>' + escape(fenced.lines.join('\n')) + '</code></pre>');
  flush();
  return blocks.join('');
}
function renderChart(source) {
  try {
    const { title, labels, series, unit } = JSON.parse(source);
    if (!Array.isArray(labels) || !labels.length || labels.length > 12 || !Array.isArray(series) || !series.length || series.length > 3 ||
      labels.some(value => typeof value !== 'string' || value.length > 90) || series.some(item => !Array.isArray(item.values) ||
        item.values.length !== labels.length || item.values.some(value => typeof value !== 'number' || !Number.isFinite(value)))) return null;
    const values = series.flatMap(item => item.values);
    const min = Math.min(0, ...values);
    const max = Math.max(0, ...values);
    const span = max - min || 1;
    const baseline = -min / span * 100;
    return '<section class="result-chart"><h4>' + escape(title || '数据图表') + '</h4>' + series.map(item => {
      const rows = labels.map((label, i) => {
        const value = item.values[i];
        const width = Math.abs(value) / span * 100;
        const left = value < 0 ? baseline - width : baseline;
        return '<div class="chart-row"><span>' + escape(label) +
          '</span><div class="chart-track" aria-hidden="true"><i style="left:' + left + '%;width:' + width +
          '%"></i><b style="left:' + Math.min(baseline, 99.8) + '%"></b></div><span>' +
          escape(number.format(value) + (unit ?? '')) + '</span></div>';
      });
      return (series.length > 1 && item.name ? '<p>' + escape(item.name) + '</p>' : '') + rows.join('');
    }).join('') + '</section>';
  } catch { return null; }
}
function isReport(file) {
  return /\.html$/i.test(file?.name ?? '');
}

function reportFiles(chat) {
  const reports = new Map();
  for (const message of chat.messages) {
    for (const report of (message.files ?? []).filter(isReport).reverse()) {
      reports.delete(report.name);
      reports.set(report.name, report);
    }
  }
  return [...reports.values()].reverse();
}


// Run the workbench's reviewed controls only for the exact report registered here.
// Ordinary files remain in the existing sandboxed preview iframe.
const builtInReportKey = 'd942584f-8549-4d0d-8df9-99cfec7df85d/shopping-operating-panel.html';
const builtInReportSha256 = 'a3ad43b587a10045091f0f3f92da74f084d3e68aa6290778af14c92800b744e6';
let interactiveReportKey;
let interactiveReportHost;

function viewInteractiveReport(fileKey, frame) {
  if (fileKey === interactiveReportKey) return;
  interactiveReportKey = fileKey;
  interactiveReportHost?.remove();
  interactiveReportHost = undefined;
  frame.style.removeProperty('display');
  if (fileKey !== builtInReportKey || !globalThis.crypto?.subtle) return;

  void mountBuiltInReport(fileKey, frame).catch((error) => {
    console.warn('Interactive report could not be loaded. Showing its static preview.', error);
  });
}

async function mountBuiltInReport(fileKey, frame) {
  const response = await fetch('/api/artifacts/' + builtInReportKey, { cache: 'no-store' });
  if (!response.ok) throw new Error('Report file unavailable');
  const content = await response.arrayBuffer();
  const checksum = await globalThis.crypto.subtle.digest('SHA-256', content);
  const hex = Array.from(new Uint8Array(checksum), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== builtInReportSha256) throw new Error('Report file differs from its registered version');
  if (interactiveReportKey !== fileKey) return;

  const parsed = new DOMParser().parseFromString(new TextDecoder().decode(content), 'text/html');
  const article = parsed.querySelector('article[data-shopping-report]');
  const approvedStyle = parsed.head.querySelector('style');
  if (!article || !approvedStyle) throw new Error('Report body or styles missing');

  const host = document.createElement('div');
  host.id = 'interactive-report-preview';
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', '交互式报表预览');
  host.style.cssText = 'width:100%;height:100%;min-width:0;overflow:auto;overscroll-behavior:contain';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = approvedStyle.textContent.replace(':root', ':host');
  shadow.append(style, document.importNode(article, true));
  initializeShoppingReport(shadow);
  frame.style.display = 'none';
  frame.after(host);
  interactiveReportHost = host;
}

function initializeShoppingReport(root) {
  const report = root.querySelector("[data-shopping-report]");
  if (!report || report.hasAttribute("data-interactive")) return;
  const monthMarks = [...report.querySelectorAll("[data-chart-month]")];
  const monthRows = [...report.querySelectorAll(".monthly-detail tbody tr")];
  const monthReading = report.querySelector("[data-month-reading]");
  const resetMonth = report.querySelector("[data-reset-month]");
  const defaultMonth = 11;
  let pinnedMonth = null;

  function showMonth(month) {
    const [label, sessions, purchases, rate] = [...monthRows[month - 1].cells].map((cell) => cell.textContent.trim());
    monthReading.textContent = sessions === "—"
      ? `${label} · 无记录`
      : `${label} · ${sessions} 次会话 · ${purchases} 次购买 · ${rate} 转化`;
    for (const mark of monthMarks) {
      const current = Number(mark.dataset.chartMonth);
      mark.classList.toggle("active-month", current === month);
      mark.setAttribute("aria-pressed", String(current === pinnedMonth));
    }
    for (const [index, row] of monthRows.entries()) row.classList.toggle("active-month-row", index === month - 1);
  }

  function pinMonth(month) {
    const previous = pinnedMonth;
    pinnedMonth = previous === month ? null : month;
    resetMonth.hidden = pinnedMonth === null;
    showMonth(pinnedMonth ?? defaultMonth);
  }

  for (const plot of report.querySelectorAll(".plot svg")) {
    plot.setAttribute("role", "group");
    const marks = [...plot.querySelectorAll("[data-chart-month]")];
    for (const [index, mark] of marks.entries()) {
      const month = index + 1;
      mark.setAttribute("role", "button");
      mark.setAttribute("tabindex", month === defaultMonth ? "0" : "-1");
      mark.setAttribute("aria-label", `${month} 月`);
      mark.addEventListener("pointerenter", () => showMonth(month));
      mark.addEventListener("focus", () => showMonth(month));
      mark.addEventListener("click", () => pinMonth(month));
      mark.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          pinMonth(month);
          return;
        }
        const positions = { ArrowLeft: Math.max(0, index - 1), ArrowRight: Math.min(marks.length - 1, index + 1), Home: 0, End: marks.length - 1 };
        if (!Object.hasOwn(positions, event.key)) return;
        event.preventDefault();
        const next = marks[positions[event.key]];
        marks.find((item) => item.getAttribute("tabindex") === "0")?.setAttribute("tabindex", "-1");
        next.setAttribute("tabindex", "0");
        next.focus();
      });
    }
    plot.addEventListener("pointerleave", () => showMonth(pinnedMonth ?? defaultMonth));
  }
  resetMonth.addEventListener("click", () => {
    pinMonth(pinnedMonth);
    const firstPlot = report.querySelector(".plot");
    firstPlot.querySelector("[tabindex='0']").setAttribute("tabindex", "-1");
    const initialMark = firstPlot.querySelector(`[data-chart-month="${defaultMonth}"]`);
    initialMark.setAttribute("tabindex", "0");
    initialMark.focus();
  });

  const trafficBody = report.querySelector(".priority tbody");
  const priorityRows = [...trafficBody.rows];
  const sort = report.querySelector("[data-traffic-sort]");
  const groupRows = new Map([...report.querySelectorAll(".traffic-detail tbody tr")].map((row) => [
    row.querySelector("[data-traffic-group]").dataset.trafficGroup, row,
  ]));
  const groupPanel = report.querySelector("[data-group-panel]");
  const groupTitle = report.querySelector("[data-group-title]");
  const groupReading = report.querySelector("[data-group-reading]");
  const groupParts = report.querySelector("[data-group-parts]");
  let lastGroupButton;
  const contribution = (row) => Number(row.dataset.net);
  const ranking = {
    largest: (a, b) => contribution(b) - contribution(a),
    smallest: (a, b) => contribution(a) - contribution(b),
    absolute: (a, b) => Math.abs(contribution(b)) - Math.abs(contribution(a)),
  };
  sort.addEventListener("change", () => {
    const comparator = ranking[sort.value];
    trafficBody.append(...(comparator ? [...priorityRows].sort(comparator) : priorityRows));
  });

  function openGroup(button) {
    const group = button.dataset.trafficGroup;
    const [, may, november, within, mix, oneMonth, net] = groupRows.get(group).cells;
    const summarize = (cell) => cell.textContent.trim().replace(/\s+/g, " ");
    lastGroupButton?.setAttribute("aria-expanded", "false");
    lastGroupButton = button;
    button.setAttribute("aria-expanded", "true");
    groupTitle.textContent = `流量组 ${group}`;
    groupReading.textContent = `5 月 ${summarize(may)}　/　11 月 ${summarize(november)}`;
    const labels = ["组内转化率", "共有组占比", "单月出现", "净贡献"];
    for (const [index, cell] of [within, mix, oneMonth, net].entries()) {
      const value = cell.textContent.trim();
      groupParts.children[index].children[0].textContent = labels[index];
      groupParts.children[index].children[1].textContent = value === "—" ? "—" : `${value} pp`;
    }
    groupPanel.hidden = false;
    groupTitle.focus();
    groupPanel.scrollIntoView({ block: "nearest" });
  }

  for (const button of report.querySelectorAll("[data-traffic-group]")) {
    button.addEventListener("click", () => openGroup(button));
  }
  report.querySelector("[data-close-group]").addEventListener("click", () => {
    groupPanel.hidden = true;
    lastGroupButton?.setAttribute("aria-expanded", "false");
    lastGroupButton?.focus();
  });

  showMonth(defaultMonth);
  report.setAttribute("data-interactive", "");
}

const reportTitle = file => displayBrand(file.title || file.name.replace(/\.html$/i, ''));
function previewUrl(session, file) {
  const query = new URLSearchParams();
  if (file.revision) query.set('v', file.revision);
  const edited = state.reportRevisions.get(session + '/' + file.name);
  if (edited) query.set('edit', edited);
  return '/api/preview/' + encodeURIComponent(session) + '/' + encodeURIComponent(file.name) +
    (query.size ? '?' + query.toString() : '');
}

function reportTabs(chat, reports = reportFiles(chat).filter(file => file.mode !== 'inline')) {
  if (Array.isArray(chat.openReports)) return chat.openReports.flatMap(name => reports.filter(report => report.name === name));
  return chat.mode === 'brain' || chat.preview === null ? [] : reports;
}

function reportSelection(chat = current()) {
  const open = chat.reportDockHidden ? [] : reportTabs(chat);
  const linked = state.reportLink;
  const reports = linked ? [linked] : open;
  const file = linked ?? reports.find(report => report.name === chat.preview) ?? reports[0];
  return { linked, reports, file, session: linked?.session ?? chat.id };
}

function editorTab(editor) {
  const title = escape('编辑 · ' + displayBrand(editor.title));
  return '<div class="report-tab native-tab' + (editor.active ? ' active' : '') +
    '"><button type="button" data-show-native="true" aria-pressed="' + editor.active +
    '" aria-controls="native-editor-pane">' + title + '</button>' +
    '<button type="button" class="tab-close" data-close-native="true" aria-label="关闭图表编辑器">' +
    iconTag('x') + '</button></div>';
}

function editButton(file, item, label) {
  return '<button type="button" data-edit-report="' + escape(file.name) + '" data-edit-title="' + escape(item.title) +
    '"' + (Number.isInteger(item.index) ? ' data-edit-index="' + item.index + '"' : '') + '>' + label + '</button>';
}

function renderEditorPane(editor, active, reportExists) {
  $('native-editor-pane').hidden = !active;
  $('native-editor-back').hidden = !active;
  $('native-editor-back').textContent = reportExists ? '返回报表' : '返回对话';
  const message = $('native-editor-message');
  const iframe = $('native-editor-frame');
  message.hidden = !active || Boolean(editor?.loaded);
  if (!message.hidden) {
    if (editor?.error) $('native-editor-status').textContent = editor.error;
    else showLoading($('native-editor-status'), '正在打开图表编辑器…');
  }
  $('native-editor-retry').hidden = !editor?.error;
  iframe.hidden = !editor?.loaded;
}

function renderReport(focusChart) {
  const chat = current();
  const { linked, reports, file, session: sourceSession } = reportSelection(chat);
  const panel = $('report-panel');
  const frame = $('report-frame');
  const preview = $('report-preview');
  const tabs = $('report-tabs');
  const follow = $('report-follow');
  const download = $('report-download');
  const workspace = $('workspace-view');
  $('report-atlas-index').hidden = sourceSession !== atlasSession;
  const editor = state.nativeEditor?.chatId === chat.id && state.nativeEditor.session === sourceSession ? state.nativeEditor : null;
  const editing = Boolean(editor?.active);
  workspace.classList.toggle('with-explore', editing);

  if (isEcommerce(chat) && !linked) {
    renderEditorPane(null, false, false);
    viewInteractiveReport(null, frame);
    preview.hidden = frame.hidden = true;
    frame.removeAttribute('src');
    tabs.hidden = follow.hidden = download.hidden = true;
    panel.classList.remove('has-tabs');
    $('ecommerce-report').hidden = panel.hidden = Boolean(chat.reportClosed);
    $('report-panel-title').textContent = '报表预览';
    syncWorkspaceViews(!chat.reportClosed);
    $('reopen-ecommerce-report').hidden = !chat.reportClosed;
    renderEcommerce();
    return;
  }
  $('ecommerce-report').hidden = true;
  $('reopen-ecommerce-report').hidden = true;
  const hasPanel = Boolean(file || editing);
  $('report-panel-title').textContent = editing ? '图表编辑器' : '报表预览';
  syncWorkspaceViews(hasPanel, editing);
  panel.classList.toggle('has-tabs', hasPanel);
  panel.hidden = tabs.hidden = !hasPanel;
  follow.hidden = editing || !file?.mode || chat.mode !== 'brain';
  download.hidden = editing || !file;
  if (user) download.title = '下载当前报表 HTML';
  preview.hidden = frame.hidden = editing || !file;
  renderEditorPane(editor, editing, Boolean(file));
  viewInteractiveReport(file && !editing ? sourceSession + '/' + file.name : null, frame);
  tabs.innerHTML = reports.map(report => {
    const active = !editing && report.name === file?.name;
    const name = escape(report.name);
    const title = escape(reportTitle(report));
    return '<div class="report-tab' + (active ? ' active' : '') + '"><button type="button" data-preview-file="' + name +
      '" aria-pressed="' + active + '" aria-controls="report-frame">' + title +
      '</button><button type="button" class="tab-close" data-close-report="' + name +
      '" aria-label="关闭 ' + title + '" title="关闭 ' + title + '">' + iconTag('x') + '</button></div>';
  }).join('') + (editor ? editorTab(editor) : '');

  if (!file) {
    frame.removeAttribute('src');
    return;
  }
  frame.title = reportTitle(file);
  frame.setAttribute('sandbox', linked || file.edits?.length ? 'allow-scripts allow-same-origin allow-downloads' : '');
  const url = previewUrl(sourceSession, file);
  const activeUrl = frame.getAttribute('src');
  const targetUrl = url + (Number.isInteger(focusChart) ? '#chart-' + focusChart : '');
  if (!editing && (activeUrl?.split('#')[0] !== url || Number.isInteger(focusChart) && activeUrl !== targetUrl)) {
    if (activeUrl?.split('#')[0] !== url) preview.setAttribute('data-loading', '');
    frame.setAttribute('src', targetUrl);
  }
}

async function startNativeEditor(report, title, index, session = current().id) {
  const chat = current();
  const file = reportFiles(chat).find(item => item.name === report);
  const { linked } = reportSelection(chat);
  const authorized = linked
    ? session === linked.session && report === linked.name
    : session === chat.id && file?.edits?.some((item, position) =>
      index === null ? item.title === title : (item.index ?? position) === index);
  if (!authorized) return;
  showWorkspaceView('report');
  const previous = state.nativeEditor;
  if (previous?.chatId === chat.id && previous.session === session && previous.report === report && previous.title === title && previous.index === index && !previous.error) {
    previous.active = true;
    return renderReport();
  }
  $('native-editor-frame').removeAttribute('src');
  const editor = { chatId: chat.id, session, report, title, index, active: true };
  state.nativeEditor = editor;
  renderReport();
  try {
    const access = await (await api(user ? '/api/report-chart/native' : '/api/explore', { session, report, title, index })).json();
    if (editor !== state.nativeEditor) return;
    if (user) {
      editor.cloudNative = true;
      editor.title = access.title;
      editor.index = access.index;
    }
    editor.syncId = access.syncId;
    editor.engineOrigin = new URL(access.action ?? access.url).origin;
    if (access.action && access.ticket) {
      const form = document.createElement('form');
      form.hidden = true;
      form.method = 'post';
      form.action = access.action;
      form.target = 'native-editor-frame';
      const field = document.createElement('input');
      field.type = 'hidden';
      field.name = 'ticket';
      field.value = access.ticket;
      form.append(field);
      document.body.append(form);
      form.submit();
      form.remove();
    } else if (access.url) $('native-editor-frame').src = access.url;
    else throw new Error('本地编辑会话未能打开。');
    editor.loaded = true;
  } catch (error) { editor.error = error.message; }
  if (editor === state.nativeEditor && editor.chatId === current().id) renderReport();
}

function hideNativeEditor() {
  if (!state.nativeEditor) return;
  state.nativeEditor.active = false;
  renderReport();
  const activeTab = $('report-tabs').querySelector('[aria-pressed="true"]');
  (activeTab ?? $('question')).focus();
}

function closeNativeEditor() {
  state.nativeEditor = null;
  $('native-editor-frame').removeAttribute('src');
  renderReport();
  const activeTab = $('report-tabs').querySelector('[aria-pressed="true"]');
  (activeTab ?? $('question')).focus();
}

function clearReportLink() {
  if (!state.reportLink) return;
  state.reportLink = null;
  const url = new URL(location.href);
  url.searchParams.delete('reportSession');
  url.searchParams.delete('report');
  history.replaceState(null, '', url);
}

async function loadLinkedReport(linked) {
  if (!linked) return;
  const query = new URLSearchParams({ session: linked.session, report: linked.name });
  try {
    const info = await (await api('/api/report-reference?' + query)).json();
    Object.assign(linked, info);
    if (state.page === 'workspace' && reportSelection().linked === linked) renderReport();
  } catch {}
}

function selectReport(name) {
  const chat = current();
  const { linked } = reportSelection(chat);
  if (linked && name === linked.name) {
    if (state.nativeEditor?.chatId === chat.id) state.nativeEditor.active = false;
    showWorkspaceView('report');
    return renderReport();
  }
  clearReportLink();
  if (state.nativeEditor?.chatId === chat.id) {
    if (name) state.nativeEditor.active = false;
    else {
      state.nativeEditor = null;
      $('native-editor-frame').removeAttribute('src');
    }
  }
  const open = reportTabs(chat).map(report => report.name);
  chat.openReports = name ? [...new Set([...open, name])] : [];
  chat.preview = name;
  showWorkspaceView(name ? 'report' : 'chat');
  chat.reportDockHidden = !name;
  persist();
  renderReport();
}

function presentReportUpdate(chat, update, openInline = false) {
  const { session, report, index, revision, mode, reportTitle } = update;
  const reportKey = session + '/' + report;
  if (!openInline || !state.reportRevisions.has(reportKey)) state.reportRevisions.set(reportKey, revision);
  const editor = state.nativeEditor;
  if (editor?.session === session && editor.report === report &&
      (editor.index === index || editor.index === null && editor.title === update.title)) {
    state.nativeEditor = null;
    $('native-editor-frame').removeAttribute('src');
  }
  if (!openInline && mode === 'inline' && session === chat.id) {
    for (const item of chat.messages) {
      const file = item.files?.find(file => file.name === report);
      if (file) file.compact = update.compact ?? file.compact;
    }
  }
  if (mode !== 'split' && !openInline) return;

  const inConversation = mode === 'split' && session === chat.id && reportFiles(chat).some(file => file.name === report);
  if (inConversation) {
    chat.openReports = [...new Set([...reportTabs(chat).map(file => file.name), report])];
    chat.preview = report;
    chat.reportDockHidden = false;
  }
  if (state.id !== chat.id || state.page !== 'workspace') return;
  if (state.nativeEditor?.chatId === chat.id) state.nativeEditor.active = false;
  if (inConversation) {
    clearReportLink();
  } else if (state.reportLink?.session !== session || state.reportLink.name !== report) {
    state.reportLink = { session, name: report, title: reportTitle, mode };
    const url = new URL(location.href);
    url.searchParams.set('reportSession', session);
    url.searchParams.set('report', report);
    history.replaceState(null, '', url);
  }
  showWorkspaceView('report');
  renderReport(index);
}

function closeReport(name) {
  if (reportSelection().linked) return selectReport(null);
  const chat = current();
  const open = reportTabs(chat).map(report => report.name);
  const index = open.indexOf(name);
  chat.openReports = open.filter(item => item !== name);
  if (chat.preview === name || !chat.openReports.includes(chat.preview)) {
    chat.preview = chat.openReports[Math.min(Math.max(index, 0), chat.openReports.length - 1)] ?? null;
  }
  chat.reportDockHidden = !chat.openReports.length;
  persist();
  renderReport();
  const tab = $('report-tabs').querySelector('[aria-pressed="true"]');
  (tab ?? $('question')).focus();
}

function inlineReport(chat, file) {
  const href = escape(previewUrl(chat.id, file));
  const title = escape(reportTitle(file));
  const edit = file.edits?.[0];
  return '<section class="inline-report' + (file.compact ? ' compact' : '') + '"><header><strong>' + title + '</strong>' +
    (edit ? editButton(file, edit, '编辑图表') : '') +
    '</header><div class="watch-frame" data-loading><iframe title="' + title + '" src="' + href +
    '" sandbox="' + (edit ? 'allow-scripts allow-same-origin allow-downloads' : '') +
    '" loading="lazy" referrerpolicy="no-referrer"></iframe><div class="watch-frame-status" role="status">' +
    watchSpinner + '<span>正在加载图表…</span></div></div></section>';
}

function messageWithoutReportLinks(text, files) {
  const names = new Set(files.map(file => file.name));
  if (!names.size) return text;
  return text.split('\n').flatMap(line => {
    const reference = /\[([^\]\n]+)\]\(<?(?:\.\/)?outputs\/([^>\n)]+)>?\)/g;
    let found = false;
    const cleaned = line.replace(reference, (whole, label, name) => {
      if (!names.has(name)) return whole;
      found = true;
      return /^(下载|打开|查看)?\s*$/.test(line.slice(0, line.indexOf(whole)).trim()) &&
        /^(?:[（(][^）)]*[）)])?\s*[。.]?$/.test(line.slice(line.indexOf(whole) + whole.length).trim())
        ? '' : label.replace(/^\s*下载\s*/, '');
    });
    if (found && /^(?:下载|打开|查看)?\s*(?:[（(][^）)]*[）)])?\s*[。.]?$/.test(cleaned.trim())) return [];
    return [cleaned];
  }).join('\n').trim();
}

let renderedChat;
let renderedMessages = [];
function renderMessages(forceScroll = false) {
  const chat = current();
  const scroller = $('chat-scroll');
  const follow = forceScroll || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 85;
  $('messages').hidden = !chat.messages.length;
  $('home').hidden = Boolean(chat.messages.length);
  syncHomeBackground();
  const markup = chat.messages.map((message, index) => {
    const isUser = message.role === 'user';
    const artifacts = message.files ?? [];
    const reports = artifacts.filter(isReport);
    const files = artifacts.filter(file => file.mode !== 'inline').map(file => isReport(file) ?
      '<button class="report-link" type="button" data-preview-file="' + escape(file.name) + '">' + iconTag('bars') +
      escape(reportTitle(file)) + '</button>' :
      '<a href="/api/artifacts/' + encodeURIComponent(chat.id) + '/' + encodeURIComponent(file.name) + '">' +
      iconTag('download') + escape(file.name) + '</a>').join('');
    const chart = reports.filter(file => file.mode === 'inline').map(file => inlineReport(chat, file)).join('');
    const attachmentNames = isUser ? (message.attachmentNames ?? []).map(name =>
      '<span class="sent-attachment">' + iconTag('paperclip') + escape(name) + '</span>').join('') : '';
    const text = isUser ? message.text : displayBrand(messageWithoutReportLinks(message.text, reports));
    const updatedChart = !isUser && message.reportUpdate && !message.pending
      ? '<button class="report-link" type="button" data-open-chart-update="' + index + '">' +
        iconTag('bars') + '查看已更新图卡</button>' : '';
    const download = !isUser && !message.pending && !reports.length && text.trim().length > 100 ?
      '<button class="icon-button" type="button" title="下载 Markdown" aria-label="下载 Markdown" data-export="' + index + '">' + iconTag('download') + '</button>' : '';
    return '<article class="message ' + message.role + '"><span class="sr-only">' + (isUser ? '你' : '书链客Agentic BI') + '</span>' +
      (isUser ? '' : '<img class="reply-icon" src="/mark.svg" width="25" height="25" alt="">') +
      '<div class="message-content"><div class="message-body">' +
      (message.pending || isUser ? '<div class="streaming">' + escape(text) + '</div>' : formatAnswer(text, chat.mode !== 'brain')) + '</div>' +
      (attachmentNames ? '<div class="sent-attachments">' + attachmentNames + '</div>' : '') +
      chart + (message.status ? '<p class="message-status">' + (message.pending ? watchSpinner : '') +
        escape(displayBrand(message.status)) + '</p>' : '') +
      (files || download || updatedChart ? '<div class="message-files">' + files + download + updatedChart + '</div>' : '') + '</div></article>';
  });
  const list = $('messages');
  if (renderedChat !== chat.id || markup.length < renderedMessages.length) {
    list.innerHTML = markup.join('');
    renderedChat = chat.id;
  } else markup.forEach((value, index) => {
    if (value === renderedMessages[index]) return;
    if (list.children[index]) list.children[index].outerHTML = value;
    else list.insertAdjacentHTML('beforeend', value);
  });
  renderedMessages = markup;
  if (follow) scroller.scrollTop = scroller.scrollHeight;
}

function fitQuestion() {
  const input = $('question');
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 148) + 'px';
}

function renderQuestionSuggestion() {
  const chat = current();
  questionSuggestion.hidden = chat.mode !== 'brain' || chat.messages.length > 0 ||
    Boolean($('question').value || state.running || state.reportLink || chat.reportReference) ||
    state.uploading.has(chat.id) || chat.files.length > 0 || chat.sourceIds?.length > 0 || pendingAttachments(chat).length > 0 || composingQuestion;
  if (questionSuggestion.hidden) return;
  const [label, message = label] = questionSuggestions[suggestionIndex];
  $('question-suggestion-label').textContent = label;
  questionSuggestion.dataset.message = message;
  questionSuggestion.title = '点击发送：' + message;
  questionSuggestion.setAttribute('aria-label', '发送建议：' + label);
}

function renderWorkspace() {
  $('page-title').textContent = current().title || names.workspace;
  $('question').value = current().draft ?? '';
  const demo = isEcommerce(current());
  $('workspace-view').classList.toggle('with-ecommerce', demo);
  const brain = current().mode === 'brain';
  $('use-sample').hidden = demo || brain || !state.sample;
  $('ecommerce-starters').hidden = !demo;
  fitQuestion();
  renderInputs();
  renderReport();
  renderMessages(true);
  recent();
  renderRunState();
}

function renderRunState() {
  const active = state.running?.id;
  const uploading = state.uploading.has(state.id);
  $('send').hidden = active === state.id;
  $('send').disabled = Boolean(active) || uploading;
  $('attach').disabled = uploading || active === state.id;
  $('pick-data').disabled = uploading || active === state.id;
  $('library-upload-data').disabled = uploading || active === state.id;
  $('stop').hidden = active !== state.id;
  $('stop').disabled = Boolean(state.running?.stopping);
  const stopLabel = state.running?.phase === 'queue' ? '取消排队' : '停止生成';
  $('stop').setAttribute('aria-label', stopLabel);
  $('stop').title = stopLabel;
  renderQuestionSuggestion();
}

async function waitForChatSlot(chat, ticket, signal, update) {
  let join = true;
  for (;;) {
    signal.throwIfAborted();
    const response = await api('/api/chat/admission', { session: chat.id, ticket, join }, signal);
    const slot = await response.json();
    if (slot.state === 'ready') return;
    update(slot.ahead ? 'AI 排队中，前方还有 ' + slot.ahead + ' 项' : 'AI 排队中，你是下一位');
    join = false;
    await new Promise(resolve => setTimeout(resolve, 1600));
  }
}

async function sendMessage(suggestion = '') {
  if (state.running || state.uploading.has(state.id)) return;
  const chat = current();
  const attachments = pendingAttachments(chat);
  const sourceIds = chat.sourceIds?.length ? [...chat.sourceIds] : undefined;
  const dataNames = sourceIds?.map(id => dataLibrary.source(id)?.name ?? '已选数据') ?? [];
  const inputs = [attachments.length && '附件', sourceIds && '所选数据'].filter(Boolean);
  const message = $('question').value.trim() || suggestion ||
    (inputs.length ? '请概括本轮' + inputs.join('和') + '的内容，并建议先分析哪个问题。' : '');
  if (!message) return $('question').focus();
  const plugin = currentPlugin();
  const demo = isEcommerce(chat);
  const brain = chat.mode === 'brain';
  const turnFilters = demo ? { ...ecommerceState(chat).filters } : null;
  const { file: visibleFile, session: visibleSession } = reportSelection(chat);
  const visibleReport = visibleFile ? { session: visibleSession, name: visibleFile.name } : null;
  const history = chat.messages.filter(item => !item.pending && item.text);
  const assistant = { role: 'assistant', text: '', pending: true, status: attachments.length ? '正在上传附件 0%' : '正在准备分析' };
  const userMessage = { role: 'user', text: message,
    ...(attachments.length || dataNames.length ? { attachmentNames: [...attachments.map(file => file.name), ...dataNames] } : {}) };
  chat.messages.push(userMessage, assistant);
  chat.draft = '';
  chat.title ||= message.slice(0, 28);
  chat.updated = Date.now();
  state.chats.sort((a, b) => b.updated - a.updated);
  const controller = new AbortController();
  const job = { id: chat.id, stopping: false, controller, phase: attachments.length ? 'upload' : 'analysis' };
  state.running = job;
  renderWorkspace();
  persist();
  let receivedDone = false;
  let batch;
  let ticket;
  try {
    const context = history.slice(-8).map(item => ({ role: item.role, text: item.text.slice(0, 1600) }));
    if (attachments.length) {
      batch = await uploadBatch(chat.id, attachments, controller.signal, percentage => {
        assistant.status = percentage === 100 ? '正在读取附件' : '正在上传附件 ' + percentage + '%';
        if (state.id === chat.id && state.page === 'workspace') renderMessages();
      });
    }
    if (user) {
      ticket = crypto.randomUUID();
      job.phase = 'queue';
      renderRunState();
      await waitForChatSlot(chat, ticket, controller.signal, status => {
        assistant.status = status;
        if (state.id === chat.id && state.page === 'workspace') renderMessages();
      });
    }
    job.phase = 'analysis';
    assistant.status = '正在准备分析';
    renderRunState();
    if (state.id === chat.id && state.page === 'workspace') renderMessages();
    const response = await api('/api/chat', { session: chat.id, message, history: context, skill: chat.skill || null,
      sample: chat.sample, plugin: plugin?.id, files: chat.files.map(file => file.id),
      ...(ticket ? { queueTicket: ticket } : {}),
      ...(sourceIds ? { sourceIds } : {}),
      ...(batch ? { attachmentBatch: batch } : {}),
      ...(brain ? { mode: 'brain', reportReference: chat.reportReference ?? null, visibleReport }
        : demo ? { mode: 'ecommerce', filters: turnFilters } : {}) }, controller.signal);
    batch = null;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let pos;
      while ((pos = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, pos);
        buffer = buffer.slice(pos + 1);
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === 'delta') {
          assistant.text += event.text;
          assistant.status = '';
        }
        if (event.type === 'activity') assistant.status = event.text;
        if (event.type === 'done') {
          receivedDone = true;
          if (event.dataKey) userMessage.dataKey = assistant.dataKey = event.dataKey;
          if (event.status === 'completed' && attachments.length) {
            const sentIds = new Set(attachments.map(file => file.id));
            const remaining = pendingAttachments(chat).filter(file => !sentIds.has(file.id));
            if (remaining.length) state.pendingAttachments.set(chat.id, remaining);
            else state.pendingAttachments.delete(chat.id);
          }
          assistant.text = event.status === 'cancelled' ? '' : event.text ?? assistant.text;
          assistant.files = event.files;
          assistant.status = event.status === 'interrupted' ? '已停止分析。' : event.message ?? '';
          if (event.reportUpdate) {
            assistant.reportUpdate = event.reportUpdate;
            presentReportUpdate(chat, event.reportUpdate);
          }
          if (demo && event.chartPlan) {
            const unchanged = JSON.stringify(turnFilters) === JSON.stringify(ecommerceState(chat).filters);
            if (unchanged) {
              chat.ecommerce = { charts: resolveCharts(event.chartPlan.charts), filters: resolveFilters(event.chartPlan.filters) };
              chat.reportClosed = false;
            } else assistant.status = '此回答使用提问时的筛选。右侧保留了你随后修改的范围。';
          }
          const reports = event.files?.filter(isReport) ?? [];
          if (brain && event.layout === 'inline' && reports.length) {
            chat.reportDockHidden = true;
            chat.preview = null;
          } else if (reports.length) {
            if (chat.id === state.id) clearReportLink();
            const added = reports.filter(report => report.mode !== 'inline');
            if (added.length) {
              chat.openReports = [...new Set([...reportTabs(chat).map(report => report.name), ...added.map(report => report.name)])];
              chat.reportDockHidden = false;
              chat.preview = added[0].name;
            }
          }
        }
      }
      if (state.id === chat.id && state.page === 'workspace') renderMessages();
    }
    if (!receivedDone) assistant.status = '连接已中断，请重试。';
  } catch (error) {
    assistant.status = controller.signal.aborted
      ? ({ upload: '已停止上传附件。', queue: '已取消排队。', analysis: '已停止分析。' })[job.phase]
      : error.message;
  } finally {
    if (ticket) void api('/api/chat/admission', { session: chat.id, ticket, cancel: true }).catch(() => {});
    if (batch) void api('/api/attachment-batch', { session: chat.id, discard: batch }).catch(() => {});
    assistant.pending = false;
    state.running = null;
    persist();
    if (user) void saveSnapshot();
    if (state.id === chat.id && state.page === 'workspace') {
      renderInputs();
      renderReport();
      renderMessages();
    }
    renderRunState();
  }
}
function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取「' + file.name + '」。'));
    reader.readAsDataURL(file);
  });
}
async function uploadData(files) {
  const chat = current();
  if (!files.length || state.uploading.has(chat.id) || state.running?.id === chat.id) return;
  const fromConversation = state.page === 'workspace';
  const savedIds = [];
  const errors = [];
  state.uploading.add(chat.id);
  renderRunState();
  showLoading($('library-status'), '正在上传…');
  try {
    for (const file of files) {
      try { savedIds.push((await dataLibrary.upload(file)).id); }
      catch (error) { errors.push(file.name + ' · ' + error.message); }
    }
    await dataLibrary.load(true).catch(error => errors.push(error.message));
    if (savedIds.length && fromConversation) {
      const keep = (chat.sourceIds ?? []).filter(id => !id.startsWith('demo-'));
      setSources(chat, [...new Set([...keep, ...savedIds])]);
      if (chat === current() && state.page === 'workspace') $('question').focus();
    }
    if (errors.length || savedIds.length) {
      const saved = savedIds.length ? '已保存 ' + savedIds.length + ' 个数据文件。' : '';
      toast([saved, ...errors].filter(Boolean).join(' '));
    }
  } finally {
    state.uploading.delete(chat.id);
    renderRunState();
  }
}
async function upload(files) {
  const chat = current();
  if (!files.length || state.uploading.has(chat.id) || state.running?.id === chat.id) return;
  state.uploading.add(chat.id);
  renderRunState();
  try {
    if (state.cloudAttachments) {
      const selected = [...pendingAttachments(chat)];
      let total = selected.reduce((sum, item) => sum + item.file.size, 0);
      const rejected = [];
      for (const file of files) {
        if (selected.length >= attachmentLimit) { rejected.push('每轮最多 10 个附件。'); break; }
        const type = attachmentTypes.find(type => file.name.toLowerCase().endsWith(type));
        if (!type) {
          rejected.push('「' + file.name + '」的格式不支持。');
          continue;
        }
        const limit = attachmentSizeLimit(type);
        if (!file.size || file.size > limit) {
          rejected.push('「' + file.name + '」需为 ' + limit / (1024 * 1024) + ' MB 以内的非空文件。');
          continue;
        }
        if (total + file.size > totalAttachmentBytes) {
          rejected.push('附件合计最多 100 MB。');
          continue;
        }
        selected.push({ id: crypto.randomUUID(), name: file.name, file });
        total += file.size;
      }
      if (selected.length) state.pendingAttachments.set(chat.id, selected);
      if (rejected.length) toast([...new Set(rejected)].join(' '));
      return;
    }
    for (const file of files) {
      if (chat.files.length >= 10) { toast('当前分析最多可添加 10 个文件。'); break; }
      if (!file.size || file.size > 4 * 1024 * 1024) { toast('请选择 4 MB 以内的非空文件。'); continue; }
      try {
        const data = await readFileBase64(file);
        chat.files.push(await (await api('/api/source', { session: chat.id, name: file.name, data })).json());
        toast('已添加 ' + file.name);
      } catch (error) { toast(error.message || '文件读取失败。'); }
    }
  } finally {
    state.uploading.delete(chat.id);
    persist();
    renderInputs();
    renderRunState();
  }
}
function exportMarkdown(index) {
  const message = current().messages[index];
  if (!message?.text) return;
  const url = URL.createObjectURL(new Blob([displayBrand(message.text)], { type: 'text/markdown; charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '书链客Agentic BI - 分析结果.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renderStatus() {
  const account = state.account;
  const ready = account === 'chatgpt' || account === 'apiKey' || account === 'cloudModel';
  const accountLabel = account === 'cloudModel' ? '云端模型已连接' : account === 'chatgpt' ? 'ChatGPT 已连接' : account === 'apiKey' ? 'OpenAI API 已连接' :
    account ? '连接待确认' : '正在连接 ChatGPT';
  $('connection-text').textContent = accountLabel;
  $('connection-dot').classList.toggle('ok', ready);
  $('runtime-details').innerHTML = '<p><strong>' + escape(accountLabel) + '</strong></p>' +
    (account === 'cloudModel' ? '<p>问题和报表在云端处理。</p>' : '<p>文件与自建技能保存在本机。问题及分析所需内容由 ChatGPT 处理。外部服务可能需要单独授权。</p>');
}

async function getStatus() {
  try {
    const status = await (await api('/api/status')).json();
    state.account = status.account;
    state.supersetOnline = status.supersetOnline;
    updatePlugins(status.plugins);
    renderStatus();
  } catch {}
}

function updatePlugins(plugins) {
  if (Array.isArray(plugins)) state.plugins = plugins;
  renderInputs();
  if (state.page === 'plugins') renderPlugins();
  if ($('plugin-picker').open) renderPluginPicker();
}

function openPluginSearch() {
  $('plugin-picker').close();
  const dialog = $('plugin-search');
  if (dialog.open) return;
  state.searchVersion++;
  $('plugin-search-form').reset();
  $('plugin-search-form').querySelector('button').disabled = false;
  $('plugin-search-status').textContent = '';
  $('plugin-search-results').replaceChildren();
  dialog.showModal();
  $('plugin-query').focus();
}

function renderSearch(results) {
  const actions = { install: '安装并添加', add: '添加', added: '已添加' };
  $('plugin-search-results').innerHTML = results.length ? results.map(plugin => {
    const alreadyAdded = state.plugins.some(entry => entry.id === plugin.id);
    const action = alreadyAdded ? 'added' : plugin.action;
    const button = action === 'official'
      ? '<a class="official-link" target="_blank" rel="noopener noreferrer" href="' + officialDirectory + '">前往官方目录</a>'
      : action === 'added' ? '<span class="use-state">已添加</span>'
        : '<button class="outline row-button" type="button" data-install-plugin="' + escape(plugin.id) + '">' + actions[action] + '</button>';
    return '<article class="search-row">' + pluginIcon(plugin) + '<div class="library-copy"><h3>' + escape(plugin.name) +
      '</h3><p>' + escape(plugin.description) + '</p></div>' + button + '</article>';
  }).join('') : '<p class="empty">没有找到匹配的插件。</p>';
}

async function searchPlugins(form) {
  const query = $('plugin-query').value.trim();
  if (!query) return;
  const version = ++state.searchVersion;
  const button = form.querySelector('button');
  button.disabled = true;
  showLoading($('plugin-search-status'), '正在搜索 ChatGPT 插件目录…');
  $('plugin-search-results').replaceChildren();
  try {
    const { results } = await (await api('/api/plugins/search?q=' + encodeURIComponent(query))).json();
    if (version !== state.searchVersion) return;
    $('plugin-search-status').textContent = '';
    renderSearch(results);
  } catch (error) {
    if (version === state.searchVersion) $('plugin-search-status').textContent = error.message;
  } finally {
    if (version === state.searchVersion) button.disabled = false;
  }
}

async function addPlugin(button) {
  const id = button.dataset.installPlugin;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '正在添加…';
  $('plugin-search-status').textContent = '';
  try {
    const { plugins } = await (await api('/api/plugins', { id })).json();
    updatePlugins(plugins);
    const plugin = pluginById(id);
    const notice = plugin?.apps?.length ? '已添加，部分应用可在插件页授权。' : plugin?.enabled ? '插件已添加。' : '已添加，等待 ChatGPT 启用。';
    button.replaceWith(Object.assign(document.createElement('span'), { className: 'use-state', textContent: '已添加' }));
    $('plugin-search-status').textContent = notice;
    if (plugin && !plugin.enabled) {
      setTimeout(async () => {
        try { updatePlugins((await (await api('/api/plugins/refresh', {})).json()).plugins); } catch {}
      }, 3000);
    }
  } catch (error) {
    $('plugin-search-status').textContent = error.message;
    button.disabled = false;
    button.textContent = label;
  }
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { dataset: d } = button;
  if (d.page) page(d.page);
  if (!state.running && d.ecommerceQuestion && isEcommerce(current())) {
    $('question').value = d.ecommerceQuestion;
    sendMessage();
  }
  if (d.chat) { clearReportLink(); state.id = d.chat; persist(); page('workspace'); }
  if (d.close) $(d.close).close();
  if (d.open === 'plugin-search') openPluginSearch();
  if (d.usePlugin) selectPlugin(d.usePlugin);
  if (d.useSkill) selectSkill(d.useSkill);
  if (d.installPlugin) addPlugin(button);
  if (d.editSkill || Object.hasOwn(d, 'newSkill')) editSkill(d.editSkill);
  if (d.removeFile) {
    const chat = current();
    if (state.running?.id === chat.id) return;
    chat.files = chat.files.filter(file => file.id !== d.removeFile);
    const remaining = pendingAttachments(chat).filter(file => file.id !== d.removeFile);
    if (remaining.length) state.pendingAttachments.set(chat.id, remaining);
    else state.pendingAttachments.delete(chat.id);
  }
  if (d.removeSource) {
    const chat = current();
    if (state.running?.id === chat.id) return;
    setSources(chat, chat.sourceIds.filter(id => id !== d.removeSource));
    return;
  }
  if (Object.hasOwn(d, 'removeSample')) current().sample = false;
  if (Object.hasOwn(d, 'removeSkill')) current().skill = '';
  if (Object.keys(d).some(key => key.startsWith('remove'))) { persist(); renderInputs(); }
  if (Object.hasOwn(d, 'export')) exportMarkdown(Number(d.export));
  if (d.previewFile) {
    const tab = button.closest('#report-tabs');
    selectReport(d.previewFile);
    if (tab) $('report-tabs').querySelector('[aria-pressed="true"]')?.focus();
  }
  if (d.closeReport) closeReport(d.closeReport);
  if (d.editReport) {
    startNativeEditor(d.editReport, d.editTitle, Object.hasOwn(d, 'editIndex') ? Number(d.editIndex) : null);
  }
  if (d.showNative && state.nativeEditor?.chatId === current().id) {
    state.nativeEditor.active = true;
    showWorkspaceView('report');
    renderReport();
    $('report-tabs').querySelector('[aria-pressed="true"]')?.focus();
  }
  if (d.closeNative) closeNativeEditor();
});
function giveEditorSyncContext(editor) {
  if (editor?.syncId && editor.engineOrigin) {
    $('native-editor-frame').contentWindow?.postMessage(
      { type: 'yunti-edit-context', syncId: editor.syncId, title: editor.title, acknowledgeSave: true }, editor.engineOrigin,
    );
  }
}

async function syncSavedChart(editor, chartId, preview) {
  if (editor.saving) return;
  editor.saving = true;
  let success = false;
  try {
    const path = editor.cloudNative ? '/api/report-chart/native-save' : '/api/explore/saved';
    const { revision, title } = await (await api(path, { syncId: editor.syncId, chartId, preview })).json();
    state.reportRevisions.set(editor.session + '/' + editor.report, revision);
    if (editor.cloudNative && title) {
      const chat = state.chats.find(item => item.id === editor.session);
      const file = chat && reportFiles(chat).find(item => item.name === editor.report);
      const edit = file?.edits?.find((item, index) => (item.index ?? index) === editor.index);
      if (edit) edit.title = title;
      editor.title = title;
      persist();
    }
    success = true;
    if (state.page === 'workspace') {
      if (state.nativeEditor === editor && editor.active && editor.chatId === current().id) hideNativeEditor();
      else renderReport();
      renderMessages();
    }
    toast('已更新报表中的原图');
  } catch (error) {
    toast(error.message);
  } finally {
    editor.saving = false;
    if (state.nativeEditor === editor) {
      $('native-editor-frame').contentWindow?.postMessage({
        type: 'yunti-chart-save-status', syncId: editor.syncId, success,
      }, editor.engineOrigin);
    }
  }
}

async function downloadReport(body, setBusy) {
  setBusy(true);
  try {
    const response = user && body.session && body.report
      ? await api('/api/artifacts/' + encodeURIComponent(body.session) + '/' + encodeURIComponent(body.report))
      : await api('/api/report-pdf', body);
    const filename = response.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = filename ? decodeURIComponent(filename) : user ? '经营报表.html' : '经营报表.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    toast(error.message);
  } finally {
    setBusy(false);
  }
}

function downloadEditorReport(editor) {
  if (editor.downloading) return;
  const setBusy = busy => {
    editor.downloading = busy;
    if (state.nativeEditor !== editor) return;
    $('native-editor-frame').contentWindow?.postMessage({
      type: 'yunti-report-download-status', syncId: editor.syncId, busy,
    }, editor.engineOrigin);
  };
  void downloadReport(editor.cloudNative ? { session: editor.session, report: editor.report }
    : { syncId: editor.syncId }, setBusy);
}

$('native-editor-frame').addEventListener('load', () => giveEditorSyncContext(state.nativeEditor));
let hoveredReport;
function setHoveredReport(next) {
  if (hoveredReport && hoveredReport !== next) {
    hoveredReport.postMessage({ type: 'yunti-report-end-hover' }, '*');
  }
  hoveredReport = next;
}

async function applyReportLayout(session, report, change) {
  try {
    const { revision } = await (await api('/api/report-layout', { session, report, ...change })).json();
    state.reportRevisions.set(session + '/' + report, revision);
    if (state.page === 'workspace') renderReport();
    toast(change.action === 'remove' ? '已从报表移除，可在页底恢复。'
      : change.action === 'restore' ? '已恢复图卡。' : '已保存图卡顺序。');
  } catch (error) { toast(error.message); }
}

let activeDrill;
async function showDrill(session, report, { index, title, value, groupBy }) {
  const token = { session, report, index, title, value };
  activeDrill = token;
  const dialog = $('drill-dialog');
  $('drill-heading').textContent = '分类明细';
  showLoading($('drill-status'), '正在查询所选分类…');
  $('drill-results').replaceChildren();
  $('drill-download').hidden = true;
  if (!dialog.open) $('drill-options').hidden = true;
  $('drill-dimension').disabled = true;
  if (!dialog.open) dialog.showModal();
  try {
    const detail = await (await api('/api/report-drill', { session, report, index, title, value, groupBy })).json();
    if (activeDrill !== token || !dialog.open) return;
    token.detail = detail;
    $('drill-heading').textContent = detail.label + ' · ' + detail.value;
    $('drill-dimension').replaceChildren(new Option('分类明细', ''), ...detail.dimensions.map(({ name, label }) =>
      new Option('按「' + label + '」拆解', name)));
    $('drill-dimension').value = detail.group?.name ?? '';
    $('drill-options').hidden = !detail.dimensions.length;
    $('drill-status').textContent = detail.group ? '按「' + detail.group.label + '」拆解 · ' + detail.rows.length +
      (detail.limited ? '+ 组，仅显示前 50 组。' : ' 组。') : detail.rows.length
      ? (detail.limited ? '显示前 50 条数据集记录。' : detail.rows.length + ' 条数据集记录。')
      : '当前分类没有记录。';
    if (!detail.rows.length) return;
    const columns = detail.columns.map(column => '<th scope="col">' + escape(column.label) + '</th>').join('');
    const rows = detail.rows.map(row => '<tr>' + detail.columns.map(column =>
      '<td>' + escape(row[column.name] ?? '—') + '</td>').join('') + '</tr>').join('');
    $('drill-results').innerHTML = '<table><thead><tr>' + columns + '</tr></thead><tbody>' + rows + '</tbody></table>';
    $('drill-download').hidden = false;
  } catch (error) {
    if (activeDrill === token && dialog.open) $('drill-status').textContent = error.message;
  } finally {
    if (activeDrill === token) $('drill-dimension').disabled = false;
  }
}

$('drill-dimension').addEventListener('change', event => {
  if (activeDrill) void showDrill(activeDrill.session, activeDrill.report, {
    ...activeDrill, groupBy: event.currentTarget.value,
  });
});

$('drill-download').addEventListener('click', () => {
  const detail = activeDrill?.detail;
  if (!detail) return;
  const csvCell = value => {
    const text = String(value ?? '');
    const cell = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(text) ? "'" + text : text;
    return '"' + cell.replaceAll('"', '""') + '"';
  };
  const rows = [detail.columns.map(column => column.label), ...detail.rows.map(row =>
    detail.columns.map(column => row[column.name]))];
  const url = URL.createObjectURL(new Blob(['\ufeff', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '图表分类明细.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

document.addEventListener('pointerover', () => setHoveredReport(null));
window.addEventListener('message', event => {
  const editor = state.nativeEditor;
  const edit = event.data;
  if (edit?.type === 'yunti-report-hover' && ['null', location.origin].includes(event.origin)) {
    const frames = document.querySelectorAll('#report-frame, .inline-report iframe');
    if ([...frames].some(frame => frame.contentWindow === event.source)) setHoveredReport(event.source);
    return;
  }
  if (event.source === $('native-editor-frame').contentWindow && editor?.engineOrigin &&
      event.origin === editor.engineOrigin) {
    if (edit?.type === 'yunti-edit-ready') giveEditorSyncContext(editor);
    if (edit?.type === 'yunti-chart-saved' && edit.syncId === editor.syncId &&
        Number.isSafeInteger(edit.chartId) && edit.chartId > 0) syncSavedChart(editor, edit.chartId, edit.preview);
    if (edit?.type === 'yunti-chart-save-failed' && edit.syncId === editor.syncId) {
      toast('图表保存失败，请检查图表配置或权限后重试。');
    }
    if (edit?.type === 'yunti-report-download' && edit.syncId === editor.syncId && editor.active &&
        state.page === 'workspace') downloadEditorReport(editor);
    return;
  }
  const frame = $('report-frame');
  if (event.source !== frame.contentWindow || !['null', location.origin].includes(event.origin) || frame.hidden ||
      $('report-panel').hidden || state.page !== 'workspace' ||
      !Number.isInteger(edit?.index) || edit.index < 0 || edit.index >= 6) return;
  const [,,route, source, file] = new URL(frame.src).pathname.split('/');
  if (route !== 'preview' || !source || !file) return;
  const session = decodeURIComponent(source);
  const report = decodeURIComponent(file);
  if (edit.type === 'yunti-report-layout' && ['move', 'remove', 'restore'].includes(edit.action) &&
      typeof edit.revision === 'string' && edit.revision.length <= 36) {
    return void applyReportLayout(session, report, edit);
  }
  if (typeof edit.title !== 'string' || !edit.title.length || edit.title.length > 96) return;
  if (edit.type === 'yunti-report-drill' && ['string', 'number', 'boolean'].includes(typeof edit.value) &&
      String(edit.value).length <= 180) return void showDrill(session, report, edit);
  if (edit.type === 'yunti-report-edit') startNativeEditor(report, edit.title, edit.index, session);
});

$('report-download').addEventListener('click', event => {
  const button = event.currentTarget;
  const { file: report, session } = reportSelection();
  if (!report || button.disabled) return;
  void downloadReport({ session, report: report.name }, busy => {
    button.disabled = busy;
    button.textContent = busy ? '下载中…' : '下载';
  });
});

$('native-editor-back').addEventListener('click', hideNativeEditor);
$('native-editor-retry').addEventListener('click', () => {
  const editor = state.nativeEditor;
  if (editor?.active) startNativeEditor(editor.report, editor.title, editor.index, editor.session);
});
$('messages').addEventListener('click', event => {
  const button = event.target.closest('[data-open-chart-update]');
  if (!button) return;
  const chat = current();
  const update = chat.messages[Number(button.dataset.openChartUpdate)]?.reportUpdate;
  if (update) presentReportUpdate(chat, update, true);
});
$('report-follow').addEventListener('click', () => {
  const chat = current();
  const { file: report, session } = reportSelection(chat);
  if (!report?.mode || chat.mode !== 'brain') return;
  chat.reportReference = { session, name: report.name, title: reportTitle(report) };
  persist();
  showWorkspaceView('chat');
  renderInputs();
  $('question').focus();
});
$('remove-report-context').addEventListener('click', () => {
  delete current().reportReference;
  persist();
  renderInputs();
  $('question').focus();
});
$('reopen-ecommerce-report').addEventListener('click', () => {
  current().reportClosed = false;
  persist();
  renderReport();
});
$('close-report').addEventListener('click', () => {
  if (isEcommerce(current()) && !state.reportLink) {
    current().reportClosed = true;
    persist();
    renderReport();
    $('reopen-ecommerce-report').focus();
    return;
  }
  selectReport(null);
  const links = $('messages').querySelectorAll('[data-preview-file]');
  (links[links.length - 1] ?? $('question')).focus();
});
function startNewAnalysis() {
  clearReportLink();
  state.nativeEditor = null;
  $('native-editor-frame').removeAttribute('src');
  const chat = current();
  if (chat.mode !== 'brain' || chat.messages.length || chat.draft || chat.files.length || chat.sourceIds?.length ||
      pendingAttachments(chat).length || state.uploading.has(chat.id) || chat.reportReference || chat.openReports?.length) {
    addChat({ mode: 'brain' });
  }
  page('workspace');
  $('question').focus();
}
$('new-chat').addEventListener('click', startNewAnalysis);
$('brand-new-chat').addEventListener('click', startNewAnalysis);
const chatHistory = $('chat-history');
function dismissChatHistory(event) {
  if (chatHistory.open && !chatHistory.contains(event.target)) chatHistory.open = false;
}
document.addEventListener('pointerdown', dismissChatHistory, true);
document.addEventListener('focusin', dismissChatHistory);
window.addEventListener('blur', () => { chatHistory.open = false; });
chatHistory.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !chatHistory.open) return;
  chatHistory.open = false;
  chatHistory.querySelector('summary').focus();
  event.preventDefault();
});
$('toggle-menu').addEventListener('click', () => {
  if (mobileNavigation.matches) {
    const open = !$('sidebar').classList.contains('open');
    toggleNavigation(open);
    if (open) $('sidebar').querySelector('[aria-current="page"]')?.focus();
    return;
  }
  navigationCollapsed = !navigationCollapsed;
  try { localStorage.setItem(navigationKey, navigationCollapsed ? '1' : '0'); } catch {}
  toggleNavigation(false);
});
mobileNavigation.addEventListener('change', () => toggleNavigation(false));
function closeNavigationDrawer() {
  toggleNavigation(false);
  $('toggle-menu').focus();
}
$('nav-backdrop').addEventListener('click', closeNavigationDrawer);
$('close-navigation').addEventListener('click', closeNavigationDrawer);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('sidebar').classList.contains('open')) {
    closeNavigationDrawer();
  }
});
$('show-conversation').addEventListener('click', () => showWorkspaceView('chat'));
$('show-report').addEventListener('click', () => showWorkspaceView('report'));
$('use-sample').addEventListener('click', useSample);
$('choose-plugin').addEventListener('click', () => {
  renderPluginPicker();
  $('plugin-picker').showModal();
});
$('choose-skill').addEventListener('click', () => {
  renderSkillPicker();
  $('skill-picker').showModal();
});
$('plugin-search-form').addEventListener('submit', event => {
  event.preventDefault();
  searchPlugins(event.currentTarget);
});
$('create-skill').addEventListener('click', () => editSkill());
$('skill-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    const skill = await (await api('/api/skills', { ...payload, id: state.editId })).json();
    const previous = state.skills.findIndex(item => item.id === skill.id);
    if (previous >= 0) state.skills[previous] = skill;
    else state.skills.unshift(skill);
    $('skill-editor').close();
    if (state.page === 'workspace') selectSkill(skill.id);
    else renderSkills();
    toast('技能已保存。');
  } catch (error) { $('skill-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('attach').addEventListener('click', () => $('file-input').click());
$('library-upload-data').addEventListener('click', () => $('data-file-input').click());
$('picker-upload-data').addEventListener('click', () => {
  $('data-picker').close();
  $('data-file-input').click();
});
$('pick-data').addEventListener('click', () => void dataLibrary.openPicker());
$('file-input').addEventListener('change', event => { upload([...event.target.files]); event.target.value = ''; });
$('data-file-input').addEventListener('change', event => { void uploadData([...event.target.files]); event.target.value = ''; });
$('question').addEventListener('paste', event => {
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const files = [...clipboard.files];
  if (!files.length) {
    for (const item of clipboard.items) {
      const file = item.kind === 'file' && item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (!files.length) return;
  event.preventDefault();
  if ($('attach').disabled) {
    toast('当前对话正在处理，请稍后粘贴附件。');
    return;
  }
  void upload(files.map(file => {
    const extension = /^image\/(png|jpeg|webp)$/.exec(file.type)?.[1];
    return extension && !/\.[^.]+$/.test(file.name)
      ? new File([file], '粘贴的图片.' + extension, { type: file.type, lastModified: file.lastModified })
      : file;
  }));
});
$('question').addEventListener('input', () => {
  current().draft = $('question').value;
  fitQuestion();
  renderQuestionSuggestion();
  persist();
});
$('question').addEventListener('compositionstart', () => {
  composingQuestion = true;
  renderQuestionSuggestion();
});
$('question').addEventListener('compositionend', () => {
  composingQuestion = false;
  renderQuestionSuggestion();
});
$('question').addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || composingQuestion || event.keyCode === 229) return;
  event.preventDefault();
  if (!$('send').disabled) event.currentTarget.form.requestSubmit($('send'));
});
$('composer').addEventListener('submit', event => {
  event.preventDefault();
  if (event.submitter === questionSuggestion) {
    if (questionSuggestion.hidden) return;
    if (user) void useInternalDemo(questionSuggestion.dataset.message);
    else void sendMessage(questionSuggestion.dataset.message);
    $('question').focus();
  } else void sendMessage();
});
setInterval(() => {
  if (document.hidden || state.page !== 'workspace' || questionSuggestion.hidden ||
      questionSuggestion.matches(':hover, :focus')) return;
  suggestionIndex = (suggestionIndex + 1) % questionSuggestions.length;
  renderQuestionSuggestion();
}, 4000);
$('stop').addEventListener('click', () => {
  if (!state.running) return;
  state.running.stopping = true;
  renderRunState();
  state.running.controller.abort();
});
$('connection-info').addEventListener('click', () => { renderStatus(); $('status-dialog').showModal(); getStatus(); });
const accountLogin = $('account-login');
const accountLogout = $('account-logout');
function updateLoginLink() {
  accountLogin.href = '/login?' + new URLSearchParams({ next: location.pathname + location.search + location.hash });
}
function clearAccountHistory() {
  clearTimeout(snapshotTimer);
  pendingSnapshot = null;
}
function signOutLocally() {
  clearAccountHistory();
  document.body.hidden = true;
  goToLogin();
}
async function refreshSession() {
  try {
    const response = await fetch('/api/auth/session', { cache: 'no-store' });
    if (!response.ok) return;
    const session = await response.json();
    if (user && (session.user?.id !== user.id || session.user?.revision !== user.revision)) signOutLocally();
  } catch {}
}
accountLogin.hidden = auth.authenticated || auth.guest || Boolean(user);
accountLogout.hidden = !auth.authenticated || Boolean(auth.guest);
$('my-data-nav').hidden = !user;
$('pick-data').hidden = !user;
if (state.cloudAttachments) {
  $('file-input').accept = attachmentTypes.join(',');
  $('attach').title = '可将截图、表格或文本文件粘贴到输入框。' + attachmentHelp;
}
if (user) {
  void dataLibrary.load().catch(() => {});
}
$('permissions-nav').hidden = user?.role !== 'admin';
document.querySelector('[data-page="dashboard"]').hidden = !dashboardSections.length;
$('account-settings').hidden = !user;
$('account-display').textContent = user?.name ?? '';
$('account-settings').addEventListener('click', () => page('permissions'));
accountLogout.addEventListener('submit', () => {
  if (!user) return;
  clearAccountHistory();
  document.body.hidden = true;
});
updateLoginLink();
window.addEventListener('hashchange', updateLoginLink);
if (user) {
  window.addEventListener('pageshow', refreshSession);
  window.addEventListener('focus', refreshSession);
  if (!hasAtlas && state.reportLink?.session === atlasSession) clearReportLink();
}
window.addEventListener('hashchange', () => page(location.hash.slice(1) || 'workspace'));
page(location.hash.slice(1) || 'workspace');
finishStartup();
void loadLinkedReport(state.reportLink);
getStatus();
const checkStatus = setInterval(async () => {
  await getStatus();
  if (state.account && state.supersetOnline) clearInterval(checkStatus);
}, 2600);
try {
  const data = await (await api('/api/bootstrap')).json();
  state.skills = data.skills;
  state.sample = data.sample;
  for (const chat of state.chats) {
    if (chat.skill && !skillById(chat.skill)) chat.skill = '';
  }
  updatePlugins(data.plugins);
  if (state.page === 'workspace') renderWorkspace();
  if (state.page === 'skills') renderSkills();
} catch (error) { toast(error.message); }
