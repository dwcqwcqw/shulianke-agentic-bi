const reportOrigin = new URL(document.URL).origin;
const emit = (type, data) => {
  if (parent !== window) parent.postMessage({ type, ...data }, reportOrigin);
};
const cardIndex = card => Number(card.dataset.cardIndex);
const editCard = card => {
  const edit = card.querySelector('[data-edit-chart]');
  if (edit) emit('yunti-report-edit', { index: cardIndex(card), title: edit.dataset.chartTitle });
};
const layout = document.getElementById('report-cards');
const cards = () => [...layout.querySelectorAll('[data-card-index]')];
const changeLayout = (action, index, target, after) =>
  emit('yunti-report-layout', { action, index, target, after, revision: layout.dataset.layoutRevision });

// Older Vega previews used a fixed viewport even when the legend extended past it.
function fitSavedDrawings() {
  for (const svg of layout.querySelectorAll('.drawing > svg[viewBox]')) {
    const { x, y, width, height } = svg.viewBox.baseVal;
    const bounds = svg.getBBox();
    const left = bounds.x < x - 1 ? Math.floor(bounds.x - 2) : x;
    const top = bounds.y < y - 1 ? Math.floor(bounds.y - 2) : y;
    const right = bounds.x + bounds.width > x + width + 1 ? Math.ceil(bounds.x + bounds.width + 2) : x + width;
    const bottom = bounds.y + bounds.height > y + height + 1 ? Math.ceil(bounds.y + bounds.height + 2) : y + height;
    if (left === x && top === y && right === x + width && bottom === y + height) continue;
    svg.setAttribute('viewBox', [left, top, right - left, bottom - top].join(' '));
    svg.setAttribute('width', right - left);
    svg.setAttribute('height', bottom - top);
  }
}
document.fonts.ready.then(fitSavedDrawings);

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-edit-chart]');
  if (button) editCard(button.closest('[data-card-index]'));
  const layoutButton = event.target.closest('button[data-layout]');
  if (!layoutButton) return;
  const action = layoutButton.dataset.layout;
  if (action === 'restore') return changeLayout(action, Number(layoutButton.dataset.restoreIndex));
  const card = layoutButton.closest('[data-card-index]');
  if (action === 'remove') return changeLayout(action, cardIndex(card));
  const current = cards();
  const neighbor = current[current.indexOf(card) + (action === 'up' ? -1 : 1)];
  if (neighbor) changeLayout('move', cardIndex(card), cardIndex(neighbor), action === 'down');
});

for (const [index, card] of cards().entries()) {
  const up = card.querySelector('[data-layout="up"]');
  const down = card.querySelector('[data-layout="down"]');
  if (up) up.disabled = index === 0;
  if (down) down.disabled = index === cards().length - 1;
}
let draggedCard;
let dropCard;
const clearDrop = () => {
  dropCard?.classList.remove('drag-over');
  dropCard = undefined;
};
document.addEventListener('dragstart', event => {
  if (!event.target.closest('.chart-drag')) return;
  draggedCard = event.target.closest('[data-card-index]');
  event.dataTransfer.setData('text/plain', String(cardIndex(draggedCard)));
  event.dataTransfer.effectAllowed = 'move';
});
document.addEventListener('dragover', event => {
  const card = event.target.closest('[data-card-index]');
  if (!draggedCard || !card || card === draggedCard) return clearDrop();
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  if (card !== dropCard) {
    clearDrop();
    dropCard = card;
    card.classList.add('drag-over');
  }
});
document.addEventListener('drop', event => {
  const card = event.target.closest('[data-card-index]');
  if (!draggedCard || !card || card === draggedCard) return;
  event.preventDefault();
  const bounds = card.getBoundingClientRect();
  changeLayout('move', cardIndex(draggedCard), cardIndex(card), event.clientY > (bounds.top + bounds.bottom) / 2);
  clearDrop();
});
document.addEventListener('dragend', () => {
  draggedCard = undefined;
  clearDrop();
});

