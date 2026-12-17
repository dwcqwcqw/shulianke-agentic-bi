function yuntiPeriodKey(day, period) {
  if (period === 'month') return day.slice(0, 7);
  if (period !== 'week') return day;
  const monday = new Date(day + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return monday.toISOString().slice(0, 10) + ' 周';
}

// Platform facts contain one DAU per date. A weekly sum would count active user-days.
function yuntiTrafficBuckets(rows, period) {
  const buckets = new Map();
  for (const { traffic_day: day, dau } of rows) {
    if (!day || dau == null || !Number.isFinite(Number(dau))) continue;
    const key = yuntiPeriodKey(day, period);
    const bucket = buckets.get(key) ?? { period: key, start: day, end: day, days: 0, total: 0 };
    if (day < bucket.start) bucket.start = day;
    if (day > bucket.end) bucket.end = day;
    bucket.total += Number(dau);
    bucket.days++;
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => a.start.localeCompare(b.start));
}

// Superset pivots one channel into each column of a daily result row.
function yuntiChannelPeriods(rows, period) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.traffic_day) continue;
    const key = yuntiPeriodKey(row.traffic_day, period);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups].sort(([a], [b]) => b.localeCompare(a)).map(([key, days]) => {
    const dates = days.map(row => row.traffic_day).sort();
    const label = period === 'week' ? dates[0].slice(5) + ' 至 ' + dates.at(-1).slice(5) : key;
    return { key, label, days };
  });
}

function yuntiChannelRanking(days) {
  const totals = new Map();
  for (const row of days) {
    for (const [name, value] of Object.entries(row)) {
      if (name === 'traffic_day' || value == null || !Number.isFinite(Number(value))) continue;
      const entry = totals.get(name) ?? { name, sum: 0, count: 0 };
      entry.sum += Number(value);
      entry.count++;
      totals.set(name, entry);
    }
  }
  return [...totals.values()].map(({name, sum, count}) => ({name, value: sum / count, count}))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'zh-CN'));
}

// Round daily ledger entries to cents before adding them across a period.
function yuntiSalesBuckets(rows, period) {
  const buckets = new Map();
  for (const row of rows) {
    const day = row.finance_day;
    if (!day) continue;
    const key = yuntiPeriodKey(day, period);
    const bucket = buckets.get(key) ?? { period: key, start: day, end: day, received: 0, refund: 0 };
    if (day < bucket.start) bucket.start = day;
    if (day > bucket.end) bucket.end = day;
    bucket.received += Math.round(Number(row.sales_received ?? 0) * 100);
    bucket.refund += Math.round(Number(row.sales_refund ?? 0) * 100);
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => a.start.localeCompare(b.start));
}

