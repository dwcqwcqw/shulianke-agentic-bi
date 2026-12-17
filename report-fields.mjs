export const sections = Object.freeze({
  overview: '经营总览', payment: '产值明细', channels: '流量分析', settlement: '分成结算',
});

const dimensions = {
  day: '归因日期', merchant: '商家', scene: '来源场景', book: '来源商品', grade: '年级',
};
export const bookStages = ['issued_copies', 'first_scans', 'wecom_adds', 'ai_receptions'];
const visitors = { visits: '访客人数', added: '新增企微用户', add_rate: '访客加企微率' };
const metrics = {
  overview: {
    sale_buyers: '成交人数', sale_orders: '成交笔数', sale_gmv: '成交金额', sale_rebate: '返点收入',
    sale_wecom: '企微成交金额', sale_live: '直播成交金额',
    cohort_fans: '进粉人数', cohort_first: '首购人数', cohort_repeat: '复购人数', cohort_deals: '成交笔数',
    cohort_buyers: '支付人数', cohort_orders: '支付笔数',
    cohort_paid: '实付', cohort_refund: '退款', cohort_net: 'AI 净收入',
    ...visitors, private_entries: '进入 AI 私域', net_paid: '累计净支付',
    issued_copies: '图书发行量', first_scans: '扫码量', wecom_adds: '加企微量', ai_receptions: 'AI 接待量',
    ai_revenue: '累计 AI 收入', platform_share_per_fan: '单粉产值',
    ai_token_cost: 'Token 成本', gross_margin: '毛利率', private_rate: '企微进入智能私域率' },
  channels: {
    channel_dau: '全平台最新日活', channel_pv: '全平台最新日 PV', channel_new: '全平台最新日新增 UV',
    avg_dau: '平均活跃人数', channel_views: '累计浏览量（PV）', avg_new: '日均新增 UV',
    project_total: 'AI 项目新增企微用户', profile_fans: '画像企微用户数',
    ...visitors, pageviews: '浏览次数', avg_seconds: '人均停留秒数',
    eligible: '可导粉人数', mature_added: '成熟新增人数', conversion: '可导粉转化率' },
  settlement: {
    sales_received: '销售收款', sales_refund: '销售退款', net_sales: '净销售收入',
    leads: '确认导粉量', lead_price: '内部结算单价', settlement_due: '应结算金额',
    settlement_paid: '已支付', settlement_pending: '待支付',
    revenue: '核算收入', net_profit: '净利', internal_cost: '内部结算支出',
    merchant_cost: '合作商家分成', token_cost: 'Token 成本', platform_cost: '研发人员及机器成本',
    sales_people_cost: '商务销售及人工成本',
  },
};

const settlementDimensions = {
  day: '自然日', month: '月份', quarter: '季度', year: '年度', merchant: '商家', grade: '年级',
  business_unit: '事业部', category: '商品类型', sold_product: '售卖商品',
  rate_band: '结算年级', finance_status: '结算状态', entity: '核算主体',
};

const valueFields = {
  fans: '新增 AI 企微人数', first_buyers: '首购人数', first_rate: '首购转化率', repeat_buyers: '复购人数',
  gmv: '成交金额', rebate_total: '返点收入', value_per_fan: '单粉产值', deleted: '删除人数', delete_rate: '删除率',
  opened: '开口人数', open_rate: '开口率', sent: '购买链接触达人数', clicked: '购买链接点击人数', click_rate: '购买链接点击率',
  link_buyers: '企微链接购买人数', wecom_rate: '企微购买率', wecom_buyers: '企微成交人数', wecom_gmv: '企微成交金额',
  wecom_rebate: '企微返点收入', invited: '直播邀请人数', attended: '直播到课人数', attendance_rate: '直播到课率',
  completed: '直播完课人数', completion_rate: '直播完课率', homework: '完课后交作业人数', homework_rate: '完课作业提交率',
  live_buyers: '直播成交人数', live_rate: '直播转化率', live_gmv: '直播成交金额', live_rebate: '直播返点收入',
  list_price: '商品日常价', rebate_per_order: '平均每笔返点', buyers: '购买人数', orders: '成交笔数',
  observed_fans: '观察人数', retention: '企微留存率', first_curve: '累计首购率', repeat_curve: '累计复购率',
  funnel_added: '新增 AI 企微', funnel_retained: '留存企微', funnel_clicked: '点击购买链接', funnel_bought: '企微购买',
  funnel_invited: '受邀人数', funnel_attended: '到课人数', funnel_completed: '完课人数',
  funnel_homework: '交作业人数', funnel_purchased: '成交人数',
  minimum: '最短耗时', maximum: '最长耗时', median: '购买耗时中位数',
  lower_quartile: '购买耗时下四分位', upper_quartile: '购买耗时上四分位', people: '样本人数',
};
export const valueTables = {
  summary: { label: '成交概览' },
  wecom: { label: '企微对话成交' },
  live: { label: '老师直播成交' },
  sources: { label: '商家与引流商品转化产值', dimensions: { merchant: '商家', lead_product: '引流商品' } },
  liveProducts: { label: '直播转化明细', dimensions: { teacher: '老师', product: '课程' } },
  productsSold: { label: '商品售卖统计', dimensions: { product_type: '商品类型', product: '在售商品',
    teacher: '老师', product_grades: '适用年级' } },
  months: { label: '月度转化与单粉产值', dimensions: { value_month: '月份' } },
  lifecycle: { label: '生命周期明细', dimensions: { age: '加企微后天数' } },
  wecomFunnel: { label: '企微留存与购买漏斗' },
  liveFunnel: { label: '直播转化漏斗' },
  purchaseDelays: { label: '首购与复购耗时分布', dimensions: { stage: '购买阶段' } },
};
const valueDimensions = Object.assign({}, ...Object.values(valueTables).map(table => table.dimensions), {
  grade: '年级', product: '在售商品', merchant: '商家', value_period: '趋势周期（日、周、月）',
});

