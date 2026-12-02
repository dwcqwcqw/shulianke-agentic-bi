function yuntiPieColumns(groupby, getLabel) {
  const seen = new Set();
  return groupby.filter(column => {
    const label = getLabel(column);
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
}

function yuntiFitPie(options, width, height) {
  const series = options.series[0];
  const legend = options.legend;
  const outside = series.label.position === 'outer';
  const compact = width < 540 || height < 300;
  if (outside || compact) {
    const [inner, outer] = series.radius.map(parseFloat);
    const limit = compact && outside && !legend.show ? 46 : compact ? 52 : 60;
    if (outer > limit) series.radius = [Math.round(inner / outer * limit) + '%', limit + '%'];
  }

  if (legend.show) {
    const lineLength = Math.min(26, Math.max(8, Math.floor((width - 54) / 13)));
    legend.formatter = name => {
      const characters = Array.from(name);
      if (characters.length <= lineLength) return name;
      const lines = [];
      for (let offset = 0; offset < characters.length; offset += lineLength) {
        lines.push(characters.slice(offset, offset + lineLength).join(''));
      }
      return lines.join('\n');
    };
    if (compact) {
      legend.selector = false;
      if (legend.orient === 'horizontal' && legend.data.length <= 8 &&
          legend.data.every(name => Array.from(name).length <= lineLength)) {
        const rowLimit = Math.max(0, width - 20);
        let rows = 1;
        let used = 0;
        for (const name of legend.data) {
          const itemWidth = Array.from(name).reduce((size, char) =>
            size + (char.codePointAt(0) > 255 ? 13 : 8), 29);
          if (used && used + itemWidth > rowLimit) {
            rows += 1;
            used = 0;
          }
          used += itemWidth;
        }
        if (height - rows * 20 >= 105) {
          Object.assign(legend, { type: 'plain', width: rowLimit, itemWidth: 12, itemGap: 9 });
          const edge = legend.bottom == null ? 'top' : 'bottom';
          series[edge] = Math.max(Number(series[edge]) || 0, rows * 20 + 14);
        }
      }
    }
  }

  if (!outside || !series.label.show) return;
  if (compact && legend.show) {
    Object.assign(series.label, {
      position: 'inner', color: '#fff', textBorderColor: '#29344b', textBorderWidth: 2,
      formatter: ({ percent }) => Number.isFinite(percent) && percent >= 5 ? percent.toFixed(0) + '%' : '',
    });
    series.labelLine.show = false;
  } else {
    Object.assign(series.label, {
      alignTo: 'edge',
      edgeDistance: 8,
      width: Math.max(40, Math.floor(width * .21)),
      overflow: 'breakAll',
      fontSize: 12,
    });
    if (series.labelLine.show) Object.assign(series.labelLine, { length: 9, length2: 6 });
  }
}
