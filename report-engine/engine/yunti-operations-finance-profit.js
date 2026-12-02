(() => {
  const entities = ['公司合并', '书链客', '书链', '书链通'];
  const periods = { month: '月度', quarter: '季度', year: '年度' };
  const selection = { grain: 'month', entity: entities[0], showCosts: false };
  const costs = [
    ['internal_cost', '内部结算支出（元）'],
    ['merchant_cost', '商家分成（元）'],
    ['token_cost', 'Token 成本（元）'],
    ['platform_cost', '人员及机器成本（元）'],
    ['sales_people_cost', '销售及人工成本（元）'],
  ];
  const income = [
    ['revenue', '收入（元）'],
    ['net_profit', '净利（元）'],
  ];
  const metricKeys = [...income, ...costs].map(([name]) => name);
  const integer = new Intl.NumberFormat('zh-CN');
  const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function periodLabel(day, grain) {
    if (grain === 'year') return day.slice(0, 4);
    if (grain === 'quarter') return day.slice(0, 4) + ' Q' + Math.ceil(Number(day.slice(5, 7)) / 3);
    return day.slice(0, 7);
  }

  function aggregate(data, activeEntity, grain) {
    const buckets = new Map();
    for (const row of data) {
      if (row.entity !== activeEntity) continue;
      const period = periodLabel(row.finance_day, grain);
      const bucket = buckets.get(period) ?? { period, covered_days: 0 };
      bucket.covered_days += 1;
      for (const metric of metricKeys) {
        bucket[metric] = (bucket[metric] ?? 0) + Math.round(Number(row[metric]) * 100);
      }
      buckets.set(period, bucket);
    }
    return [...buckets.values()].sort((a, b) => b.period.localeCompare(a.period));
  }

  globalThis.yuntiOperationsFinanceProfit = function FinanceProfit({ react, nativeTable, tableProps }) {
    const { createElement: h, useLayoutEffect, useMemo, useRef, useState } = react;
    const [grain, setGrain] = useState(selection.grain);
    const [preferredEntity, setEntity] = useState(selection.entity);
    const [showCosts, setShowCosts] = useState(selection.showCosts);
    const [tableHeight, setTableHeight] = useState(Math.max(140, tableProps.height - 52));
    const container = useRef(null);
    const data = tableProps.data ?? [];
    const options = useMemo(() => {
      const present = new Set(data.map(row => row.entity));
      return entities.filter(entity => present.has(entity));
    }, [data]);
    const activeEntity = options.includes(preferredEntity) ? preferredEntity : options[0];
    const rows = useMemo(() => aggregate(data, activeEntity, grain), [data, activeEntity, grain]);

    function changeSelection(key, setValue, value) {
      selection[key] = value;
      setValue(value);
    }

    useLayoutEffect(() => {
      const region = container.current;
      const observer = new ResizeObserver(() => setTableHeight(region.clientHeight));
      observer.observe(region);
      return () => observer.disconnect();
    }, []);

    const sourceColumns = tableProps.columns ?? [];
    const dataType = key => sourceColumns.find(column => column.key === key)?.dataType;
    const monetaryColumn = ([key, label]) => ({
      key, label, originalLabel: label, isMetric: true, isNumeric: true,
      dataType: dataType(key), formatter: value => money.format(value / 100),
      config: { columnWidth: 124 },
    });
    const columns = [
      { key: 'period', label: '账期', originalLabel: '账期', dataType: dataType('finance_day'),
        config: { columnWidth: 99 } },
      ...income.map(monetaryColumn),
      ...(showCosts ? costs.map(monetaryColumn) : []),
      { key: 'covered_days', label: '统计天数', originalLabel: '统计天数', isMetric: true, isNumeric: true,
        dataType: dataType('revenue'), formatter: value => integer.format(value), config: { columnWidth: 85 } },
    ];

    return h('section', { className: 'ops-finance-profit', style: { height: tableProps.height } },
      h('div', { className: 'ops-finance-controls' },
        h('div', { className: 'ops-finance-periods', role: 'group', 'aria-label': '账期粒度' },
          Object.entries(periods).map(([value, label]) =>
            h('button', { key: value, type: 'button', 'aria-pressed': grain === value,
              onClick: () => changeSelection('grain', setGrain, value) }, label))),
        h('label', { className: 'ops-finance-entity' }, '核算主体',
          h('select', { 'aria-label': '核算主体', value: activeEntity ?? '', disabled: options.length < 2,
            onChange: event => changeSelection('entity', setEntity, event.currentTarget.value) },
          options.map(entity => h('option', { key: entity, value: entity }, entity)))),
        h('button', { className: 'ops-finance-costs', type: 'button', 'aria-expanded': showCosts,
          onClick: () => changeSelection('showCosts', setShowCosts, !showCosts) }, showCosts ? '收起成本' : '查看成本')),
      h('div', { className: 'ops-finance-table', ref: container },
        h(nativeTable, {
          ...tableProps, columns, data: rows, rowCount: rows.length, height: tableHeight,
          includeSearch: false, emitCrossFilters: false, onContextMenu: undefined,
        })));
  };
})();