let pointMenu;
const closePointMenu = () => {
  pointMenu?.remove();
  pointMenu = undefined;
};
function openPointMenu(card, points, value, x, y) {
  if (parent === window || value === undefined) return;
  closePointMenu();
  pointMenu = document.createElement('div');
  pointMenu.className = 'point-menu';
  const label = document.createElement('strong');
  label.textContent = points.label + ' · ' + value;
  pointMenu.append(label);
  for (const [caption, action] of [
    ['查看分类明细', () => emit('yunti-report-drill', { index: cardIndex(card),
      title: card.querySelector('[data-edit-chart]').dataset.chartTitle, value })],
    ['编辑图表', () => editCard(card)],
  ]) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: caption });
    button.onclick = () => { closePointMenu(); action(); };
    pointMenu.append(button);
  }
  document.body.append(pointMenu);
  pointMenu.style.left = Math.max(4, Math.min(x, innerWidth - pointMenu.offsetWidth - 4)) + 'px';
  pointMenu.style.top = Math.max(4, Math.min(y, innerHeight - pointMenu.offsetHeight - 4)) + 'px';
}
document.addEventListener('click', event => {
  if (!event.target.closest('.point-menu, .drawing svg')) closePointMenu();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closePointMenu();
});
window.addEventListener('scroll', closePointMenu);
window.addEventListener('message', event => {
  if (event.data?.type !== 'yunti-native-point') return;
  const iframe = [...document.querySelectorAll('iframe.native-saved-chart')]
    .find(frame => frame.contentWindow === event.source && new URL(frame.src).origin === event.origin);
  if (!iframe || !Array.isArray(event.data.labels) ||
      !Number.isFinite(event.data.x) || !Number.isFinite(event.data.y)) return;
  const card = iframe.closest('[data-chart-points]');
  if (!card) return;
  const points = JSON.parse(card.dataset.chartPoints);
  const candidates = new Map(points.values.map(value => [String(value), value]));
  const value = candidates.get(event.data.labels.find(label => candidates.has(label)));
  if (value === undefined) return;
  const bounds = iframe.getBoundingClientRect();
  openPointMenu(card, points, value, bounds.left + event.data.x, bounds.top + event.data.y);
});