const teamOptions = { team_shulianke: '书链客', team_bawan: '八腕智能' };
const overviewDimensions = { ...dimensions, week: '统计周', sold_product: '在售商品', category: '商品类型',
  reception: '接待类型', first_age: '首购耗时（天）', cohort_day: '进粉日期' };
const channelDimensions = { ...dimensions, application: '渠道', province: '省份', subject: '学科', profile_grade: '画像年级' };
const group = (label, keys, by = '', note = '') => ({ label, keys: keys ? keys.split(' ') : [], by: by ? by.split(' ') : [], note });
// Payment metrics are shared across views. Each field has one checkbox.
const paymentGroups = {
  filters: group('筛选维度', '', 'merchant lead_product product grade',
    '引流商品用于追踪用户来源，在售商品用于查看卖出了什么。勾选引流商品时需同时勾选商家。'),
  sources: group(valueTables.sources.label,
    'fans value_per_fan rebate_total wecom_buyers wecom_gmv wecom_rebate live_buyers live_gmv live_rebate buyers gmv', '',
    '勾选「商家」「引流商品」和至少一项下列指标可查看转化表。成交概览、企微与直播成交对比等图表共用这些指标。'),
  trend: group('单粉产值 · 返点收入趋势', '', 'value_period',
    '需勾选上方「单粉产值」或「返点收入」。周期随所选日期范围自动切换，也可手动调整。'),
  months: group('成交概览 · 月度转化', 'first_buyers first_rate repeat_buyers', 'value_month',
    '按月查看需勾选「月份」。新增 AI 企微人数、成交金额、单粉产值和返点收入沿用上方授权。'),
  wecom: group('企微用户与转化', 'deleted delete_rate opened open_rate sent clicked click_rate link_buyers wecom_rate'),
  wecomFunnel: group('企微留存与购买漏斗', 'funnel_added funnel_retained funnel_clicked funnel_bought', '', '点击、购买只统计仍留存的用户。'),
  liveFunnel: group('直播转化漏斗', 'funnel_invited funnel_attended funnel_completed funnel_homework funnel_purchased', '', '按同场直播逐层筛选，成交仅统计已交作业且成交的用户。'),
  live: group('老师直播转化率 · 直播转化明细', 'invited attended attendance_rate completed completion_rate homework homework_rate live_rate', 'teacher', '按课程查看需勾选「在售商品」，课程直播转化对比还可配合「老师」。'),
  productsSold: group('商品售卖统计', 'list_price rebate_per_order orders', 'product_type product_grades',
    '需勾选「在售商品」。购买人数、成交金额、返点收入和渠道金额沿用上方授权。'),
  lifecycle: group('企微留存与累计购买率 · 生命周期明细', 'observed_fans retention first_curve repeat_curve', 'age'),
  purchaseDelays: group('首购与复购耗时分布', 'minimum maximum median lower_quartile upper_quartile people', 'stage'),
};
const groups = {
  overview: [
    group('图书流量转化漏斗', bookStages.join(' '), 'day merchant scene book grade', '四项同时授权时显示完整漏斗。'),
    group('收入与成本', 'ai_revenue platform_share_per_fan ai_token_cost gross_margin', 'day merchant scene book grade'),
    group('引流图书转化明细 · 智能私域转化', 'visits added add_rate private_entries private_rate net_paid', 'day merchant scene book grade week'),
    group('在售商品成交明细', 'sale_buyers sale_orders sale_gmv sale_rebate sale_wecom sale_live', 'day merchant sold_product category'),
    group('转化明细', 'cohort_fans cohort_first cohort_repeat cohort_deals',
      'day merchant reception cohort_day first_age', '按进粉日归组，首购和复购每人各计一次，成交按笔计。'),
    group('按支付与退款发生日统计', 'cohort_buyers cohort_orders cohort_paid cohort_refund cohort_net', 'day merchant reception'),
  ],
  payment: Object.values(paymentGroups),
  channels: [
    group('全平台最新数据 · 活跃人数趋势', 'channel_dau channel_pv channel_new', 'day', '趋势按所选日期范围自动切换日、周、月。周均和月均按期内每日活跃人数取平均。'),
    group('渠道活跃人数排行 · AI 项目导粉', 'avg_dau channel_views avg_new project_total', 'day application', '渠道排行使用顶部所选的完整日期范围，按各渠道有记录的天数计算平均活跃人数。'),
    group('地域、年级与学科分布', 'profile_fans', 'day application province profile_grade subject'),
    group('商家访客与导粉', 'visits added add_rate pageviews avg_seconds eligible mature_added conversion', 'day merchant scene book grade'),
  ],
  settlement: [
    group('核心商品收入明细 · 销售收入与退款', 'sales_received sales_refund net_sales',
      'day month quarter year merchant grade business_unit category sold_product rate_band', '销售收入与退款趋势按所选日期范围自动切换日、周、月。'),
    group('商家导粉与内部结算', 'leads lead_price settlement_due settlement_paid settlement_pending',
      'day month quarter year merchant grade business_unit rate_band finance_status'),
    group('收入与净利', 'revenue net_profit internal_cost merchant_cost token_cost platform_cost sales_people_cost',
      'day month quarter year merchant grade category entity'),
  ],
};
// One metric may be used by several views. Store each grant once.
const summaryKeys = ['fans', 'first_buyers', 'first_rate', 'repeat_buyers', 'gmv', 'rebate_total', 'value_per_fan'];
const tableFields = {
  summary: [summaryKeys], months: [summaryKeys, 'value_month'],
  sources: [paymentGroups.sources.keys, 'lead_product'],
  wecom: [['fans', ...paymentGroups.wecom.keys, 'wecom_buyers', 'wecom_gmv', 'wecom_rebate']],
  live: [[...paymentGroups.live.keys, 'live_buyers', 'live_gmv', 'live_rebate']],
  productsSold: [[...paymentGroups.productsSold.keys, 'buyers', 'first_buyers', 'gmv', 'rebate_total', 'wecom_gmv', 'live_gmv'], 'product'],
  lifecycle: [paymentGroups.lifecycle.keys, 'age'], purchaseDelays: [paymentGroups.purchaseDelays.keys, 'stage'],
  wecomFunnel: [paymentGroups.wecomFunnel.keys], liveFunnel: [paymentGroups.liveFunnel.keys],
};
tableFields.liveProducts = [tableFields.live[0], 'product'];
for (const [id, [metrics, requires]] of Object.entries(tableFields)) Object.assign(valueTables[id], { metrics, requires });

