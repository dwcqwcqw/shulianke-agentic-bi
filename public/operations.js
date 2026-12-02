import { showLoading } from './watch-spinner.js';

const booklnSource = null;

const views = {
  overview: {
    title: '经营总览', icon: 'overview',
    notes: [
      '经营日期按各事件发生的自然日统计。转化明细追踪这些自然日新增的企微用户后续何时首购。',
      '出库日期选取能关联到书码的模拟出库批次，从出库日起跟踪扫码、加企微和首次 AI 回复。',
      '转化率按同一批用户计算。经营日期统计当天完成的转化，出库日期统计观察期内完成的转化。',
      'AI 净收入＝实付 − 退款。单粉产值＝平台分成 ÷ 新增企微用户数。',
      '演示数据中 Token 成本为 AI 收入的 2%，扣除 Token 后的毛利率为 98%。',
      '来源商品与年级明细展示已标注商品、年级和学科的记录。',
    ],
  },
  channels: {
    title: '渠道导粉', icon: 'layers',
    source: booklnSource,
    notes: [
      '渠道按书链接书应用统计。同一用户可活跃于多个渠道。',
      'AI 项目导粉按确认新增的企微用户去重，以首次确认添加日期和来源渠道归属。',
      '画像统计同批新增用户的年级、地域和学科，仅展示已记录的维度。',
    ],
  },
  payment: {
    title: '支付与 LTV', icon: 'wallet',
    guide: '从用户进入企微当天起，看每次购买、跨商品购买和累计价值。',
    notes: [
      '归因日期、来源商品等条件用于选人。观察周期从用户进入企微当天起算。',
      '单粉 LTV＝观察期累计平台分成 ÷ 新增企微用户数。净支付口径扣除观察期内已入账的退款。',
      '多次购买指至少成功支付两笔。跨商品购买指至少购买两种不同商品。',
      '生命周期曲线展示已观察到的价值。各节点只统计已满对应天数的用户。',
    ],
  },
  settlement: {
    title: '分成与结算', icon: 'receipt',
    guide: '按自然日核对商品收入、商家导粉和结算，并查看月、季、年损益。',
    notes: [
      '书链客负责销售转化。图书、在线课程和学习 App 订阅按实际收款及退款入账的自然日归属。',
      '书链和书链通按确认新增企微的自然日与对应年级单价结算，合作商家分得结算额的 50%。',
      '书链客的年度人员和机器成本为 1,000 万元，书链和书链通的年度销售人工成本分别为 500 万和 200 万元，按报表覆盖的自然日分摊。演示中的 Token 成本按在线课程及 App 净收入的 2% 计算。',
      '在顶部「自然日」中选日期范围、季度或年度。事业部选全部时显示公司合并损益。选择书链客时查看转化收入和书链客损益。年度成本按自然日和对应商家均摊。',
      '年级联动导粉量、结算单价、收入和损益。商品类型联动销售和对应损益，结算及成本按模拟销售权重分摊。结算状态用于导粉结算和付款。',
      '演示结算覆盖 2025 全年及 2026 年截至样本末日的账期。统计天数用于识别不完整账期。',
    ],
  },
};

export function operationsRoute(path) {
  if (path === 'dashboard') return 'overview';
  const match = /^dashboard\/([^/]+)$/.exec(path);
  if (match && ['traffic', 'funnel'].includes(match[1])) return 'channels';
  return match && Object.hasOwn(views, match[1]) ? match[1] : '';
}

export function operationsNavigationSections(user) {
  return !user || user.role === 'personal' ? Object.keys(views) : user.sections;
}