function yuntiValueBuckets(rows, period) {
  const buckets = new Map();
  for (const row of rows) {
    const key = yuntiPeriodKey(row.income_period, period);
    const bucket = buckets.get(key) ?? { period: key, fans: 0, rebate: 0 };
    bucket.fans += Number(row.fans) || 0;
    bucket.rebate += Number(row.rebate_total) || 0;
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort((a, b) => a.period.localeCompare(b.period));
}

function yuntiProductionValue(options, rows, form, width, refs) {
  const count = new Intl.NumberFormat('zh-CN');
  const amount = new Intl.NumberFormat('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const compact = new Intl.NumberFormat('zh-CN', {notation: 'compact', maximumFractionDigits: 1});
  const percent = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 1});
  const tooltip = {trigger: 'axis', renderMode: 'richText', confine: true};
  const ink = '#26344a';
  const splitLine = {lineStyle: {color: '#e8edf4'}};
  const violet = '#5c4bdd';
  const teal = '#168e7f';

  if (form.operations_value_plot === 'conversion') {
    const byLabel = new Map(rows.map(row => [row.indicator, row]));
    const values = form.operations_y_order.map(label => byLabel.get(label) ?? {indicator: label});
    const colors = [violet, '#266add', '#333d91', '#6879a8', '#148aa8', teal, '#5d9845'];
    const rate = row => row.visual_rate == null ? '—' : percent.format(row.visual_rate);
    return {
      grid: {left: 102, top: 10, bottom: 34, right: 106},
      xAxis: {type: 'value', min: 0, axisLabel: {formatter: value => percent.format(value)}, splitLine},
      yAxis: {type: 'category', inverse: true, data: values.map(row => row.indicator),
        axisLabel: {color: ink, interval: 0}},
      tooltip: {...tooltip, axisPointer: {type: 'none'}, formatter: ([item]) => {
        const row = values[item.dataIndex];
        if (row.indicator === '新增 AI 企微') {
          return '筛选范围内新增的 AI 企微用户，按人去重。\n作为首购率、删除率和开口率的计算基数。';
        }
        const formula = form.operations_value_calculations?.[row.indicator];
        if (!formula) return row.indicator;
        const heading = formula.rate + ' = ' + formula.numerator + ' ÷ ' + formula.denominator;
        const result = row.visual_base
          ? count.format(row.visual_count ?? 0) + ' 人 ÷ ' + count.format(row.visual_base) + ' 人 = ' + rate(row)
          : '分母为 0 人，当前范围无法计算。';
        return heading + '\n' + result +
          (formula.rate === '复购率' ? '\n复购指首次买到第二种不同商品。' : '');
      }},
      series: [{type: 'bar', barMaxWidth: 19,
        data: values.map(row => row.visual_rate ?? 0),
        itemStyle: {color: ({dataIndex}) => colors[dataIndex], borderRadius: [0, 4, 4, 0]},
        label: {show: true, position: 'right', fontSize: width < 390 ? 10 : 11, color: ink,
          formatter: ({dataIndex}) => count.format(values[dataIndex].visual_count ?? 0) + ' 人 · ' + rate(values[dataIndex])}}],
    };
  }

  if (form.operations_value_plot === 'live_rates') {
    const colors = ['#266add', '#148aa8', teal, '#5d9845'];
    for (const series of options.series) {
      series.itemStyle = {...series.itemStyle,
        color: ({name}) => colors[form.operations_y_order.indexOf(name)] ?? violet};
    }
    return options;
  }

  if (form.operations_value_plot === 'channels') {
    const byChannel = new Map(rows.map(row => [row.sale_channel, row]));
    const channels = form.operations_wecom_only ? ['企微'] : ['企微', '直播'];
    const metrics = [['gmv', '成交金额', violet], ['rebate_total', '返点收入', teal]];
    const values = channels.map(name => byChannel.get(name) ?? {sale_channel: name});
    return {
      grid: {left: 80, top: 42, bottom: 30, right: width >= 475 ? 109 : 68},
      xAxis: {type: 'value', min: 0, axisLabel: {formatter: value => compact.format(value)}, splitLine},
      yAxis: {type: 'category', inverse: true, data: channels, axisLabel: {color: ink, lineHeight: 16,
        formatter: (name, index) => name + '\n' + count.format(values[index].buyers ?? 0) + ' 人'}},
      legend: {top: 5},
      tooltip: {...tooltip, formatter: items => {
        const row = values[items[0].dataIndex];
        return row.sale_channel + ' · ' + count.format(row.buyers ?? 0) + ' 人' +
          items.map(item => '\n' + item.seriesName + ' ¥' + amount.format(item.value)).join('');
      }},
      series: metrics.map(([key, name, color]) => ({
        type: 'bar', name, barMaxWidth: 24, data: values.map(row => row[key] ?? 0),
        label: {show: true, color: ink, position: 'right', formatter: ({value}) => (width >= 475 ? amount.format(value) : compact.format(value)) + ' 元'},
        itemStyle: {color, borderRadius: [0, 4, 4, 0]},
      })),
    };
  }

  const plot = form.operations_value_plot;
  if (plot === 'channel_rank' && globalThis.yuntiBindPeriod) {
    let groups;
    return globalThis.yuntiBindPeriod(plot, form, refs, (period, bucket) => {
      const days = bucket === 'all' ? rows : groups.find(item => item.key === bucket)?.days ?? [];
      const ranked = yuntiChannelRanking(days);
      const dates = days.map(row => row.traffic_day).sort();
      const range = dates.length > 1 ? dates[0] + ' 至 ' + dates.at(-1) : dates[0];
      return {
        legend: {show: false, data: []},
        grid: {left: 10, right: 30, top: 14, bottom: 14, containLabel: true},
        xAxis: {type: 'value', min: 0, axisLabel: {hideOverlap: true, formatter: v => count.format(v)}, splitLine},
        yAxis: {type: 'category', inverse: true, data: ranked.map(r => r.name),
          axisLabel: {interval: 0, width: width < 420 ? 70 : 116, overflow: 'truncate'}},
        tooltip: {...tooltip, axisPointer: {type: 'shadow'}, formatter: ([item]) => {
          const row = ranked[item.dataIndex];
          return range + '\n' + row.name + '  ' + count.format(Math.round(row.value)) + ' 人' +
            (dates.length > 1 ? '\n统计天数  ' + row.count + ' 天' : '');
        }},
        series: [{type: 'bar', name: '活跃人数', barMaxWidth: 18, itemStyle: {color: violet},
          data: ranked.map(r => Math.round(r.value))}],
      };
    }, period => {
      groups = yuntiChannelPeriods(rows, period);
      return groups.map(({key, label}) => ({key, label}));
    });
  }
  if (plot === 'sales' && globalThis.yuntiBindPeriod) {
    return globalThis.yuntiBindPeriod(plot, form, refs, period => {
      const buckets = yuntiSalesBuckets(rows, period);
      const series = [
        ['商品销售收款（元）', violet, b => b.received],
        ['净销售收入（元）', teal, b => b.received - b.refund],
        ['销售退款（元）', '#266add', b => b.refund],
      ].map(([name, color, cents]) => ({
        type: 'bar', name, barMaxWidth: 32, itemStyle: {color},
        data: buckets.map(b => cents(b) / 100),
      }));
      return {
        // Direct ECharts redraws bypass Superset's translation of legend shortcuts.
        legend: {top: 2, right: 6, data: series.map(s => s.name),
          selector: [{type: 'all', title: '全选'}, {type: 'inverse', title: '反选'}]},
        grid: {left: 12, right: 14, top: width < 550 ? 76 : 48, bottom: 12, containLabel: true},
        xAxis: {type: 'category', data: buckets.map(b => period === 'week' ? b.start : b.period),
          axisLabel: {hideOverlap: true, formatter: label => period === 'month' ? label : label.slice(5)}},
        yAxis: {type: 'value', axisLabel: {formatter: value => compact.format(value)}, splitLine},
        tooltip: {...tooltip, axisPointer: {type: 'shadow'}, formatter: items => {
          if (!items.length) return '';
          const b = buckets[items[0].dataIndex];
          return (b.start === b.end ? b.start : b.start + ' 至 ' + b.end) +
            items.map(i => '\n' + i.seriesName + '  ' + amount.format(i.value)).join('');
        }},
        series,
      };
    });
  }
  if (plot === 'traffic' && globalThis.yuntiBindPeriod) {
    return globalThis.yuntiBindPeriod(plot, form, refs, period => {
      const buckets = yuntiTrafficBuckets(rows, period);
      const name = { day: '当日活跃人数', week: '周均活跃人数', month: '月均活跃人数' }[period];
      return {
        legend: {show: false, data: []},
        grid: {left: 14, right: 22, top: 16, bottom: 14, containLabel: true},
        xAxis: {type: 'category', boundaryGap: false, data: buckets.map(b => period === 'week' ? b.start : b.period),
          axisLabel: {hideOverlap: true, formatter: label => period === 'month' ? label : label.slice(5, 10)}},
        yAxis: {type: 'value',
          axisLabel: {formatter: value => width < 480 ? compact.format(value) : count.format(value)}, splitLine},
        tooltip: {...tooltip, formatter: ([item]) => {
          const b = buckets[item.dataIndex];
          const range = b.start === b.end ? b.start : b.start + ' 至 ' + b.end;
          return range + '\n' + name + '  ' + count.format(item.value) +
            (period === 'day' ? '' : '\n统计天数  ' + b.days + ' 天');
        }},
        series: [{type: 'line', name, symbol: 'circle', symbolSize: 6, showSymbol: buckets.length <= 31,
          data: buckets.map(b => Math.round(b.total / b.days)), lineStyle: {color: violet, width: 2},
          itemStyle: {color: violet}, areaStyle: {color: violet, opacity: .32}}],
      };
    });
  }
  if (['income', 'per_fan'].includes(plot) && globalThis.yuntiBindPeriod) {
    const income = plot === 'income';
    const total = key => rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    const fans = total('fans');
    const title = income ? '累计返点收入 ' + amount.format(total('rebate_total')) + ' 元'
      : '平均单粉产值 ' + (fans ? amount.format(total('rebate_total') / fans) + ' 元/人' : '—');
    return globalThis.yuntiBindPeriod(plot, form, refs, period => {
      const buckets = yuntiValueBuckets(rows, period);
      const name = income ? '返点收入' : '单粉产值';
      const unit = income ? ' 元' : ' 元/人';
      return {
        legend: {show: false, data: []},
        title: {left: 14, top: 1, text: title, textStyle: {color: ink, fontSize: width < 480 ? 16 : 21, fontWeight: 650}},
        grid: {left: 60, top: 52, bottom: 31, right: 18},
        xAxis: {type: 'category', data: buckets.map(b => b.period), axisLabel: {hideOverlap: true}},
        yAxis: {type: 'value', axisLabel: {formatter: value => compact.format(value)}, splitLine},
        tooltip: {...tooltip, formatter: ([item]) => item.name + '\n' + name + ' ' +
          (item.value == null || item.value === '-' ? '—' : amount.format(item.value) + unit)},
        series: [income ? {type: 'bar', name, barMaxWidth: 48, data: buckets.map(b => b.rebate),
          itemStyle: {color: teal, borderRadius: [3, 3, 0, 0]}} : {
          type: 'line', name, symbol: 'circle', symbolSize: 6, showSymbol: buckets.length <= 42,
          data: buckets.map(b => b.fans ? b.rebate / b.fans : null),
          lineStyle: {color: violet, width: 2}, itemStyle: {color: violet},
          areaStyle: {color: '#c8c2ff', opacity: .42},
        }],
      };
    });
  }

  return options;
}

