function yuntiProductionValue(options, rows, form, width) {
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
    const channels = ['企微', '直播'];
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

  if (form.operations_value_plot === 'per_fan') {
    const sorted = [...rows].sort((a, b) => String(a.value_month).localeCompare(String(b.value_month)));
    const total = key => rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0);
    const fans = total('fans');
    return {
      legend: {show: false, data: []},
      title: {left: 14, top: 1, text: '平均单粉产值 ' + (fans ? amount.format(total('rebate_total') / fans) + ' 元/人' : '—'),
        textStyle: {color: ink, fontSize: 21, fontWeight: 650}},
      grid: {left: 58, top: 52, bottom: 31, right: 18},
      xAxis: {type: 'category', data: sorted.map(row => row.value_month)},
      yAxis: {type: 'value', axisLabel: {formatter: value => count.format(value)}, splitLine},
      tooltip: {...tooltip, formatter: ([item]) => item.name + '\n单粉产值 ' + amount.format(item.value) + ' 元/人'},
      series: [{type: 'line', name: '单粉产值', symbol: 'circle', symbolSize: 6,
        data: sorted.map(row => row.value_per_fan), lineStyle: {color: violet, width: 2},
        itemStyle: {color: violet}, areaStyle: {color: '#c8c2ff', opacity: .42}}],
    };
  }

  return options;
}

function yuntiValueBubbles(options) {
  const percent = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 1});
  const amount = new Intl.NumberFormat('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const integer = new Intl.NumberFormat('zh-CN');
  const points = options.series.flatMap(series => series.data).filter(([rate, value]) => rate != null && value != null);
  if (!points.length) return;
  const maxFans = Math.max(1, ...points.map(point => point[2]));
  const maxRate = Math.max(...points.map(point => point[0]));
  options.xAxis.min = 0;
  options.xAxis.max = Math.ceil((maxRate + .04) * 10) / 10;
  options.xAxis.interval = undefined;
  options.tooltip = {...options.tooltip, renderMode: 'richText', confine: true,
    formatter: ({data: [rate, value, fans, month, quarter]}) => {
      const [year, monthNumber] = String(month).split('-');
      const period = monthNumber ? year + '年' + Number(monthNumber) + '月' : year;
      return [quarter ? quarter + ' · ' + period : period, '首购转化率　' + percent.format(rate),
        '单粉产值　' + amount.format(value) + ' 元/人', '新增企微人数　' + integer.format(fans) + ' 人'].join('\n');
    }};
  for (const series of options.series) {
    const [rate, value, fans] = series.data[0];
    series.symbolSize = 8 + 25 * Math.sqrt(fans / maxFans);
    series.itemStyle.borderColor = '#fff';
    series.itemStyle.borderWidth = 1;
    if (rate == null || value == null) series.data = [];
  }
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
