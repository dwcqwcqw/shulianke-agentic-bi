(() => {
  const format = new Intl.NumberFormat('zh-CN');
  const shades = ['#edf3f8', '#d9e8f6', '#b1d1ed', '#7aaddd', '#467fbc', '#28578c'];
  const width = 760;
  const height = 412;
  let atlasRequest;

  const countFor = row => Number(row.fans ?? row['企微用户数']) || 0;

  function loadAtlas() {
    if (!atlasRequest) {
      atlasRequest = fetch('/yunti-operations/china-provinces.json')
        .then(response => {
          if (!response.ok) throw new Error('地图边界加载失败');
          return response.json();
        })
        .then(projectAtlas)
        .catch(error => {
          atlasRequest = undefined;
          throw error;
        });
    }
    return atlasRequest;
  }

  function projectAtlas({ features }) {
    // Albers equal-area projection centered on China.
    const radians = Math.PI / 180;
    const sin = degrees => Math.sin(degrees * radians);
    const n = (sin(25) + sin(47)) / 2;
    const c = Math.cos(25 * radians) ** 2 + 2 * n * sin(25);
    const radius = latitude => Math.sqrt(c - 2 * n * sin(latitude)) / n;
    const origin = radius(35);
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    const projected = features.map(({ properties, geometry }) => {
      const shapes = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      const rings = shapes.flatMap(polygon => polygon.map(ring => ring.map(([longitude, latitude]) => {
        const angle = (longitude - 105) * radians * n;
        const distance = radius(latitude);
        const x = distance * Math.sin(angle);
        const y = distance * Math.cos(angle) - origin;
        bounds.left = Math.min(bounds.left, x);
        bounds.right = Math.max(bounds.right, x);
        bounds.top = Math.min(bounds.top, y);
        bounds.bottom = Math.max(bounds.bottom, y);
        return [x, y];
      })));
      return { code: properties.ISO, rings };
    });
    const horizontal = bounds.right - bounds.left;
    const vertical = bounds.bottom - bounds.top;
    const scale = Math.min((width - 74) / horizontal, (height - 35) / vertical);
    const offsetX = (width - horizontal * scale) / 2;
    const offsetY = (height - 11 - vertical * scale) / 2;
    return projected.map(({ code, rings }) => {
      let path = '';
      let center = [0, 0];
      let largestArea = 0;
      for (const ring of rings) {
        const points = ring.map(([x, y]) => [(x - bounds.left) * scale + offsetX, (y - bounds.top) * scale + offsetY]);
        path += 'M' + points.map(([x, y]) => x.toFixed(1) + ' ' + y.toFixed(1)).join('L') + 'Z';
        const { area, x, y } = ringCenter(points);
        if (Math.abs(area) > largestArea) {
          largestArea = Math.abs(area);
          center = [x, y];
        }
      }
      return { code, path, center, area: largestArea };
    });
  }

  function ringCenter(points) {
    let area = 0;
    let x = 0;
    let y = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const [a, b] = points[index];
      const [c, d] = points[index + 1];
      const cross = a * d - c * b;
      area += cross;
      x += (a + c) * cross;
      y += (b + d) * cross;
    }
    return { area: area / 2, x: x / (3 * area), y: y / (3 * area) };
  }

  function visibleLabels(provinces, names) {
    const labels = [];
    const bySize = [...provinces].sort((a, b) => b.area - a.area);
    for (const province of bySize) {
      const [x, y] = province.center;
      const name = names[province.code];
      if (province.area < 170 || !name) continue;
      const radius = name.length * 6 + 5;
      if (!labels.some(label => Math.abs(label.y - y) < 14 && Math.abs(label.x - x) < label.radius + radius)) {
        labels.push({ x, y, name, radius, code: province.code });
      }
    }
    return labels;
  }

  function ProvinceMap({ react, data, names, chartHeight, filters, setDataMask }) {
    const { createElement: h, useEffect, useMemo, useState } = react;
    const [provinces, setProvinces] = useState([]);
    const [failed, setFailed] = useState(false);
    const [raised, setRaised] = useState(true);
    const [hovered, setHovered] = useState('');
    const pinned = filters?.province_code?.[0] || '';
    useEffect(() => {
      let mounted = true;
      loadAtlas().then(value => {
        if (mounted) setProvinces(value);
      }).catch(() => {
        if (mounted) setFailed(true);
      });
      return () => { mounted = false; };
    }, []);

    const counts = useMemo(() => new Map(data.map(row => [row.province_code, countFor(row)])), [data]);
    const maximum = Math.max(0, ...counts.values());
    const labels = useMemo(() => visibleLabels(provinces, names), [provinces, names]);
    const active = hovered || pinned;
    const current = provinces.find(province => province.code === active);
    function color(code) {
      const value = counts.get(code) || 0;
      return shades[value && maximum ? Math.ceil(5 * Math.sqrt(value / maximum)) : 0];
    }
    function select(code) {
      const values = code && pinned !== code ? [code] : [];
      setDataMask({
        extraFormData: { filters: values.length ? [{ col: 'province_code', op: 'IN', val: values }] : [] },
        filterState: {
          value: values.length ? [values] : null,
          label: values.length ? names[code] : '',
          filters: values.length ? { province_code: values } : null,
        },
      });
    }
    function keyboard(event, code) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select(code);
      }
      if (event.key === 'Escape') {
        select('');
        setHovered('');
      }
    }

    function renderProvince({ code, path }) {
      return h('path', {
        key: code, d: path, fill: color(code), fillRule: 'evenodd', className: 'ops-profile-province',
        role: 'button', tabIndex: 0, 'aria-pressed': pinned === code,
        'aria-label': names[code] + '，' + format.format(counts.get(code) || 0) + ' 人',
        'data-highlight': active === code,
        onPointerEnter: () => setHovered(code), onFocus: () => setHovered(code), onBlur: () => setHovered(''),
        onClick: () => select(code), onKeyDown: event => keyboard(event, code),
      });
    }

    function renderTooltip({ code, center }) {
      const x = Math.max(12, Math.min(width - 132, center[0] - 60));
      const y = Math.max(6, center[1] - 59);
      return h('g', { className: 'ops-profile-map-tip', transform: 'translate(' + x + ' ' + y + ')' },
        h('rect', { width: 120, height: 48, rx: 7 }),
        h('text', { x: 11, y: 18 }, names[code]),
        h('text', { x: 11, y: 36, className: 'ops-profile-map-tip-count' },
          format.format(counts.get(code) || 0) + ' 人'));
    }

    const base = provinces.map(({ code, path }) => h('path', { key: code, d: path, fillRule: 'evenodd' }));
    return h('section', { className: 'ops-profile-map', style: { height: chartHeight }, 'aria-label': '省级用户人数地图' },
      h('div', { className: 'ops-profile-map-options' },
        h('div', { className: 'ops-profile-map-mode', role: 'group', 'aria-label': '地图显示方式' },
          h('button', { type: 'button', onClick: () => setRaised(true), 'aria-pressed': raised }, '立体'),
          h('button', { type: 'button', onClick: () => setRaised(false), 'aria-pressed': !raised }, '平面')),
        h('span', { className: 'ops-profile-map-scope', role: 'status' }, pinned ? names[pinned] : '全国'),
        h('div', { className: 'ops-profile-map-scale', 'aria-label': '蓝色渐深表示人数增加' },
          h('span', null, '0 人'),
          h('div', null, shades.map(shade => h('i', { key: shade, style: { background: shade } }))),
          h('span', null, format.format(maximum) + ' 人'))),
      provinces.length
        ? h('svg', { className: 'ops-profile-map-graphic', viewBox: '0 0 ' + width + ' ' + height,
          role: 'group', 'aria-label': '中国省级用户人数', onPointerLeave: () => setHovered('') },
        h('title', null, '中国省级用户人数'),
        raised && h('g', { className: 'ops-profile-map-depth', 'aria-hidden': true }, base),
        h('g', null, provinces.map(renderProvince)),
        h('g', { className: 'ops-profile-map-labels', 'aria-hidden': true },
          labels.map(label => h('text', { key: label.code, x: label.x, y: label.y }, label.name))),
        current && renderTooltip(current))
        : h('p', { className: 'ops-profile-map-state', role: 'status' }, failed ? '地图边界加载失败' : '正在加载地图'));
  }

  function GradeChart({ react, data, grades, chartHeight }) {
    const { createElement: h } = react;
    const counts = new Map(data.map(row => [row.grade, countFor(row)]));
    const maximum = Math.max(1, ...counts.values());
    const groups = new Set([3, 9, 12, 15]);
    return h('ol', { className: 'ops-profile-grades', 'aria-label': '按学段排列的年级人数', style: { height: chartHeight } },
      grades.map((grade, index) => {
        const count = counts.get(grade) || 0;
        return h('li', { key: grade, className: groups.has(index) ? 'ops-profile-grade-break' : undefined },
          h('span', { className: 'ops-profile-grade-name' }, grade),
          h('span', { className: 'ops-profile-grade-track', 'aria-hidden': true },
            h('i', { style: { width: (count / maximum * 100) + '%' } })),
          h('span', { className: 'ops-profile-grade-count' }, format.format(count)));
      }));
  }

  globalThis.yuntiOperationsProfile = ({ react, data, profile, height, filters, setDataMask }) => {
    const { createElement: h } = react;
    return profile.kind === 'map'
      ? h(ProvinceMap, { react, data, names: profile.labels, chartHeight: height, filters, setDataMask })
      : h(GradeChart, { react, data, grades: profile.labels, chartHeight: height });
  };
})();