{
  const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
  const markLabels = element => element.getAttribute('aria-label').split('; ').map(label => {
    const [name, value] = label.split(': ');
    if (name === '__studio_metric') return value;
    if (/^[−-]?\d+\.\d+$/.test(value ?? '')) return name + '：' + number.format(Number(value.replace('−', '-')));
    return value === 'null' ? name + '：无样本' : label;
  });

  for (const drawing of document.querySelectorAll('.drawing:has(svg)')) {
    const svg = drawing.querySelector('svg');
    const tooltip = Object.assign(document.createElement('div'), { className: 'chart-tooltip', hidden: true });
    const guide = Object.assign(document.createElement('div'), { className: 'chart-guide', hidden: true });
    tooltip.setAttribute('role', 'tooltip');
    drawing.append(guide, tooltip);
    const config = drawing.closest('[data-axis-hover]')?.getAttribute('data-axis-hover');
    const axisData = config ? JSON.parse(config) : null;
    const axes = [...svg.querySelectorAll('.role-axis[aria-label]')];
    const axis = axisData && (axes.find(element => element.getAttribute('aria-label').includes("titled '" + axisData.label + "'"))
      ?? axes.find(element => element.getAttribute('aria-label').startsWith('X-axis')));
    const horizontal = axis?.getAttribute('aria-label').startsWith('Y-axis');
    const labels = [...(axis?.querySelectorAll('.role-axis-label > text') ?? [])];
    const ticks = axis?.querySelectorAll('.role-axis-tick > line');
    const values = new Map(axisData?.points ?? []);
    const plot = svg.querySelector('.role-frame > g > .background');
    const pointCard = drawing.closest('[data-chart-points]');
    const points = pointCard ? JSON.parse(pointCard.dataset.chartPoints) : null;
    let mark;

    const hide = () => {
      tooltip.hidden = guide.hidden = true;
      mark?.removeAttribute('data-hover-active');
      mark = undefined;
    };
    const show = (lines, x, y, bounds) => {
      if (tooltip.hidden && parent !== window) {
        parent.postMessage({ type: 'yunti-report-hover' }, new URL(document.URL).origin);
      }
      tooltip.textContent = lines.join('\n');
      tooltip.hidden = false;
      const left = x - bounds.left;
      const top = y - bounds.top;
      tooltip.style.left = Math.max(0, Math.min(left + 12, bounds.width - tooltip.offsetWidth)) + 'px';
      tooltip.style.top = Math.max(0, top >= tooltip.offsetHeight + 10 ? top - tooltip.offsetHeight - 9 : top + 12) + 'px';
    };
    const drawGuide = (location, bounds, frame) => {
      guide.style.left = (horizontal ? frame.left : location) - bounds.left + 'px';
      guide.style.top = (horizontal ? location : frame.top) - bounds.top + 'px';
      guide.style.width = (horizontal ? frame.width : 1) + 'px';
      guide.style.height = (horizontal ? 1 : frame.height) + 'px';
      guide.hidden = false;
    };
    const coordinate = (element, index) => {
      const transform = (ticks?.length === labels.length ? ticks[index] : element).getScreenCTM();
      return horizontal ? transform.f : transform.e;
    };
    const pointAt = pointer => {
      const positions = labels.map((element, index) => [element.textContent, coordinate(element, index)]);
      let nearest = Infinity;
      let hit;
      const consider = (name, at) => {
        const distance = Math.abs(pointer - at);
        if (values.has(name) && distance < nearest) {
          nearest = distance;
          hit = { name, at };
        }
      };
      for (const [name, at] of positions) consider(name, at);
      if (axis.getAttribute('aria-label').includes('linear scale') && positions.length >= 2) {
        const [first, left] = positions[0];
        const [last, right] = positions.at(-1);
        const axisValue = value => Number(value.replaceAll(',', '').replace('−', '-'));
        const width = axisValue(last) - axisValue(first);
        if (width) for (const name of values.keys()) {
          consider(name, left + (right - left) * (axisValue(name) - axisValue(first)) / width);
        }
      }
      return hit;
    };

    svg.addEventListener('pointermove', event => {
      const bounds = drawing.getBoundingClientRect();
      const { clientX: x, clientY: y } = event;
      if (axis && plot) {
        const frame = plot.getBoundingClientRect();
        if (x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom) {
          const hit = pointAt(horizontal ? y : x);
          if (hit) {
            drawGuide(hit.at, bounds, frame);
            show([hit.name, ...values.get(hit.name).map(([metric, value]) =>
              metric + '：' + (typeof value === 'number' ? number.format(value) : value ?? '无样本'))], x, y, bounds);
            return;
          }
        }
      }
      const next = event.target.closest('.role-mark [aria-label]');
      if (!next || next.closest('.mark-line, .mark-area')) return hide();
      if (next !== mark) {
        hide();
        mark = next;
        mark.setAttribute('data-hover-active', '');
      }
      show(markLabels(next), x, y, bounds);
    });
    svg.addEventListener('pointerleave', hide);
    if (points) {
      const selectPoint = event => {
        const { clientX: x, clientY: y } = event;
        const frame = plot?.getBoundingClientRect();
        const mark = event.target.closest('.role-mark [aria-label]');
        const fields = (mark?.getAttribute('aria-label') ?? '').split('; ').map(label => label.split(': '));
        const category = fields.find(([name]) => name === points.label || name === points.field)?.[1];
        const axisHit = axis && frame && x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom
          ? pointAt(horizontal ? y : x) : null;
        const value = points.values.find(candidate => String(candidate) === (axisHit?.name ?? category));
        if (value === undefined) return;
        event.preventDefault();
        hide();
        openPointMenu(pointCard, points, value, x, y);
      };
      svg.addEventListener('click', selectPoint);
      svg.addEventListener('contextmenu', selectPoint);
    }
    window.addEventListener('message', event => {
      if (event.source === parent && event.origin === new URL(document.URL).origin &&
          event.data?.type === 'yunti-report-end-hover') hide();
    });
  }
}
