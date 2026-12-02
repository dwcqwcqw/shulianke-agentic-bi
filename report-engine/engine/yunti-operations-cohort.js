(() => {
  const dayMs = 86400000;
  const selection = { reception: 'AI', metric: 'new', grouping: 'day' };
  const heat = ['#f2f6fc', '#e1edfd', '#c9e0fd', '#a7ccfc', '#79b0f6', '#2168bd'];
  const absent = '—';
  const separator = ' · ';
  const periods = {
    day: { days: 1, prefix: 'D', offset: 0 },
    week: { days: 7, prefix: 'W', offset: 1 },
    month: { days: 30, prefix: 'M', offset: 1 },
  };
  const number = new Intl.NumberFormat('zh-CN');
  const percent = new Intl.NumberFormat('zh-CN', {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  const dayNumber = date => Date.parse(date + 'T00:00:00Z') / dayMs;
  const dateLabel = day => new Date(day * dayMs).toISOString().slice(0, 10);
  const ageLabel = ({ start, end }) => start === end ? 'D' + start : 'D' + start + '–D' + end;

  function groupStart(day, grain) {
    if (grain === 'week') return day - ((day + 3) % 7);
    if (grain === 'month') return dayNumber(dateLabel(day).slice(0, 7) + '-01');
    return day;
  }

  function groupLabel(day, grain) {
    if (grain === 'week') return dateLabel(day) + ' 这周';
    if (grain === 'month') return dateLabel(day).slice(0, 7);
    return dateLabel(day);
  }

  function prepare(data) {
    const facts = [];
    let start = Infinity;
    let end = -Infinity;
    let latestAge = 0;
    for (const row of data || []) {
      const day = dayNumber(row.cohort_day);
      const observedAge = Number(row.observed_age);
      const firstAge = Number(row.first_purchase_age);
      const count = Number(row.fan_count ?? row['进粉人数']);
      if (!Number.isFinite(day) || !Number.isInteger(observedAge) || !Number.isInteger(firstAge) || !(count > 0)) {
        continue;
      }
      facts.push({ day, mode: row.reception_mode, observedAge, firstAge, count });
      start = Math.min(start, day);
      end = Math.max(end, day);
      latestAge = Math.max(latestAge, observedAge);
    }
    return { facts, start, end, latestAge };
  }

  function buildRows(source, reception, grain, cumulative) {
    const { days, prefix, offset } = periods[grain];
    const count = Math.floor(source.latestAge / days) + 1;
    const buckets = Array.from({ length: count }, (_, index) => {
      const start = index * days;
      const end = Math.min(start + days - 1, source.latestAge);
      return { index, start, end, label: prefix + (index + offset) };
    });
    const groups = new Map();
    function group(day) {
      const start = groupStart(day, grain);
      if (!groups.has(start)) {
        groups.set(start, {
          start, contacts: 0, paying: new Array(count).fill(0), observed: new Array(count).fill(0),
        });
      }
      return groups.get(start);
    }
    if (source.facts.length && source.end - source.start <= 3660) {
      for (let day = source.start; day <= source.end; day += 1) group(day);
    }
    for (const fact of source.facts) {
      const result = group(fact.day);
      if (reception !== 'all' && reception !== fact.mode) continue;
      result.contacts += fact.count;
      for (let index = 0; index <= Math.floor(fact.observedAge / days); index += 1) {
        result.observed[index] += fact.count;
      }
      if (fact.firstAge >= 0) result.paying[Math.floor(fact.firstAge / days)] += fact.count;
    }
    let maximumRate = 0;
    const rows = Array.from(groups.values()).sort((a, b) => b.start - a.start).map(result => {
      let runningTotal = 0;
      const cells = buckets.map(({ index }) => {
        runningTotal += result.paying[index];
        if (!result.observed[index]) return null;
        const people = cumulative ? runningTotal : result.paying[index];
        const rate = people / result.contacts;
        maximumRate = Math.max(maximumRate, rate);
        return { people, rate, observed: result.observed[index] };
      });
      return { ...result, cells };
    });
    return { buckets, rows, maximumRate };
  }

  function buildTable(h, tableProps, buckets, rows, grain, maximumRate, metricLabel) {
    const sourceColumns = tableProps.columns || [];
    const dateType = sourceColumns.find(column => column.key === 'cohort_day')?.dataType;
    const countType = sourceColumns.find(column => column.isMetric)?.dataType;
    const dateHeading = { day: '进粉日期', week: '进粉周', month: '进粉月' }[grain];
    const columns = [
      {
        key: 'cohort_start', label: dateHeading, originalLabel: dateHeading, dataType: dateType,
        config: { columnWidth: 116 },
      },
      {
        key: 'contact_count', label: '进粉人数', originalLabel: '进粉人数', dataType: countType,
        isMetric: true, isNumeric: true, formatter: value => number.format(value) + ' 人',
        operationsCellTitle: (value, row) => row.cohort_start + separator + '进粉 ' + number.format(value) + ' 人',
        config: { columnWidth: 88, horizontalAlign: 'left' },
      },
      ...buckets.map(bucket => {
        const label = grain === 'day' ? bucket.label : bucket.label + separator + ageLabel(bucket);
        return {
          key: bucket.label, label, originalLabel: label, dataType: dateType, isMetric: true,
          config: { columnWidth: grain === 'day' ? 76 : 105, horizontalAlign: 'left' },
          operationsCellTitle: (_, row) => row.cohort_tooltips[bucket.index],
          formatter: value => {
            if (value === absent) return h('span', { className: 'ops-cohort-cell-empty' }, absent);
            const [people, rate] = value.split(separator);
            return h('span', { className: 'ops-cohort-cell' },
              h('strong', null, number.format(Number.parseInt(people, 10)) + ' 人'),
              h('span', null, rate),
            );
          },
        };
      }),
    ];
    const data = rows.map(row => {
      const cohort = groupLabel(row.start, grain);
      const cells = { cohort_start: cohort, contact_count: row.contacts, cohort_tooltips: [] };
      for (const bucket of buckets) {
        const value = row.cells[bucket.index];
        const heading = cohort + separator + ageLabel(bucket);
        cells[bucket.label] = absent;
        let details = row.contacts ? '尚未进入该观察期' : '本组无进粉';
        if (value) {
          const rate = percent.format(value.rate);
          cells[bucket.label] = value.people + ' 人' + separator + rate;
          details = metricLabel + ' ' + number.format(value.people) + ' 人\n转化率 ' + rate
            + '\n本组进粉 ' + number.format(row.contacts) + ' 人'
            + separator + '已进入本期 ' + number.format(value.observed) + ' 人';
        }
        cells.cohort_tooltips.push(heading + '\n' + details);
      }
      return cells;
    });
    const columnColorFormatters = buckets.map(bucket => ({
      column: bucket.label,
      getColorFromValue(value) {
        if (value === absent) return '#fafbfd';
        const rate = Number.parseFloat(value.split(separator)[1]) / 100;
        const level = maximumRate && rate ? Math.ceil(5 * Math.sqrt(rate / maximumRate)) : 0;
        return heat[Math.min(5, level)];
      },
    }));
    return { columns, data, columnColorFormatters, rowCount: rows.length };
  }

  const calendarMeasures = [
    ['fan_count', '新增企微人数'], ['first_orders', '首购人数'], ['buyer_count', '支付人数'],
    ['paid_orders', '支付笔数'], ['paid', '实付（元）'], ['refund', '退款（元）'], ['net_paid', 'AI 净收入（元）'],
  ];
  const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function calendarTable(tableProps) {
    const sourceColumns = tableProps.columns || [];
    const rows = new Map();
    for (const row of tableProps.data || []) {
      const day = row.cohort_day;
      if (!day) continue;
      const total = rows.get(day) ?? { cohort_start: day };
      for (const [key] of calendarMeasures) total[key] = (total[key] || 0) + (Number(row[key]) || 0);
      rows.set(day, total);
    }
    const columns = [{
      key: 'cohort_start', label: '自然日', originalLabel: '自然日',
      dataType: sourceColumns.find(column => column.key === 'cohort_day')?.dataType,
      config: { columnWidth: 112 },
    }, ...calendarMeasures.map(([key, label]) => ({
      key, label, originalLabel: label, isMetric: true, isNumeric: true,
      dataType: sourceColumns.find(column => column.key === key)?.dataType,
      formatter: value => (label.includes('元') ? money : number).format(value),
      config: { columnWidth: 111 },
    }))];
    const data = [...rows.values()].sort((a, b) => b.cohort_start.localeCompare(a.cohort_start));
    return { columns, data, rowCount: data.length, columnColorFormatters: [] };
  }

  globalThis.yuntiOperationsCohortMatrix = function CohortMatrix({ react, nativeTable, tableProps, outbound }) {
    const { createElement: h, useLayoutEffect, useMemo, useRef, useState } = react;
    const [reception, setReception] = useState(selection.reception);
    const [metric, setMetric] = useState(selection.metric);
    const [grouping, setGrouping] = useState(selection.grouping);
    const body = useRef(null);
    const [tableHeight, setTableHeight] = useState(Math.max(200, tableProps.height - 82));
    const shipmentView = tableProps.data?.[0]?.operations_date_mode === 'outbound' || outbound;
    const source = useMemo(() => prepare(shipmentView ? tableProps.data : []), [shipmentView, tableProps.data]);
    const span = Math.max(source.end - source.start, source.latestAge);
    const autoGrain = span >= 62 ? 'month' : span >= 21 ? 'week' : 'day';
    const grain = grouping === 'auto' ? autoGrain : grouping;
    const table = useMemo(() => {
      if (!shipmentView) return calendarTable(tableProps);
      const { buckets, rows, maximumRate } = buildRows(source, reception, grain, metric === 'cumulative');
      return buildTable(h, tableProps, buckets, rows, grain, maximumRate,
        metric === 'cumulative' ? '累计购买人数' : '新增购买人数');
    }, [shipmentView, source, reception, grain, metric, tableProps.data, tableProps.columns]);
    const groupNames = { day: '自然日', week: '按周', month: '按月' };

    useLayoutEffect(() => {
      const region = body.current;
      const observer = new ResizeObserver(() => setTableHeight(region.clientHeight));
      observer.observe(region);
      return () => observer.disconnect();
    }, []);

    function changeSelection(key, setValue, value) {
      selection[key] = value;
      setValue(value);
    }

    function segmented(label, options, currentValue, onChange) {
      return h('div', { className: 'ops-cohort-segments', role: 'group', 'aria-label': label },
        options.map(([value, text]) => h('button', {
          key: value, type: 'button', 'aria-pressed': value === currentValue,
          onClick: () => onChange(value),
        }, text)));
    }

    return h('section', { className: 'ops-cohort', style: { height: tableProps.height }, 'aria-label': '接待转化明细' },
      shipmentView && h('div', { className: 'ops-cohort-toolbar' },
        segmented('接待类型', [['AI', 'AI 接待'], ['人工', '人工接待'], ['all', '全部']], reception,
          value => changeSelection('reception', setReception, value)),
        h('span', { className: 'ops-cohort-example', title: '现有数据缺少接待类型字段' }, '接待示例'),
        h('div', { className: 'ops-cohort-options' },
          segmented('购买人数口径', [['new', '新增购买人数'], ['cumulative', '累计购买人数']], metric,
            value => changeSelection('metric', setMetric, value)),
          h('select', {
            'aria-label': '展示粒度', value: grouping,
            onChange: event => changeSelection('grouping', setGrouping, event.target.value),
          }, h('option', { value: 'auto' }, '自动 · ' + groupNames[autoGrain]),
          Object.entries(groupNames).map(([value, label]) => h('option', { key: value, value }, label))))),
      h('div', { className: 'ops-cohort-native', ref: body },
        h(nativeTable, {
          ...tableProps, ...table, height: tableHeight,
          includeSearch: false, emitCrossFilters: false, onContextMenu: undefined,
        })),
      h('div', { className: 'ops-cohort-footer' },
        h('span', null, '共 ' + number.format(table.rowCount) + (shipmentView
          ? ' 个进粉' + { day: '日期', week: '周', month: '月' }[grain] : ' 天')),
        shipmentView && h('div', { className: 'ops-cohort-legend', 'aria-label': '转化率热度由低到高' },
          '低', heat.map(color => h('i', { key: color, style: { background: color }, 'aria-hidden': true })), '高')));
  };
})();
