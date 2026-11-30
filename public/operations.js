const booklnSource = null;

const views = {
  overview: {
    title: '经营总览', icon: 'overview',
    notes: [
      '归因日期选定访客范围。三个阶段按同一批访客统计，每个阶段每人只计一次。',
      '从企微进入 AI 私域的人数以首次加入事件为准，当前展示预览。',
      '访客加企微率＝新增企微用户 ÷ 访客。企微进 AI 私域率＝首次进入人数 ÷ 新增企微用户。',
      '累计收入按同批企微用户的订单净实付汇总。单粉产值＝平台分成 ÷ 新增企微用户数。',
      'Token 成本暂按累计收入的 3% 估算。毛利率暂按平台分成扣除 Token 成本后占累计收入的比例展示。',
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
    guide: '结算预览按售卖商品核对收入，按用户来源核对分成。',
    notes: [
      '净销售收入＝商品销售收款 − 销售退款 ＋ 换货补款 − 换货退款。同价换货记 0 元。',
      '用户来源以首次进入企微时的归属为准。自有流量的净收入归平台，合作流量默认按 50%／50% 分配。',
      '退款及换货差额沿用原订单的来源和分成比例，计入实际入账的账期。平台留存为扣除来源方分成后的净销售收入。',
      '结算状态筛选仅用于合作账期对账。筛选日期或商品时，账单显示所选范围金额。',
    ],
  },
};

export function operationsRoute(path) {
  if (path === 'dashboard') return 'overview';
  const match = /^dashboard\/([^/]+)$/.exec(path);
  if (match && ['traffic', 'funnel'].includes(match[1])) return 'channels';
  return match && Object.hasOwn(views, match[1]) ? match[1] : '';
}

export function createOperationsPanel(host, nav, iconTag) {
  const iframe = host.querySelector('iframe');
  const title = host.querySelector('h2');
  const guidance = host.querySelector('.ops-guidance');
  const notes = host.querySelector('.ops-note-popup ul');

  nav.innerHTML = Object.entries(views).map(([key, view]) =>
    '<a href="#dashboard/' + key + '" title="' + view.title + '" aria-label="' + view.title +
    '" data-ops-tab="' + key + '">' + iconTag(view.icon) +
    '<span class="navigation-label">' + view.title + '</span></a>',
  ).join('');

  let currentSection = '';
  return function render(section) {
    nav.hidden = !section;
    if (!section || section === currentSection) return;
    currentSection = section;
    const view = views[section];
    for (const tab of nav.querySelectorAll('[data-ops-tab]')) {
      if (tab.dataset.opsTab === section) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    title.textContent = view.title;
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
    iframe.src = '/operations/' + section + '?embedded=1';
  };
}
