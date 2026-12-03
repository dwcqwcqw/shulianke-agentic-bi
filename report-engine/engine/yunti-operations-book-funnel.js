function yuntiBookFunnel(options, width, theme, outbound, orderedSteps, style) {
  const palette = {
    '图书发行量': ['#4834d8', '#9575ff'],
    '扫码量': ['#1658d8', '#43aaff'],
    '加企微量': ['#087db4', '#40ccee'],
    'AI接待量': ['#08766e', '#45ddc4'],
  };
  const live = style === 'live';
  const warm = live || style === 'wecom';
  const gradients = live ? [
    ['#983516', '#de633b'], ['#a64215', '#ec7b3a'], ['#a94f13', '#ef9146'],
    ['#a35e12', '#e7a34a'], ['#876014', '#e0b748'],
  ] : warm ? [
    ['#813e50', '#bb6c77'], ['#934d4a', '#ce846d'],
    ['#a76148', '#dd9a72'], ['#9c6848', '#e8b084'],
  ] : Object.values(palette);
  const names = orderedSteps ?? Object.keys(palette);
  const series = options.series[0];
  const stages = names.map(name => series.data.find(stage => stage.name === name));
  if (stages.some(stage => !stage)) return;

  const number = new Intl.NumberFormat('zh-CN');
  const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const compact = width < 400;
  Object.assign(series, {
    left: '5%',
    right: live ? '54%' : '44%',
    top: 12,
    bottom: 12,
    min: 0,
    max: 100,
    minSize: '17%',
    maxSize: '100%',
    gap: live ? 5 : 7,
    sort: 'none',
    animationDuration: 450,
    data: stages.map((stage, index) => {
      const count = stage.value;
      const previous = stages[index - 1]?.value;
      const conversion = outbound || orderedSteps
        ? (index === 0 ? (orderedSteps ? '起始人数' : '发行基数') : previous ? percent.format(count / previous) : '—') : '';
      const [start, end] = gradients[index];
      return {
        ...stage,
        value: 100 - (live ? 18 : 25) * index,
        count,
        conversion,
        ...(orderedSteps && index > 0 ? { drop: previous - count } : {}),
        itemStyle: {
          ...stage.itemStyle,
          color: {
            type: 'linear', x: 0, y: 0.9, x2: 1, y2: 0.15,
            colorStops: [{ offset: 0, color: start }, { offset: 1, color: end }],
          },
          borderColor: end,
          borderWidth: 1,
          shadowColor: start + '36',
          shadowBlur: 10,
          shadowOffsetY: 3,
        },
      };
    }),
    labelLine: { show: true, length: 18, lineStyle: { color: '#8899b8', width: 1 } },
    labelLayout: { x: Math.round(width * (live ? .52 : .63)), align: 'left' },
    label: {
      show: series.label.show,
      position: 'right',
      formatter: ({ name, data }) =>
        `{stage|${name}}\n{count|${number.format(data.count)}}` +
        (data.conversion ? `  {rate|${live && data.drop !== undefined ? '转化 ' : ''}${data.conversion}}` : '') +
        ((live && data.drop !== undefined) || (orderedSteps && name === '留存企微')
          ? `\n{loss|流失 ${number.format(data.drop)} 人}` : ''),
      rich: {
        stage: { color: theme.colorText, fontSize: compact ? 11 : 12, lineHeight: 17 },
        count: { color: theme.colorText, fontSize: compact ? 14 : 17, fontWeight: 700, lineHeight: 22 },
        loss: { color: '#525f78', fontSize: 11, lineHeight: 16 },
        rate: {
          color: warm ? '#783c0b' : '#2649a3', backgroundColor: warm ? '#fff0df' : '#edf1ff', padding: [3, 5],
          borderRadius: 4, fontSize: compact ? 9 : 10, fontWeight: 600,
        },
      },
    },
  });
  options.tooltip.formatter = ({ name, data }) =>
    `${name}<br>数量 ${number.format(data.count)}` + (data.conversion
      ? '<br>' + (['发行基数', '起始人数'].includes(data.conversion) ? data.conversion : '较上一步 ' + data.conversion) : '') +
      (data.drop === undefined ? '' : '<br>较上一步减少 ' + number.format(data.drop) + ' 人');
}
