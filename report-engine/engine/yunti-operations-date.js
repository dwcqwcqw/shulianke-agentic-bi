(() => {
  const { fullRange: fullValue, filterLabel = '归因日期', period, observationAnchor, finance, cohort } = document.currentScript.dataset;
  const comparisonMode = cohort ? 'cohort' : 'outbound';
  const comparisonLabel = cohort ? '进粉日期' : '出库日期';
  const monthly = period === 'month';
  const unit = monthly ? '月份' : '日期';
  const inputValue = value => monthly ? value.slice(0, 7) : value;

  function addDays(value, count) {
    const date = new Date(value + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + count);
    return date.toISOString().slice(0, 10);
  }

  function inclusiveRange(value) {
    const parts = typeof value === 'string' &&
      value.match(/^(\d{4}-\d{2}-\d{2})(?:T00:00:00)? : (\d{4}-\d{2}-\d{2})(?:T00:00:00)?$/);
    return parts ? { start: parts[1], end: addDays(parts[2], -1) } : null;
  }

  function moveMonth(value, offset) {
    const day = new Date(value.slice(0, 7) + '-01T00:00:00Z');
    day.setUTCMonth(day.getUTCMonth() + offset);
    return day.toISOString().slice(0, 10);
  }

  const fullRange = inclusiveRange(fullValue);

  const financeModes = { month: '自然日', quarter: '季度', year: '年度' };

  function financeChoice(value) {
    let choice;
    try { choice = JSON.parse(value); } catch { /* Existing filters may store a plain date range. */ }
    return {
      range: inclusiveRange(choice?.range) ? choice.range : inclusiveRange(value) ? value : fullValue,
      grain: choice?.grain === 'quarter' || choice?.grain === 'year' ? choice.grain : 'month',
    };
  }

  function financePeriodLabel(start, grain) {
    const year = start.slice(0, 4) + ' 年';
    return grain === 'year' ? year : year + '第 ' + Math.ceil(Number(start.slice(5, 7)) / 3) + ' 季度';
  }

  function financeRanges(grain) {
    const months = grain === 'year' ? 12 : 3;
    const first = Number(fullRange.start.slice(5, 7)) - 1;
    const ranges = [];
    for (let start = moveMonth(fullRange.start, -(first % months)); start <= fullRange.end; start = moveMonth(start, months)) {
      const end = addDays(moveMonth(start, months), -1);
      ranges.unshift({
        label: financePeriodLabel(start, grain),
        start: start < fullRange.start ? fullRange.start : start,
        end: end > fullRange.end ? fullRange.end : end,
      });
    }
    return ranges;
  }

  function DateControl({ react, jsx, popover, control, labelName = filterLabel, accounting = false }) {
    const { useState, useRef } = react;
    const choice = accounting && financeChoice(control.value);
    const currentGrain = choice?.grain ?? 'month';
    const currentValue = choice?.range ?? (control.value || fullValue);
    const currentRange = inclusiveRange(currentValue);
    const isFullRange = !control.value || currentValue === 'No filter' ||
      (currentRange?.start === fullRange.start && currentRange.end === fullRange.end);
    const label = currentGrain !== 'month' ? (isFullRange ? '全部' + financeModes[currentGrain]
      : financePeriodLabel(currentRange.start, currentGrain))
      : isFullRange ? '全部时间' : currentRange
        ? inputValue(currentRange.start) + ' 至 ' + inputValue(currentRange.end) : '已选' + unit;
    const [open, setOpen] = useState(false);
    const [dateError, setDateError] = useState(false);
    const [draftGrain, setDraftGrain] = useState(currentGrain);
    const range = currentRange ?? fullRange;
    const trigger = useRef(null);
    const panelId = control.name + '-simple-date-panel';

    function toggle(next) {
      setOpen(next);
      if (next) {
        setDateError(false);
        setDraftGrain(currentGrain);
        control.onOpenPopover?.();
      } else {
        control.onClosePopover?.();
      }
    }

    function choose(range, grain = 'month') {
      const value = range.start + ' : ' + addDays(range.end, 1);
      control.onChange(accounting ? JSON.stringify({ range: value, grain }) : value);
      toggle(false);
      trigger.current?.focus();
    }

    function chooseRecent(count) {
      const start = monthly ? moveMonth(fullRange.end, 1 - count) : addDays(fullRange.end, 1 - count);
      choose({ start: start < fullRange.start ? fullRange.start : start, end: fullRange.end });
    }

    function submit(event) {
      event.preventDefault();
      event.stopPropagation();
      const values = new FormData(event.currentTarget);
      const start = values.get('start');
      const end = values.get('end');
      if (start > end) {
        setDateError(true);
        return;
      }
      choose(monthly ? { start: start + '-01', end: addDays(moveMonth(end, 1), -1) } : { start, end });
    }

    const presets = monthly ? [[3, '最近 3 个月'], [12, '最近 12 个月']] : [[7, '最近 7 天'], [30, '最近 30 天']];
    const parts = [
      jsx('div', { className: 'ops-date-presets', children: [
        jsx('button', { type: 'button', onClick: () => choose(fullRange), children: '全部时间' }, 'all'),
        ...presets.map(([count, text]) =>
          jsx('button', { type: 'button', onClick: () => chooseRecent(count), children: text }, count)),
      ] }, 'presets'),
      jsx('div', { className: 'ops-date-inputs', children: [
        jsx('label', { children: [
          '开始' + unit,
          jsx('input', {
            type: monthly ? 'month' : 'date', name: 'start', defaultValue: inputValue(range.start),
            min: inputValue(fullRange.start), max: inputValue(fullRange.end), required: true,
          }, 'input'),
        ] }, 'start'),
        jsx('label', { children: [
          '结束' + unit,
          jsx('input', {
            type: monthly ? 'month' : 'date', name: 'end', defaultValue: inputValue(range.end),
            min: inputValue(fullRange.start), max: inputValue(fullRange.end), required: true,
          }, 'input'),
        ] }, 'end'),
      ] }, 'range'),
      dateError && jsx('div', { className: 'ops-date-error', role: 'alert',
        children: '结束' + unit + '须等于或晚于开始' + unit + '。' }, 'error'),
      jsx('div', { className: 'ops-date-actions', children: [
        jsx('button', { type: 'button', onClick: () => { toggle(false); trigger.current?.focus(); },
          children: '取消' }, 'cancel'),
        jsx('button', { type: 'submit', className: 'ops-date-confirm',
          children: '确定' }, 'confirm'),
      ] }, 'actions'),
    ];

    const panel = jsx('form', {
      id: panelId,
      className: 'ops-date-panel',
      'aria-label': '选择' + unit + '范围',
      onSubmit: submit,
      onInput: () => { if (dateError) setDateError(false); },
      onKeyDown: event => {
        if (event.key === 'Escape') {
          toggle(false);
          trigger.current?.focus();
        }
      },
      children: !accounting ? parts : [
        jsx('div', { className: 'ops-date-presets', role: 'group', 'aria-label': '日期选择方式',
          children: Object.entries(financeModes).map(([grain, label]) => jsx('button', {
            type: 'button', 'aria-pressed': grain === draftGrain,
            onClick: () => setDraftGrain(grain), children: label,
          }, grain)) }, 'mode'),
        ...(draftGrain === 'month' ? parts : [
          jsx('div', { className: 'ops-finance-date-periods', children: [
            jsx('button', { type: 'button', onClick: () => choose(fullRange, draftGrain),
              children: '全部' + financeModes[draftGrain] }, 'all-periods'),
            ...financeRanges(draftGrain).map(range => jsx('button', {
              type: 'button', onClick: () => choose(range, draftGrain), children: range.label,
            }, range.start)),
          ] }, draftGrain),
        ]),
      ],
    });

    return jsx(popover, {
      open,
      onOpenChange: toggle,
      trigger: 'click',
      placement: 'bottomLeft',
      overlayClassName: 'ops-date-popover',
      destroyOnHidden: true,
      content: panel,
      children: jsx('button', {
        ref: trigger,
        type: 'button',
        className: 'ops-date-button',
        'aria-label': labelName + '：' + label,
        'aria-controls': open ? panelId : undefined,
        'aria-expanded': open,
        children: [
          jsx('span', { children: label }, 'value'),
          jsx('svg', {
            viewBox: '0 0 24 24', width: 15, height: 15, 'aria-hidden': true,
            children: jsx('path', { d: 'M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 10h18M8 3v3m8-3v3', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
          }, 'calendar'),
        ],
      }),
    });
  }

  function ObservationControl({ react, jsx, popover, control, anchor = observationAnchor }) {
    const [open, setOpen] = react.useState(false);
    const trigger = react.useRef(null);
    const duration = Number(control.value);
    const label = duration > 0 ? duration + ' 天' : '到今日';
    const panelId = control.name + '-panel';

    function toggle(next) {
      setOpen(next);
      if (next) control.onOpenPopover?.();
      else control.onClosePopover?.();
    }

    function choose(days) {
      control.onChange(String(days));
      toggle(false);
      trigger.current?.focus();
    }

    const panel = jsx('form', {
      id: panelId,
      className: 'ops-date-panel',
      'aria-label': '设置观察周期',
      onSubmit: event => {
        event.preventDefault();
        event.stopPropagation();
        const days = Number(new FormData(event.currentTarget).get('duration'));
        if (Number.isSafeInteger(days) && days > 0) choose(days);
      },
      onKeyDown: event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          toggle(false);
          trigger.current?.focus();
        }
      },
      children: [
        jsx('div', { className: 'ops-date-presets', children:
          [[0, '到今日'], [7, '7 天'], [30, '30 天'], [90, '90 天']].map(([days, text]) =>
            jsx('button', {
              type: 'button', 'aria-pressed': (duration || 0) === days,
              onClick: () => choose(days), children: text,
            }, days))
        }, 'presets'),
        jsx('p', { className: 'ops-observation-hint',
          children: anchor === 'friend' ? '从用户进入企微当天起算，含结束当天。'
            : anchor === 'outbound' ? '从出库日起算，含结束当天。' : '从归因日起算，含结束当天。' }, 'hint'),
        jsx('div', { className: 'ops-observation-custom', children: [
          jsx('label', { children: [
            jsx('span', { children: '自定义时长（天）' }, 'label'),
            jsx('input', { name: 'duration', type: 'number', min: 1, max: Number.MAX_SAFE_INTEGER,
              step: 1, required: true, defaultValue: duration > 0 ? duration : '',
              placeholder: '输入天数' }, 'input'),
          ] }, 'duration'),
          jsx('button', { type: 'submit', className: 'ops-date-confirm', children: '确定' }, 'confirm'),
        ] }, 'custom'),
      ],
    });

    return jsx(popover, {
      open, onOpenChange: toggle, trigger: 'click', placement: 'bottomLeft',
      overlayClassName: 'ops-date-popover', destroyOnHidden: true, content: panel,
      children: jsx('button', {
        ref: trigger, type: 'button', className: 'ops-date-button ops-observation-button',
        'aria-label': '观察周期：' + label, 'aria-controls': open ? panelId : undefined,
        'aria-expanded': open,
        children: [
          jsx('span', { children: label }, 'value'),
          jsx('span', { className: 'ops-observation-arrow', 'aria-hidden': true }, 'arrow'),
        ],
      }),
    });
  }

  // Use Superset's native filter hydration on the destination dashboard. Carry
  // long product selections in the fragment so they never hit URL limits on the gateway.
  if (window.location?.hash.startsWith('#ops-filters=')) {
    const url = new URL(location.href);
    url.searchParams.set('native_filters', new URLSearchParams(url.hash.slice(1)).get('ops-filters'));
    url.hash = '';
    history.replaceState(history.state, '', url);
  }

  const teamId = 'NATIVE_FILTER-ops-team';
  const currentTeam = () => location.pathname.includes('yunti-ops-bawan') ? 'bawan' : 'shulianke';
  const isTeam = value => value === 'shulianke' || value === 'bawan';

  window.yuntiTeamMask = value => {
    // The native Apply button compares extraFormData. The routing marker
    // exists only in the draft and must never become a chart time range.
    const pending = isTeam(value) && value !== currentTeam();
    return {
      extraFormData: pending ? { operations_team: value } : {},
      filterState: { value: pending ? value : 'No filter' },
    };
  };

  window.yuntiApplyTeam = function (draft, filters, rison) {
    const next = draft[teamId]?.extraFormData?.operations_team;
    if (!isTeam(next) || next === currentTeam()) return false;
    const masks = {};
    for (const [id, mask] of Object.entries(draft)) {
      if (id === teamId || !id.startsWith('NATIVE_FILTER-ops-') || !filters[id] || !mask) continue;
      const initial = filters[id].defaultDataMask;
      if (JSON.stringify(mask.extraFormData) !== JSON.stringify(initial?.extraFormData)) {
        masks[id] = mask;
      }
    }
    // Superset adds undefined validation flags that Rison cannot serialize.
    const fragment = Object.keys(masks).length
      ? '#' + new URLSearchParams({ 'ops-filters': rison.encode(JSON.parse(JSON.stringify(masks))) }) : '';
    if (window.parent !== window) {
      const origin = document.referrer ? new URL(document.referrer).origin : location.origin;
      window.parent.postMessage({ type: 'operations-team', team: next, fragment }, origin);
    } else {
      const url = new URL(location.href);
      url.pathname = url.pathname.replace(/yunti-ops-(?:bawan)?/, next === 'bawan' ? 'yunti-ops-bawan' : 'yunti-ops-');
      url.searchParams.delete('native_filters_key');
      url.searchParams.delete('native_filters');
      url.hash = fragment;
      location.replace(url);
    }
    return true;
  };

  window.yuntiTeamControl = function TeamControl({ jsx, control }) {
    return jsx('select', {
      className: 'ops-date-button ops-team', 'aria-label': '团队',
      value: isTeam(control.value) ? control.value : currentTeam(),
      onChange: event => control.onChange(event.currentTarget.value),
      children: [
        jsx('option', { value: 'shulianke', children: '书链客' }, 'shulianke'),
        jsx('option', { value: 'bawan', children: '八腕智能' }, 'bawan'),
      ],
    });
  };

  // Keep each chart's period local. Only applied dashboard dates can reset it.
  const periods = new Map();
  const periodTitles = {
    traffic: { day: '全平台每日活跃人数趋势', week: '全平台周均活跃人数趋势', month: '全平台月均活跃人数趋势' },
    channel_rank: { day: '渠道日活跃人数排行', week: '渠道周均活跃人数排行', month: '渠道月均活跃人数排行' },
    sales: { day: '每日销售收入与退款', week: '每周销售收入与退款', month: '每月销售收入与退款' },
    per_fan: { day: '每日单粉产值', week: '每周单粉产值', month: '每月单粉产值' },
    income: { day: '每日返点收入趋势', week: '每周返点收入趋势', month: '每月返点收入趋势' },
    cohort: { day: '按日转化明细', week: '按周转化明细', month: '按月转化明细' },
  };

  function appliedRange(form) {
    return [form?.extra_form_data?.time_range, form?.time_range,
      form?.adhoc_filters?.find(f => f.operator === 'TEMPORAL_RANGE')?.comparator, fullValue]
      .map(inclusiveRange).find(Boolean);
  }

  function autoPeriod({ start, end }) {
    const span = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
    return span <= 31 ? 'day' : span <= 120 ? 'week' : 'month';
  }

  window.yuntiAutoPeriod = form => autoPeriod(appliedRange(form));

  function periodState(plot, form) {
    if (!periods.has(plot)) periods.set(plot, { value: autoPeriod(fullRange) });
    const state = periods.get(plot);
    if (form) {
      const dates = appliedRange(form);
      const range = dates.start + ':' + dates.end;
      if (state.range !== range) {
        state.range = range;
        state.bucket = undefined;
        state.value = autoPeriod(dates);
        queueMicrotask(() => state.refresh?.());
      }
    }
    return state;
  }

  // Subscribe the native header to the same state used by the chart or table.
  window.yuntiUsePeriodTitle = function usePeriodTitle(react, form, title) {
    const plot = form.operations_cohort_matrix ? 'cohort' : form.operations_value_plot;
    const state = periodTitles[plot] && periodState(plot);
    const [, update] = react.useReducer(n => n + 1, 0);
    react.useLayoutEffect(() => {
      if (!state) return;
      state.refresh = update;
      update();
      return () => { if (state.refresh === update) delete state.refresh; };
    }, [state]);
    if (plot === 'channel_rank' && state.bucket === 'all') return '渠道全期平均活跃人数排行';
    return state ? periodTitles[plot][state.value] : title;
  };

  window.yuntiCohortPeriod = form => periodState('cohort', form);

  window.yuntiPeriodControl = function PeriodControl({ react, jsx, plot, title }) {
    const state = periodState(plot);
    const [, update] = react.useReducer(n => n + 1, 0);

    const names = { day: '按日', week: '按周', month: '按月' };
    return jsx('div', {
      className: 'ops-period', onClick: e => e.stopPropagation(), children: [
        state.choices?.length > 0 && jsx('select', {
          'aria-label': '渠道排行时段', value: state.bucket,
          onChange: event => {
            state.bucket = event.currentTarget.value;
            state.draw?.();
            state.refresh?.();
            update();
          },
          children: [...state.choices, { key: 'all', label: '全期均值' }]
            .map(({ key, label }) => jsx('option', { value: key, children: label }, key)),
        }, 'bucket'),
        jsx('span', { children: '周期' }, 'label'),
        jsx('select', {
          'aria-label': title + '周期', value: state.value,
          onChange: event => {
            state.value = event.currentTarget.value;
            state.bucket = undefined;
            state.draw?.();
            state.refresh?.();
            update();
          },
          children: Object.entries(names)
            .map(([value, children]) => jsx('option', { value, children }, value)),
        }, 'select'),
      ],
    });
  };

  window.yuntiBindPeriod = function (plot, form, refs, render, getChoices) {
    const state = periodState(plot, form);
    const options = () => {
      if (getChoices) {
        const choices = getChoices(state.value);
        if (JSON.stringify(choices) !== JSON.stringify(state.choices)) {
          state.choices = choices;
          queueMicrotask(() => state.refresh?.());
        }
        if (state.bucket !== 'all' && !choices.some(item => item.key === state.bucket)) {
          state.bucket = choices[0]?.key;
        }
      }
      return render(state.value, state.bucket);
    };
    state.draw = () => refs.echartRef?.current?.getEchartInstance()?.setOption(options());
    return options();
  };

  function overviewChoice(value) {
    let choice;
    try { choice = JSON.parse(value); } catch { /* Superset can initialize with an empty value. */ }
    const mode = choice?.mode === comparisonMode ? comparisonMode : 'calendar';
    return {
      mode,
      range: inclusiveRange(choice?.range) ? choice.range : fullValue,
      days: mode === comparisonMode && Number.isSafeInteger(choice?.days) && choice.days > 0 ? choice.days : 0,
    };
  }

  window.yuntiOverviewDateMask = function (value) {
    const choice = overviewChoice(value);
    const filters = [{ col: 'operations_date_mode', op: 'IN', val: [choice.mode] }];
    if (choice.days) filters.push({ col: 'observation_days', op: 'IN', val: [choice.days] });
    if (cohort && choice.mode === 'calendar' && choice.range !== fullValue) {
      filters.push({ col: 'value_end', op: 'IN', val: [Number(inclusiveRange(choice.range).end.replaceAll('-', ''))] });
    }
    return {
      extraFormData: { time_range: choice.range, filters },
      filterState: { value: JSON.stringify(choice),
        label: choice.range === fullValue ? '全部时间' : choice.range },
    };
  };

  window.yuntiOverviewUsesOutbound = function (formData) {
    return formData?.extra_form_data?.filters?.some(filter =>
      filter.col === 'operations_date_mode' && filter.val?.includes('outbound')) ||
      formData?.adhoc_filters?.some(filter =>
        filter.subject === 'operations_date_mode' && filter.comparator?.includes('outbound'));
  };

  window.yuntiOperationsDateControl = DateControl;
  if (finance) {
    window.yuntiFinanceDateControl = props => props.jsx(DateControl, { ...props, accounting: true });
    window.yuntiFinanceDateMask = value => {
      const choice = financeChoice(value);
      return {
        extraFormData: {
          time_range: choice.range,
          ...(choice.grain === 'month' ? {} : {
            filters: [{ col: 'finance_grain', op: 'IN', val: [choice.grain] }],
          }),
        },
        filterState: { value: JSON.stringify(choice),
          label: choice.range === fullValue ? '全部时间' : choice.range },
      };
    };
  }
  window.yuntiOperationsObservationControl = ObservationControl;
  window.yuntiOverviewDateControl = function OverviewDateControl({ react, jsx, popover, control }) {
    const choice = overviewChoice(control.value);
    const comparing = choice.mode === comparisonMode;
    const update = diff => control.onChange(JSON.stringify({ ...choice, ...diff }));
    return jsx('div', { className: 'ops-overview-date', role: 'group', 'aria-label': cohort ? '产值明细日期' : '经营总览日期', children: [
      jsx('select', {
        className: 'ops-date-button ops-date-mode', 'aria-label': '日期口径', value: choice.mode,
        onChange: event => update({ mode: event.currentTarget.value, days: 0 }),
        children: [
          jsx('option', { value: 'calendar', children: '经营日期' }, 'calendar'),
          jsx('option', { value: comparisonMode, children: comparisonLabel }, comparisonMode),
        ],
      }, 'mode'),
      jsx(DateControl, {
        react, jsx, popover, labelName: comparing ? comparisonLabel : '经营日期',
        control: { ...control, value: choice.range, onChange: range => update({ range }) },
      }, choice.mode),
      comparing && jsx('div', { className: 'ops-overview-observation', children: [
        jsx('span', { children: '观察周期' }, 'label'),
        jsx(ObservationControl, {
          react, jsx, popover, anchor: cohort ? 'friend' : 'outbound',
          control: { ...control, name: control.name + '-observation', value: choice.days,
            onChange: days => update({ days: Number(days) }) },
        }, 'period'),
      ] }, 'observation'),
    ] });
  };
})();