function yuntiValueFlow(options, totals) {
  const amount = new Intl.NumberFormat('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const percent = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 1});
  options.series.lineStyle.opacity = .38;
  options.series.emphasis = {focus: 'adjacency'};
  options.tooltip = {...options.tooltip, renderMode: 'richText', confine: true,
    formatter: ({name, value, data: {source, target}}) => {
      if (!source || !target) return name + '\n成交金额　' + amount.format(totals.get(name) ?? value) + ' 元';
      return source + ' → ' + target + '\n成交金额　' + amount.format(value) + ' 元' +
        '\n占该渠道　' + percent.format(value / totals.get(source)) +
        '\n占该类商品　' + percent.format(value / totals.get(target));
    }};
}

function yuntiValuePurchaseBox(options) {
  const box = options.series[0];
  const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 1});
  const groups = ['首购', '复购'];
  options.legend = {show: false};
  options.series = [box];
  options.yAxis.name = '加企微后天数';
  options.yAxis.nameLocation = 'end';
  options.yAxis.nameGap = 16;
  box.data.sort((a, b) => groups.indexOf(a.name) - groups.indexOf(b.name));
  options.xAxis.data = box.data.map(item => item.name);
  box.data.forEach(item => {
    item.itemStyle = item.name === '复购'
      ? {color: '#a8e1d5', borderColor: '#168e7f'}
      : {color: '#c8c2ff', borderColor: '#5c4bdd'};
  });
  box.tooltip = {renderMode: 'richText', confine: true, formatter: ({value, name}) =>
    name + ' · ' + number.format(value[7]) + ' 人' +
    ['最短', '下四分位', '中位数', '上四分位', '最长'].map((label, index) =>
      '\n' + label + ' ' + number.format(value[index + 1]) + ' 天').join('')};
}
