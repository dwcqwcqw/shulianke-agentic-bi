(() => {
  const { fullRange: fullValue, filterLabel = '归因日期', period, observationAnchor } = document.currentScript.dataset;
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

  function DateControl({ react, jsx, popover, control, labelName = filterLabel }) {
    const { useState, useRef } = react;
    const currentValue = control.value || fullValue;
    const currentRange = inclusiveRange(currentValue);
    const isFullRange = !control.value || currentValue === 'No filter' ||
      (currentRange?.start === fullRange.start && currentRange.end === fullRange.end);
    const label = isFullRange ? '全部时间' : currentRange
      ? inputValue(currentRange.start) + ' 至 ' + inputValue(currentRange.end) : '已选' + unit;
    const [open, setOpen] = useState(false);
    const [dateError, setDateError] = useState(false);
    const range = currentRange ?? fullRange;
    const trigger = useRef(null);
    const panelId = control.name + '-simple-date-panel';

    function toggle(next) {
      setOpen(next);
      if (next) {
        setDateError(false);
        control.onOpenPopover?.();
      } else {
        control.onClosePopover?.();
      }
    }

    function choose(range) {
      control.onChange(range.start + ' : ' + addDays(range.end, 1));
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
      children: parts,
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

  function overviewChoice(value) {
    let choice;
    try { choice = JSON.parse(value); } catch { /* Superset can initialize with an empty value. */ }
    const mode = choice?.mode === 'outbound' ? 'outbound' : 'calendar';
    return {
      mode,
      range: inclusiveRange(choice?.range) ? choice.range : fullValue,
      days: mode === 'outbound' && Number.isSafeInteger(choice?.days) && choice.days > 0 ? choice.days : 0,
    };
  }

  window.yuntiOverviewDateMask = function (value) {
    const choice = overviewChoice(value);
    const filters = [{ col: 'operations_date_mode', op: 'IN', val: [choice.mode] }];
    if (choice.days) filters.push({ col: 'observation_days', op: 'IN', val: [choice.days] });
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
  window.yuntiOperationsObservationControl = ObservationControl;
  window.yuntiOverviewDateControl = function OverviewDateControl({ react, jsx, popover, control }) {
    const choice = overviewChoice(control.value);
    const outbound = choice.mode === 'outbound';
    const update = diff => control.onChange(JSON.stringify({ ...choice, ...diff }));
    return jsx('div', { className: 'ops-overview-date', role: 'group', 'aria-label': '经营总览日期', children: [
      jsx('select', {
        className: 'ops-date-button ops-date-mode', 'aria-label': '日期口径', value: choice.mode,
        onChange: event => update({ mode: event.currentTarget.value, days: 0 }),
        children: [
          jsx('option', { value: 'calendar', children: '经营日期' }, 'calendar'),
          jsx('option', { value: 'outbound', children: '出库日期' }, 'outbound'),
        ],
      }, 'mode'),
      jsx(DateControl, {
        react, jsx, popover, labelName: outbound ? '出库日期' : '经营日期',
        control: { ...control, value: choice.range, onChange: range => update({ range }) },
      }, choice.mode),
      outbound && jsx('div', { className: 'ops-overview-observation', children: [
        jsx('span', { children: '观察周期' }, 'label'),
        jsx(ObservationControl, {
          react, jsx, popover, anchor: 'outbound',
          control: { ...control, name: control.name + '-observation', value: choice.days,
            onChange: days => update({ days: Number(days) }) },
        }, 'period'),
      ] }, 'observation'),
    ] });
  };
})();