export function createOperationsPanel(host, nav, iconTag, user, api) {
  const iframe = host.querySelector('iframe');
  const preview = iframe.parentElement;
  const title = host.querySelector('h2');
  const guidance = host.querySelector('.ops-guidance');
  const notes = host.querySelector('.ops-note-popup ul');
  const scoped = host.querySelector('.ops-scoped');
  const note = host.querySelector('.ops-note');
  const allowed = operationsNavigationSections(user);
  const demo = user?.role === 'personal';
  const restricted = user && user.role !== 'admin';

  nav.innerHTML = Object.entries(views).filter(([key]) => allowed.includes(key)).map(([key, view]) =>
    '<a href="#dashboard/' + key + '" title="' + view.title + '" aria-label="' + view.title +
    '" data-ops-tab="' + key + '">' + iconTag(view.icon) +
    '<span class="navigation-label">' + view.title + '</span></a>',
  ).join('');
  nav.hidden = nav.childElementCount === 0;

  let currentSection = '';
  return function render(section) {
    for (const tab of nav.querySelectorAll('[data-ops-tab]')) {
      if (tab.dataset.opsTab === section) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (!section || section === currentSection) return;
    currentSection = section;
    const view = views[section];
    const active = allowed.includes(section);
    preview.hidden = Boolean(restricted) || !active;
    scoped.hidden = !restricted;
    note.hidden = Boolean(restricted);
    const heading = restricted && !demo && section === 'settlement' ? '商家分成' : view.title;
    title.textContent = heading + '（演示数据）';
    if (demo) {
      guidance.hidden = true;
      void previewPanel(scoped, section, api);
      return;
    }
    if (restricted) {
      const guides = {
        overview: '按授权商家查看图书转化路径及全渠道经营数据。',
        channels: '按来源场景、来源商品或日期查看获授权商家的导粉表现。',
        payment: '统计所选归因日期新增的企微用户及其累计购买表现。',
        settlement: '查看归属于授权商家的支付、退款、净支付和商家分成。',
      };
      guidance.textContent = guides[section];
      guidance.hidden = false;
      if (active) scopedPanel(scoped, section, user, api);
      else scoped.replaceChildren(makeNode('p', '此账号暂无此模块权限。'));
      return;
    }
    guidance.textContent = view.guide ?? '';
    guidance.hidden = !view.guide;
    const noteItems = view.notes.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    });
    if (view.source) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = view.source;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = '查看书链整体数据看板';
      item.append(link);
      noteItems.push(item);
    }
    notes.replaceChildren(...noteItems);
    iframe.title = view.title + '交互报表';
    preview.setAttribute('data-loading', '');
    iframe.src = '/operations/' + section + '?embedded=1';
  };
}

function makeNode(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function metricSummary(data) {
  const format = value => value == null ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const cards = makeNode('div');
  cards.className = 'ops-metric-cards';
  const indicators = data.bookFunnel ?? data.metrics.map(metric => ({
    label: metric.label, count: data.summary[metric.id],
  }));
  for (const metric of indicators) {
    const card = makeNode('div');
    card.append(makeNode('span', metric.label), makeNode('strong', format(metric.count)));
    cards.append(card);
  }
  if (!data.rows.length) return [cards, makeNode('p', '所选日期范围没有数据。')];
  const table = makeNode('table');
  table.className = 'access-table';
  const head = table.createTHead().insertRow();
  for (const title of [data.group, ...data.metrics.map(metric => metric.label)]) {
    const cell = makeNode('th', title);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of data.rows) {
    const tr = body.insertRow();
    for (const value of [row.label, ...data.metrics.map(metric => format(row[metric.id]))]) tr.insertCell().textContent = value;
  }
  const scroll = makeNode('div');
  scroll.className = 'access-table-scroll';
  scroll.append(table);
  return [cards, scroll];
}

function previewChart(data) {
  const metric = data.metrics.find(item => item.id === data.chart);
  const rows = [...data.rows].sort((a, b) => b[metric.id] - a[metric.id]);
  const max = Math.max(1, ...rows.map(row => row[metric.id]));
  const figure = makeNode('figure');
  figure.className = 'ops-preview-chart';
  figure.append(makeNode('figcaption', metric.label + ' · 按' + data.group));
  const bars = makeNode('ul');
  for (const row of rows) {
    const line = makeNode('li');
    const bar = makeNode('meter');
    const value = row[metric.id];
    bar.min = 0;
    bar.max = max;
    bar.value = value;
    bar.setAttribute('aria-hidden', 'true');
    line.append(makeNode('span', row.label), bar, makeNode('strong', value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })));
    bars.append(line);
  }
  figure.append(bars);
  return figure;
}