export const platformKeys = groups.channels.slice(0, 3).flatMap(g => g.keys);
const dependencies = Object.fromEntries(Object.entries({ product: 'list_price rebate_per_order buyers orders',
  age: 'observed_fans retention first_curve repeat_curve', stage: 'minimum maximum median lower_quartile upper_quartile people' })
  .flatMap(([dim, keys]) => keys.split(' ').map(key => [key, dim])));
export const liveKeys = Object.keys(valueFields).filter(key => key.startsWith('live_') ||
  [paymentGroups.liveFunnel, paymentGroups.live].some(g => g.keys.includes(key)));
export const fieldCatalog = Object.fromEntries(Object.entries(sections).map(([id, label]) => [id, {
  label, metrics: id === 'payment' ? valueFields : metrics[id],
  groups: groups[id],
  dimensions: { payment: valueDimensions, settlement: settlementDimensions, overview: overviewDimensions, channels: channelDimensions }[id],
  ...(id === 'payment' && { teams: teamOptions, dependencies, liveKeys }),
  ...(id === 'channels' && { platformKeys }),
}]));

export function groupMetrics(section, fields, group) {
  if (!group || section === 'payment') return fields;
  const catalog = fieldCatalog[section];
  const keys = catalog.only?.[group] ?? catalog.groups.filter(g => g.by.includes(group)).flatMap(g => g.keys);
  return fields.filter(key => keys.includes(key));
}

