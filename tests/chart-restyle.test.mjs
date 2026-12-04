import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chartTypeAdvice, commitReports, editableReportPreview, prepareChartRestyle, reportChartTargets, reportPageWithUpdate } from '../brain.mjs';
import { asksForChartOptions, explicitChartRestyle, parseVisualPlan, resolveRestyleTarget } from '../chat-context.mjs';

test('a change of chart type targets the original card and keeps its complete data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'report-restyle-'));
  try {
    await mkdir(join(directory, 'outputs'));
    const session = '743b35f5-42b8-4a0b-b49b-e621fcd3ec15';
    const report = 'report-985135fd-e2a7-4d9d-9914-5bc38162be7d.html';
    const rows = [{ label: '配套资源页', value: 3229 }, { label: '图书扫码', value: 1830 }];
    const config = { chart_type: 'xy', kind: 'area', x: { name: 'label', label: '来源场景' },
      y: [{ name: 'value', label: '新增企微用户' }], filters: [{ value: '配套资源页' }] };
    const chart = { title: '各来源场景导粉量排名', datasetId: 'personal-demo-overview', config, rows };
    const second = { title: '另一张图', datasetId: 'personal-demo-overview',
      config: { chart_type: 'table' }, rows: [{ channel: '直播' }] };
    const metadata = { name: report, title: '经营报表', mode: 'split', cardOrder: [1, 0],
      charts: [chart, second], edits: [{ title: chart.title, index: 0 }, { title: second.title, index: 1 }] };
    const html = '<html><body><section><h2>' + chart.title + '</h2><svg class="mark-area"></svg></section>' +
      '<section><h2>' + second.title + '</h2><p>保留</p></section></body></html>';
    commitReports(directory, [{ html, metadata }]);
    const targets = new Map(reportChartTargets(directory, session, report, '明确引用')
      .map((target, index) => [String(index), target]));
    const request = explicitChartRestyle('把这张图从面积图改成柱状图，数据统计口径保持不变。');
    const target = resolveRestyleTarget(targets, request.subject);
    assert.equal(target.index, 0);
    const advice = chartTypeAdvice(target);
    assert.match(advice, /来源场景.*新增企微用户/);
    assert.match(advice, /横向条形图/);
    assert.match(advice, /明细表/);
    assert.doesNotMatch(advice, /(?:折线|面积)图/);
    assert.equal(await readFile(join(directory, 'outputs', report), 'utf8'), html);
    const change = await prepareChartRestyle(target, request.kind);
    const sortedJson = JSON.stringify(metadata, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).reverse()) : v);
    const saved = reportPageWithUpdate(change, { html, metadata: JSON.parse(sortedJson) });
    assert.equal(saved.result.report, report);
    assert.equal(saved.result.index, 0);
    assert.deepEqual(saved.updated.metadata.charts[0].rows, rows);
    assert.deepEqual(saved.updated.metadata.charts[0].config, { ...config, kind: 'bar' });
    assert.deepEqual(saved.updated.metadata.charts[1], second);
    assert.deepEqual(saved.updated.metadata.cardOrder, [1, 0]);
    assert.throws(() => reportPageWithUpdate(change, saved.updated), /刚被修改/);
    commitReports(directory, [saved.updated]);
    const downloaded = await readFile(join(directory, 'outputs', report), 'utf8');
    const shown = editableReportPreview(downloaded, directory, report, 'http://localhost').html;
    for (const result of [downloaded, shown]) {
      assert.match(result, /class="mark-rect/);
      assert.doesNotMatch(result, /class="mark-area/);
      assert.match(result, /配套资源页/);
      assert.match(result, /图书扫码/);
      assert.match(result, /<p>保留<\/p>/);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('compound changes, negation and new chart requests do not take the original-card shortcut', () => {
  for (const request of ['不要把面积图改成柱状图', '请另画一张柱状图', '把这张图按商家改成柱状图',
    '把面积图改成柱状图，再筛选商家']) assert.equal(explicitChartRestyle(request), null);
  const candidates = new Map(['a', 'b'].map(title => [title,
    { title, location: '当前预览', config: { kind: 'area' } }]));
  assert.equal(resolveRestyleTarget(candidates, '这张面积图'), undefined);
});

test('chart option questions are separate from commands to change a chart', () => {
  for (const question of ['这个还可以改为什么图', '这个还可以改为什么图？？？',
    '这张图还能用哪些图表？', '可以换成哪种图更合适？', '「按场景看导粉量」适合用什么图？',
    '哪种图更合适？']) assert.equal(asksForChartOptions(question), true, question);

  for (const command of ['把这张图改成柱状图', '能帮我改成横向条形图吗？',
    '有哪种图适合看排名，然后把这张图改成横向条形图',
    '把这张图改成柱状图，其他指标可以用什么图',
    '看看用什么图然后直接帮我改']) assert.equal(asksForChartOptions(command), false, command);

  assert.deepEqual(parseVisualPlan({
    layout: 'edit', analysis: 'conversion', resumeIndex: 0, targetRef: 'chart-2',
    chartAdvice: true, styleOnly: true, kind: 'bar',
  }), {
    layout: 'text', chartAdvice: true, analysis: 'general', resumeIndex: null, kind: null, targetRef: 'chart-2',
  });
});
