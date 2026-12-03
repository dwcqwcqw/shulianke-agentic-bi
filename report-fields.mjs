export const sections = Object.freeze({
  overview: '经营总览', payment: '产值明细', channels: '流量分析', settlement: '分成结算',
});

const dimensions = {
  day: '归因日期', merchant: '商家', scene: '来源场景', book: '来源商品', grade: '年级',
};
export const bookStages = ['issued_copies', 'first_scans', 'wecom_adds', 'ai_receptions'];
const visitors = { visits: '访客人数', added: '新增企微用户', add_rate: '访客加企微率' };
const metrics = {
  overview: { ...visitors, private_entries: '进入 AI 私域', net_paid: '累计净支付',
    issued_copies: '图书发行量', first_scans: '扫码量', wecom_adds: '加企微量', ai_receptions: 'AI 接待量',
    ai_revenue: '累计 AI 收入', platform_share_per_fan: '单粉产值',
    ai_token_cost: 'Token 成本', gross_margin: '毛利率', private_rate: '企微进 AI 私域率' },
  channels: { ...visitors, pageviews: '浏览次数', avg_seconds: '人均停留秒数',
    eligible: '可导粉人数', mature_added: '成熟新增人数', conversion: '可导粉转化率' },
  settlement: {
    sales_received: '销售收款', sales_refund: '销售退款', net_sales: '净销售收入',
    leads: '确认导粉量', lead_price: '内部结算单价', settlement_due: '应结算金额',
    settlement_paid: '已支付', settlement_pending: '待支付',
    revenue: '核算收入', net_profit: '净利', internal_cost: '内部结算支出',
    merchant_cost: '合作商家分成', token_cost: 'Token 成本', platform_cost: '书链客人员及机器成本',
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
  list_price: '商品日常价', rebate_per_order: '每笔返点', buyers: '购买人数', orders: '成交笔数',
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
  liveProducts: { label: '课程直播明细', dimensions: { teacher: '老师', product: '课程' } },
  productsSold: { label: '商品售卖明细', dimensions: { product_type: '商品类型', product: '商品',
    teacher: '老师', product_grades: '适用年级' } },
  months: { label: '月度趋势', dimensions: { value_month: '月份' } },
  lifecycle: { label: '用户生命周期', dimensions: { age: '加企微后天数' } },
  wecomFunnel: { label: '企微转化路径' },
  liveFunnel: { label: '直播转化路径' },
  purchaseDelays: { label: '购买耗时分布', dimensions: { stage: '购买阶段' } },
};
const valueDimensions = Object.assign({}, ...Object.values(valueTables).map(table => table.dimensions), {
  grade: '年级', product: '商品', merchant: '商家',
});

export const fieldCatalog = Object.fromEntries(Object.entries(sections).map(([id, label]) => [id, {
  label, metrics: id === 'payment' ? valueFields : metrics[id],
  dimensions: id === 'payment' ? valueDimensions : id === 'settlement' ? settlementDimensions : dimensions,
}]));

export function normalizeFields(value, ceiling) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return null;
  const normalized = {};
  for (const [section, fields] of Object.entries(value)) {
    const catalog = fieldCatalog[section];
    if (!Object.hasOwn(fieldCatalog, section) || !Array.isArray(fields) ||
        fields.length !== new Set(fields).size ||
        fields.some(field => !Object.hasOwn(catalog.metrics, field) && !Object.hasOwn(catalog.dimensions, field)) ||
        (ceiling && fields.some(field => !ceiling[section]?.includes(field)))) return null;
    if (fields.some(field => Object.hasOwn(catalog.metrics, field))) normalized[section] = [...fields].sort();
  }
  return normalized;
}

export function allFields(allowedSections = Object.keys(sections)) {
  return Object.fromEntries(allowedSections.filter(id => Object.hasOwn(fieldCatalog, id)).map(id => {
    const { metrics, dimensions } = fieldCatalog[id];
    return [id, [...Object.keys(metrics), ...Object.keys(dimensions)]];
  }));
}

export function intersectFields(current, saved) {
  return Object.fromEntries(Object.entries(current).flatMap(([section, fields]) => {
    const allowed = fields.filter(field => saved[section]?.includes(field));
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