export function allowedDimensions(section, fields) {
  return Object.fromEntries(Object.entries(fieldCatalog[section].dimensions)
    .filter(([key]) => fields.includes(key) && groupMetrics(section, fields, key).length));
}

export function validateSelection(grants) {
  for (const [section, fields] of Object.entries(grants)) {
    const catalog = fieldCatalog[section];
    if (section === 'payment') {
      if (!fields.some(key => Object.hasOwn(teamOptions, key))) return '产值明细请选择授权团队。';
      if (fields.includes('lead_product') && !fields.includes('merchant')) return '查看引流商品需勾选「商家」。';
      if (!fields.includes('team_shulianke') && fields.some(key => liveKeys.includes(key))) return '八腕智能没有直播数据。';
      for (const key of fields) {
        if (dependencies[key] && !fields.includes(dependencies[key])) return catalog.metrics[key] + '需要勾选「' + valueDimensions[dependencies[key]] + '」。';
      }
      if (fields.includes('value_period') && !fields.some(k => ['value_per_fan', 'rebate_total'].includes(k))) return '趋势周期需要单粉产值或返点收入。';
    } else {
      for (const key of fields) if (Object.hasOwn(catalog.dimensions, key) && !groupMetrics(section, fields, key).length)
        return catalog.label + '的「' + catalog.dimensions[key] + '」缺少可分组的指标。';
    }
  }
}

export function normalizeFields(value, ceiling) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return null;
  const normalized = {};
  for (const [section, fields] of Object.entries(value)) {
    const catalog = fieldCatalog[section];
    if (!Object.hasOwn(fieldCatalog, section) || !Array.isArray(fields) ||
        fields.length !== new Set(fields).size ||
        fields.some(field => !Object.hasOwn(catalog.metrics, field) && !Object.hasOwn(catalog.dimensions, field) && !Object.hasOwn(catalog.teams ?? {}, field)) ||
        (ceiling && fields.some(field => !ceiling[section]?.includes(field)))) return null;
    if (fields.some(field => Object.hasOwn(catalog.metrics, field))) normalized[section] = [...fields].sort();
  }
  return normalized;
}

export function allFields(allowedSections = Object.keys(sections)) {
  return Object.fromEntries(allowedSections.filter(id => Object.hasOwn(fieldCatalog, id)).map(id => {
    const { metrics, dimensions } = fieldCatalog[id];
    return [id, [...Object.keys(metrics), ...Object.keys(dimensions), ...Object.keys(fieldCatalog[id].teams ?? {})]];
  }));
}

export function intersectFields(current, saved) {
  return Object.fromEntries(Object.entries(current).flatMap(([section, fields]) => {
    // Old keys only exposed the default team through MCP.
    const requested = saved[section] ?? [];
    const legacy = section === 'payment' && !requested.some(key => Object.hasOwn(teamOptions, key));
    const allowed = fields.filter(field => requested.includes(field) || (legacy && field === 'team_shulianke'));
    if (section === 'payment' && !allowed.some(key => Object.hasOwn(teamOptions, key))) return [];
    return allowed.some(field => Object.hasOwn(fieldCatalog[section].metrics, field)) ? [[section, allowed]] : [];
  }));
}

export const productSettlementMetrics = ['sales_received', 'sales_refund', 'net_sales'];
export const productSettlementDimensions = ['day', 'month', 'quarter', 'year', 'grade', 'merchant',
  'business_unit', 'category', 'sold_product'];

export function filterFieldsByRows(fields, scopes) {
  const settlement = scopes?.settlement;
  if (!settlement || Object.values(settlement).every(products => products[0] === '*') || !fields.settlement) {
    return fields;
  }
  const allowed = fields.settlement.filter(key =>
    productSettlementMetrics.includes(key) || productSettlementDimensions.includes(key));
  const result = { ...fields };
  if (allowed.some(key => productSettlementMetrics.includes(key))) result.settlement = allowed;
  else delete result.settlement;
  return result;
}

export function normalizeRowGrants(input, available, fields) {
  if (!input || Array.isArray(input) || typeof input !== 'object') return null;
  const grants = {};
  for (const [section, merchants] of Object.entries(input)) {
    if (!Object.hasOwn(fields, section) || !merchants || Array.isArray(merchants) || typeof merchants !== 'object') return null;
    const associations = {};
    for (const [merchant, products] of Object.entries(merchants)) {
      const options = available[section]?.[merchant];
      if (!options || !Array.isArray(products) || !products.length || products.length !== new Set(products).size ||
          (products.includes('*') ? products.length !== 1 : products.some(product => !options.includes(product)))) return null;
      associations[merchant] = [...products].sort();
    }
    if (!Object.keys(associations).length) return null;
    grants[section] = associations;
  }
  return grants;
}
