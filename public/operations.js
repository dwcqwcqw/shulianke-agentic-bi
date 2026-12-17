import { showLoading } from './watch-spinner.js';
import { createValueReport } from './production-value.js';

const booklnSource = null;

const views = {
  overview: {
    title: '经营总览', icon: 'overview',
    notes: [
      '经营日期按各事件发生的自然日统计。转化明细按进粉时间跟踪同一批用户的首购、首次复购和每笔成交。',
      '企微进入智能私域率热力图和转化明细均随日期范围切换周期，31 天以内按日，32 至 120 天按周，更长按月。可分别手动调整。',
      '出库日期选取能关联到书码的模拟出库批次，从出库日起跟踪扫码、加企微和首次 AI 回复。',
      '转化率按同一批用户计算。经营日期统计当天完成的转化，出库日期统计观察期内完成的转化。',
      'AI 净收入＝实付 − 退款。单粉产值＝平台分成 ÷ 新增企微用户数。',
      '演示数据中 Token 成本为 AI 收入的 2%，扣除 Token 后的毛利率为 98%。',
      '引流商品与商家联动，按示例教辅书筛选其带来的流量、转化和成交。',
      '在售商品与产值明细使用同一个商品目录。顶部在售商品筛选联动在售商品成交明细。',
    ],
  },
  payment: {
    title: '产值明细', icon: 'wallet',
    guide: '追踪 AI 企微用户在对话和老师直播中的成交、返点收入与留存。',
    notes: [
      '按进粉时的商家与引流商品归属，来源不明的单独列为「未识别引流商品」。在售商品用于筛选销售的商品。企微与直播成交人数分别去重，合计购买人数跨渠道去重。',
      '收入按商品返点合计。选择日期后，31 天以内按日、32–120 天按周、更长按月。可以在每张图右上角单独调整周期。周一为每周起点，首尾只计所选日期。',
      '经营日期按实际支付日看成交额。直播过程按场次日归集，链接过程按推送日归集，删除和开口按进粉日归集。',
      '企微按体验价成交，模拟的每笔推广返点高于体验价。',
      '直播按商品正价成交，返点低于成交价。',
      '进粉日期跟踪同一批用户，观察周期从加企微的当天起算。',
      '首购按企微与直播中的第一笔成交去重。第一次买到第二种不同商品计为复购。',
      '单粉产值＝企微及直播的商品返点合计 ÷ 新增 AI 企微人数。选商品时分母为相应适用年级内的新增用户。',
      '经营日期的首购率用同期新增人数作基数。比较同一批用户的转化率可切换为进粉日期。',
      '生命周期每个节点只纳入已观察到该天数的用户。商品返点和转化事件为模拟数据。',
      '企微漏斗从同一批新增用户出发，点击和成交只计截至观察日还在企微的用户。',
      '直播漏斗逐步筛选同场直播的受邀、到课、完课、提交作业和成交用户。最后一步只统计已交作业且已成交者，购买可能早于交作业。',
    ],
  },
  channels: {
    title: '流量分析', icon: 'layers',
    source: booklnSource,
    notes: [
      '全平台活跃人数趋势随统计日期切换周期。31 天以内按日，32 至 120 天按周，更长按月。周和月展示所选范围内的日均活跃人数。',
      '渠道排行覆盖顶部所选的全部日期，按各渠道有记录的天数计算平均活跃人数。切换周期可在悬浮提示中查看分期均值。',
      '渠道按书链接书应用统计。同一用户可活跃于多个渠道。',
      'AI 项目导粉按确认新增的企微用户去重，以首次确认添加日期和来源渠道归属。',
      '画像统计同批新增用户的年级、地域和学科，仅展示已记录的维度。',
    ],
  },
  settlement: {
    title: '分成结算', icon: 'receipt',
    guide: '核对商品收入、商家导粉和结算，并查看所选账期的损益。',
    notes: [
      '销售收入与退款按所选日期汇总。31 天以内按日，32 至 120 天按周，更长按月。选择季度或年度时，收入与净利表按相应账期展示。',
      '书链客负责销售转化。图书、在线课程和学习应用订阅按实际收款及退款入账的自然日归属。',
      '书链和书链通按确认新增企微的自然日与对应年级单价结算，合作商家分得结算额的 50%。',
      '书链客的年度研发人员及机器成本为 1,000 万元，书链和书链通的年度销售人工成本分别为 500 万和 200 万元，按报表覆盖的自然日分摊。演示中的 Token 成本按在线课程及学习应用订阅净收入的 2% 计算。',
      '在顶部「自然日」中选日期范围、季度或年度。事业部选全部时显示公司合并损益。选择书链客时查看转化收入、向事业部支付的导粉结算和书链客损益。年度成本按自然日和对应商家均摊。',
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
  return !user ? Object.keys(views) : user.sections;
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
  const demo = user?.role === 'personal' && !user.granular;
  const restricted = user && user.role !== 'admin';

  nav.innerHTML = Object.entries(views).filter(([key]) => allowed.includes(key)).map(([key, view]) =>
    '<a href="#dashboard/' + key + '" title="' + view.title + '" aria-label="' + view.title +
    '" data-ops-tab="' + key + '">' + iconTag(view.icon) +
    '<span class="navigation-label">' + view.title + '</span></a>',
  ).join('');
  nav.hidden = nav.childElementCount === 0;

  let currentSection = '';
  let stopValueReport;
  const paymentTeams = ['shulianke', 'bawan'].filter(team =>
    !user?.fields?.payment || user.fields.payment.includes('team_' + team));
  let paymentTeam = paymentTeams[0] ?? 'shulianke';
  function switchTeam(next, fragment = '') {
    if (currentSection !== 'payment' || !['shulianke', 'bawan'].includes(next) || paymentTeam === next) return;
    paymentTeam = next;
    render(currentSection, true, fragment);
  }

  window.addEventListener('message', event => {
    if (event.source !== iframe.contentWindow || (user && event.origin !== location.origin) ||
        event.data?.type !== 'operations-team' || restricted) return;
    const fragment = event.data.fragment;
    switchTeam(event.data.team, typeof fragment === 'string' && fragment.startsWith('#ops-filters=') ? fragment : '');
  });

  function teamField() {
    const field = makeNode('label', '团队');
    const input = makeNode('select');
    input.name = 'team';
    for (const team of paymentTeams) input.add(new Option(team === 'shulianke' ? '书链客' : '八腕智能', team));
    input.value = paymentTeam;
    field.append(input);
    return field;
  }

  function teamView(section) {
    const view = { ...views[section] };
    if (section === 'payment' && paymentTeam === 'bawan') {
      view.guide = view.guide?.replace('对话和老师直播', '企微对话');
      view.notes = view.notes.filter(text => !text.startsWith('直播')).map(text => text
        .replaceAll('书链客', '八腕智能').replace('直播过程按场次日归集，', '')
        .replace('企微与直播成交人数分别去重，合计购买人数跨渠道去重。', '')
        .replace('企微与直播', '企微').replace('企微及直播', '企微'));
    }
    return view;
  }

  function applyTeam(next) {
    paymentTeam = next;
    const view = teamView(currentSection);
    if (currentSection === 'payment') guidance.textContent = view.guide;
    return view.notes;
  }

  return render;
  function render(section, force = false, fragment = '') {
    for (const tab of nav.querySelectorAll('[data-ops-tab]')) {
      if (tab.dataset.opsTab === section) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (!section || (!force && section === currentSection)) return;
    stopValueReport?.();
    stopValueReport = undefined;
    currentSection = section;
    const view = teamView(section);
    const active = allowed.includes(section);
    preview.hidden = Boolean(restricted) || !active;
    scoped.hidden = !restricted;
    note.hidden = Boolean(restricted);
    const heading = view.title;
    title.textContent = heading + '（演示数据）';
    if (restricted && active && section === 'payment') {
      guidance.textContent = view.guide;
      guidance.hidden = false;
      stopValueReport = createValueReport(scoped, api, user.fields?.payment, teamField(), applyTeam, user.merchantOptions?.payment);
      return;
    }
    if (demo) {
      guidance.hidden = true;
      void previewPanel(scoped, section, api);
      return;
    }
    if (restricted) {
      const guides = {
        overview: '按授权商家查看图书转化路径及全渠道经营数据。',
        channels: '按授权范围查看平台流量、渠道画像或商家导粉表现。',
        payment: '统计所选归因日期新增的企微用户及其累计购买表现。',
        settlement: '按自然日核对获授权的收入、成本和结算。',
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
    const query = section === 'payment' ? '&team=' + paymentTeam + fragment : '';
    iframe.src = '/operations/' + section + '?embedded=1' + query;
  }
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
  const indicators = data.metrics.map(metric => ({
    label: metric.label, count: data.summary[metric.id],
  }));
  for (const metric of indicators) {
    const card = makeNode('div');
    card.append(makeNode('span', metric.label), makeNode('strong', format(metric.count)));
    cards.append(card);
  }
  if (!data.rows.length) return data.group ? [cards, makeNode('p', '所选日期范围没有数据。')] : [cards];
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
    const data = { ...panels[section], start, end };
    if (!status.isConnected) return;
    status.textContent = [data.start, data.end].filter(Boolean).join(' 至 ');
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

  const merchants = user.merchantOptions?.[section] ?? {};
  if (Object.keys(merchants).length > 1) select('merchant', '商家', { '': '全部已授权商家', ...merchants });
  for (const [name, label] of [['start', '开始日期'], ['end', '结束日期']]) {
    const field = makeNode('label', label);
    const input = makeNode('input');
    input.name = name;
    input.type = 'date';
    field.append(input);
    filters.append(field);
  }
  const groups = user.dimensions?.[section] ?? {};
  if (Object.keys(groups).length) select('group', '查看维度', { '': '合计', ...groups });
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
    const chart = { application: 'avg_dau', province: 'profile_fans', profile_grade: 'profile_fans',
      subject: 'profile_fans', sold_product: 'sale_gmv' }[filters.elements.group?.value];
    const rows = chart ? data.rows.filter(r => Number.isFinite(r[chart])) : [];
    result.replaceChildren(cards, ...(data.bookFunnel ? [bookFunnel(data.bookFunnel)] : []),
      ...(rows.length ? [previewChart({ ...data, rows, chart })] : []), ...(details ? [details] : []));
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
