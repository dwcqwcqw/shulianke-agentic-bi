(() => {
  const company = '公司合并';
  const costs = [
    ['internal_cost', '内部结算支出（元）'],
    ['merchant_cost', '商家分成（元）'],
    ['token_cost', 'Token 成本（元）'],
    ['platform_cost', '研发人员及机器成本（元）'],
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
    if (grain === 'day') return day;
    if (grain === 'week') {
      const monday = new Date(day + 'T00:00:00Z');
      monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
      return monday.toISOString().slice(0, 10) + ' 周';
    }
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
    const [tableHeight, setTableHeight] = useState(tableProps.height);
    const container = useRef(null);
    const data = tableProps.data ?? [];
    const choice = data[0]?.finance_grain;
    const grain = choice === 'quarter' || choice === 'year' ? choice : tableProps.operationsProfitPeriod ?? 'month';
    const activeEntity = data.some(row => row.entity === company) ? company : data[0]?.entity;
    const rows = useMemo(() => aggregate(data, activeEntity, grain), [data, activeEntity, grain]);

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
      config: { columnWidth: key === 'platform_cost' ? 174 : 124 },
    });
    const heading = { day: '日期', week: '统计周', month: '月份', quarter: '季度', year: '年度' }[grain];
    const columns = [
      { key: 'period', label: heading, originalLabel: heading, dataType: dataType('finance_day'),
        config: { columnWidth: grain === 'week' ? 128 : 105 } },
      ...income.map(monetaryColumn),
      ...costs.map(monetaryColumn),
      { key: 'covered_days', label: '统计天数', originalLabel: '统计天数', isMetric: true, isNumeric: true,
        dataType: dataType('revenue'), formatter: value => integer.format(value), config: { columnWidth: 85 } },
    ];

    return h('section', { className: 'ops-finance-profit', style: { height: tableProps.height } },
      h('div', { className: 'ops-finance-table', ref: container },
        h(nativeTable, {
          ...tableProps, columns, data: rows, rowCount: rows.length, height: tableHeight,
          includeSearch: false, emitCrossFilters: false, onContextMenu: undefined,
        })));
  };
})();
