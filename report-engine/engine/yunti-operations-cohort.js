(() => {
  const dayMs = 86400000;
  const selection = { reception: { calendar: 'all', outbound: 'AI' }, metric: 'first', period: 'current', grouping: 'day' };
  const metrics = { first: '首购人数', repeat: '复购人数', deals: '成交笔数' };
  const palettes = {
    first: ['#f2f6fc', '#e1edfd', '#c9e0fd', '#a7ccfc', '#89b9f8', '#69a2ed'],
    repeat: ['#f0f9f6', '#d9f4eb', '#b9ebda', '#94dfc4', '#6fceaf', '#4abd99'],
    deals: ['#f6f4fd', '#ebe6fc', '#ddd5fb', '#c9bef8', '#baa6f6', '#a38cef'],
  };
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
      const age = Number(row.purchase_age);
      const fans = Number(row.cohort_fans ?? row['进粉人数']);
      const first = Number(row.cohort_first ?? row['首购人数']);
      const repeat = Number(row.cohort_repeat ?? row['复购人数']);
      const deals = Number(row.cohort_deals ?? row['成交笔数']);
      if (!Number.isFinite(day) || ![observedAge, age, fans, first, repeat, deals].every(Number.isInteger)
          || age > observedAge || !(fans || deals)) continue;
      facts.push({ day, mode: row.reception_mode, observedAge, age, fans, first, repeat, deals });
      start = Math.min(start, day);
      end = Math.max(end, day);
      latestAge = Math.max(latestAge, observedAge);
    }
    return { facts, start, end, latestAge };
  }

  const counts = () => ({ first: 0, repeat: 0, deals: 0 });
  function add(target, value) {
    target.first += value.first;
    target.repeat += value.repeat;
    target.deals += value.deals;
  }

  function buildRows(source, reception, grain) {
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
        groups.set(start, { start, contacts: 0, total: counts(),
          cells: buckets.map(() => ({ observed: 0, current: counts() })) });
      }
      return groups.get(start);
    }
    if (source.facts.length && source.end - source.start <= 3660) {
      for (let day = source.start; day <= source.end; day += 1) group(day);
    }
    for (const fact of source.facts) {
      if (reception !== 'all' && reception !== fact.mode) continue;
      const row = group(fact.day);
      row.contacts += fact.fans;
      // Count each fan once at the last observable bucket. Earlier buckets
      // include those same fans via the reverse sum below.
      row.cells[Math.floor(fact.observedAge / days)].observed += fact.fans;
      if (fact.age >= 0) add(row.cells[Math.floor(fact.age / days)].current, fact);
    }
    const rows = Array.from(groups.values()).sort((a, b) => b.start - a.start);
    for (const row of rows) {
      for (let index = row.cells.length - 2; index >= 0; index -= 1) {
        row.cells[index].observed += row.cells[index + 1].observed;
      }
      for (const cell of row.cells) {
        add(row.total, cell.current);
        cell.cumulative = { ...row.total };
      }
    }
    return { buckets, rows };
  }

  const ratio = (n, d) => d ? percent.format(n / d) : absent;
  const describe = value => '首购 ' + value.first + ' 人，首次复购 ' + value.repeat + ' 人，成交 ' + value.deals + ' 笔';

  function buildTable(h, sourceColumns, { buckets, rows }, grain, metric, period, compact) {
    const dateType = sourceColumns.find(column => column.key === 'cohort_day')?.dataType;
    const countType = sourceColumns.find(column => column.isMetric)?.dataType;
    const unit = metric === 'deals' ? ' 笔' : ' 人';
    const heat = palettes[metric];
    const dateHeading = { day: '进粉日期', week: '进粉周', month: '进粉月' }[grain];
    function formatCell(value) {
      if (value === absent) return h('span', { className: 'ops-cohort-cell-empty' }, absent);
      const [amount, rate] = value.split(separator);
      return h('span', { className: 'ops-cohort-cell' },
        h('strong', null, number.format(Number.parseInt(amount, 10)) + unit),
        rate && h('span', null, rate));
    }
    function display(value, row, cumulative) {
      if (metric === 'deals') return value.deals + unit;
      const base = metric === 'first' ? row.contacts : cumulative ? value.first : row.total.first;
      return value[metric] + unit + separator + ratio(value[metric], base);
    }
    // Native table pagination renders nine rows. Avoid constructing hundreds
    // of thousands of tooltip strings for off-screen cells in daily mode.
    const cohorts = new Map(rows.map(row => [groupLabel(row.start, grain), row]));
    function cellTitle(cohort, bucket) {
      const row = cohorts.get(cohort);
      const { observed, current, cumulative } = row.cells[bucket.index];
      const heading = cohort + separator + ageLabel(bucket) + '\n';
      if (!observed) return heading + (row.contacts ? '尚未进入该观察期' : '本组无进粉');
      return heading + '本组进粉 ' + row.contacts + ' 人，已进入本期 ' + observed + ' 人'
        + '\n当期' + describe(current) + '\n累计' + describe(cumulative)
        + '\n累计首购率 ' + ratio(cumulative.first, row.contacts)
        + separator + '累计复购率 ' + ratio(cumulative.repeat, cumulative.first);
    }
    const columns = [
      {
        key: 'cohort_start', label: dateHeading, originalLabel: dateHeading, dataType: dateType,
        config: { columnWidth: compact ? (grain === 'week' ? 105 : 82) : 116 },
      },
      {
        key: 'contact_count', label: '进粉人数', originalLabel: '进粉人数', dataType: countType,
        isMetric: true, isNumeric: true, formatter: value => number.format(value) + ' 人',
        operationsCellTitle: (value, row) => row.cohort_start + separator + '进粉 ' + number.format(value) + ' 人',
        config: { columnWidth: compact ? 63 : 88, horizontalAlign: 'left' },
      },
      {
        key: 'total', label: '合计', originalLabel: '合计', dataType: dateType, isMetric: true,
        config: { columnWidth: compact ? 63 : 88, horizontalAlign: 'left' }, formatter: formatCell,
        operationsCellTitle: (_, row) => row.total_tooltip,
      },
      ...buckets.map(bucket => {
        const label = grain === 'day' ? bucket.label : bucket.label + separator + ageLabel(bucket);
        return {
          key: bucket.label, label, originalLabel: label, dataType: dateType, isMetric: true,
          config: { columnWidth: grain === 'day' ? (compact ? 58 : 76) : 105, horizontalAlign: 'left' },
          operationsCellTitle: (_, row) => cellTitle(row.cohort_start, bucket),
          formatter: formatCell,
        };
      }),
    ];
    const intensity = value => {
      if (!value || value === absent) return 0;
      return Number.parseFloat(metric === 'deals' ? value : value.split(separator)[1]) || 0;
    };
    let maximum = 0;
    const data = rows.map(row => {
      const cohort = groupLabel(row.start, grain);
      const cells = {
        cohort_start: cohort, contact_count: row.contacts,
        total: row.contacts ? display(row.total, row, true) : absent,
        total_tooltip: cohort + separator + '观察期合计\n' + describe(row.total),
      };
      for (const bucket of buckets) {
        const { observed, current, cumulative } = row.cells[bucket.index];
        const cell = row.cells[bucket.index];
        const value = cell.observed ? display(cell[period], row, period === 'cumulative') : absent;
        cells[bucket.label] = value;
        maximum = Math.max(maximum, intensity(value));
      }
      return cells;
    });
    const columnColorFormatters = buckets.map(bucket => ({
      column: bucket.label,
      getColorFromValue(value) {
        if (value === absent) return '#fafbfd';
        const level = maximum ? Math.ceil(5 * Math.sqrt(intensity(value) / maximum)) : 0;
        return heat[Math.min(5, level)];
      },
    }));
    return { columns, data, columnColorFormatters, rowCount: rows.length };
  }

  globalThis.yuntiOperationsCohortMatrix = function CohortMatrix({ react, nativeTable, tableProps, outbound }) {
    const { createElement: h, useLayoutEffect, useMemo, useRef, useState } = react;
    const [receptionByMode, setReception] = useState(selection.reception);
    const [metric, setMetric] = useState(selection.metric);
    const [period, setPeriod] = useState(selection.period);
    const grouping = globalThis.yuntiCohortPeriod?.(tableProps.operationsCohort?.form);
    const [, redraw] = react.useReducer(n => n + 1, 0);
    const grain = grouping?.value ?? selection.grouping;
    const body = useRef(null);
    const [tableHeight, setTableHeight] = useState(Math.max(200, tableProps.height - 82));
    const dateMode = tableProps.data?.[0]?.operations_date_mode ?? (outbound ? 'outbound' : 'calendar');
    const reception = receptionByMode[dateMode];
    const source = useMemo(() => prepare(tableProps.data), [tableProps.data]);
    const matrix = useMemo(() => buildRows(source, reception, grain), [source, reception, grain]);
    const compact = tableProps.width < 700;
    const table = useMemo(() => buildTable(h, tableProps.columns || [], matrix, grain, metric, period, compact),
      [matrix, grain, metric, period, tableProps.columns, compact]);
    const groupNames = { day: '按日', week: '按周', month: '按月' };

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
          key: value, type: 'button', 'data-choice': value, 'aria-pressed': value === currentValue,
          onClick: () => onChange(value),
        }, text)));
    }

    return h('section', { className: 'ops-cohort', style: { height: tableProps.height }, 'aria-label': '接待转化明细' },
      h('div', { className: 'ops-cohort-toolbar' },
        segmented('接待类型', [['AI', 'AI 接待'], ['人工', '人工接待'], ['all', '全部']], reception,
          value => changeSelection('reception', setReception, { ...receptionByMode, [dateMode]: value })),
        h('span', { className: 'ops-cohort-example', title: '接待方式和成交订单均为模拟数据' }, '模拟数据'),
        h('div', { className: 'ops-cohort-options' },
          segmented('转化指标', Object.entries(metrics), metric,
            value => changeSelection('metric', setMetric, value)),
          segmented('统计方式', [['current', '当期'], ['cumulative', '累计']], period,
            value => changeSelection('period', setPeriod, value)),
          h('select', {
            'aria-label': '周期', value: grain,
            onChange: event => {
              if (grouping) {
                grouping.value = event.target.value;
                grouping.refresh?.();
              }
              selection.grouping = event.target.value;
              redraw();
            },
          },
          Object.entries(groupNames).map(([value, label]) => h('option', { key: value, value }, label))))),
      h('div', { className: 'ops-cohort-native', ref: body },
        h(nativeTable, {
          ...tableProps, ...table, height: tableHeight,
          includeSearch: false, emitCrossFilters: false, onContextMenu: undefined,
        })),
      h('div', { className: 'ops-cohort-footer' },
        h('span', null, '共 ' + number.format(table.rowCount) + ' 个进粉' + { day: '日期', week: '周', month: '月' }[grain]),
        h('span', { className: 'ops-cohort-hint' }, period === 'cumulative'
          ? '累计至本期末，各列请勿相加'
          : { first: '首购人数 ÷ 本组进粉人数', repeat: '首次复购人数 ÷ 本组首购总人数', deals: '每笔支付计一次，含复购' }[metric]),
        h('div', { className: 'ops-cohort-legend', 'aria-label': metrics[metric] + '热度由低到高' },
          '低', palettes[metric].map(color => h('i', { key: color, style: { background: color }, 'aria-hidden': true })), '高')));
  };
})();