function bookFunnel(stages) {
  const figure = makeNode('figure');
  figure.className = 'ops-preview-chart ops-book-funnel';
  figure.append(makeNode('figcaption', '图书流量转化漏斗'));
  if (!stages[0]?.count) {
    figure.append(makeNode('p', '所选范围没有图书发行记录。'));
    return figure;
  }
  const steps = makeNode('ol');
  const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  for (const [index, stage] of stages.entries()) {
    const step = makeNode('li');
    const layer = makeNode('span');
    layer.className = 'ops-funnel-layer';
    layer.setAttribute('aria-hidden', 'true');
    const rate = stage.fromPrevious == null ? '—' : percent.format(stage.fromPrevious);
    const conversion = makeNode('small', index ? rate : '发行基数');
    const detail = makeNode('div');
    detail.append(makeNode('span', stage.label), makeNode('strong', stage.count.toLocaleString('zh-CN') + ' ' + stage.unit), conversion);
    step.append(layer, detail);
    steps.append(step);
  }
  figure.append(steps, makeNode('p', '漏斗宽度表示阶段顺序，百分比表示较上一步的转化率。'));
  return figure;
}

async function previewPanel(host, section, api) {
  const status = makeNode('p');
  showLoading(status, '正在加载演示数据…');
  status.className = 'access-status';
  status.setAttribute('role', 'status');
  host.replaceChildren(status);
  try {
    const { start, end, panels } = await (await api('/api/operations/preview')).json();
    if (!status.isConnected) return;
    status.textContent = '归因日期 ' + start + ' 至 ' + end;
    const data = panels[section];
    const [cards, details] = metricSummary(data);
    host.append(cards, ...(data.bookFunnel ? [bookFunnel(data.bookFunnel)] : []), previewChart(data), details);
  } catch {
    if (!status.isConnected) return;
    status.textContent = '演示数据暂未加载。';
    const retry = makeNode('button', '重试');
    retry.className = 'outline action-button';
    retry.addEventListener('click', () => void previewPanel(host, section, api));
    host.append(retry);
  }
}

function scopedPanel(host, section, user, api) {
  const filters = makeNode('form');
  filters.className = 'ops-scoped-filters';
  const result = makeNode('div');
  const status = makeNode('p');
  status.className = 'access-status';
  status.setAttribute('role', 'status');
  let requestVersion = 0;

  function select(name, label, options) {
    const field = makeNode('label', label);
    const input = makeNode('select');
    input.name = name;
    for (const [id, text] of Object.entries(options)) {
      const option = makeNode('option', text);
      option.value = id;
      input.add(option);
    }
    field.append(input);
    filters.append(field);
    return input;
  }

  const merchant = select('merchant', '商家', { '': '全部已授权商家', ...user.merchantNames });
  if (user.merchants.length === 1) {
    merchant.value = user.merchants[0];
    merchant.disabled = true;
  }
  for (const [name, label] of [['start', '归因开始日期'], ['end', '归因结束日期']]) {
    const field = makeNode('label', label);
    const input = makeNode('input');
    input.name = name;
    input.type = 'date';
    field.append(input);
    filters.append(field);
  }
  const group = select('group', '查看维度', {
    day: '归因日期', scene: '来源场景', book: '来源商品', grade: '年级',
    ...(user.merchants.length > 1 ? { merchant: '商家' } : {}),
  });
  group.value = 'scene';
  host.replaceChildren(filters, status, result);
  const button = makeNode('button', '应用筛选');
  button.className = 'primary action-button';
  filters.append(button);
  filters.addEventListener('submit', event => {
    event.preventDefault();
    void refresh();
  });

  function render(data) {
    const [cards, details] = metricSummary(data);
    result.replaceChildren(cards, ...(data.bookFunnel ? [bookFunnel(data.bookFunnel)] : []), details);
    status.textContent = [data.dataType, data.merchants.join('、'), [data.start, data.end].filter(Boolean).join(' 至 ')].filter(Boolean).join(' · ');
  }

  async function refresh() {
    const version = ++requestVersion;
    result.replaceChildren();
    showLoading(status, '正在查询…');
    button.disabled = true;
    try {
      const params = new URLSearchParams(new FormData(filters));
      params.set('section', section);
      if (merchant.disabled) params.set('merchant', merchant.value);
      const data = await (await api('/api/operations/metrics?' + params)).json();
      if (version === requestVersion && filters.isConnected) render(data);
    } catch (error) {
      if (version === requestVersion && filters.isConnected) status.textContent = error.message;
    } finally {
      if (version === requestVersion) button.disabled = false;
    }
  }
  void refresh();
}
