import { chromium } from 'playwright-core';

const printStyle = `
  html, body { background: #fff; }
  @media print {
    body { padding: 0; }
    body.inline header { display: block; }
    header, .drawing, .native-chart-print, tr { break-inside: avoid; }
    .chart-card-heading { break-after: avoid; }
    .chart-edit, details:not([open]) { display: none; }
    .chart-card-heading h2 { padding-top: 0; }
    .data-table { overflow: visible; }
    th, td { overflow-wrap: anywhere; }
    .native-chart-print { display: block; width: 100%; height: auto; }
  }
`;

export async function generateReportPdf(previewUrl, nativeAccess) {
  const workbench = new URL(previewUrl).origin;
  const engine = nativeAccess ? new URL(nativeAccess.action ?? nativeAccess.url).origin : null;
  const browser = await chromium.launch({ channel: 'chrome', timeout: 15000 });
  try {
    // Keep chart layout width aligned with the A4 content area before Chrome paginates it.
    const context = await browser.newContext({ viewport: { width: 688, height: 950 }, deviceScaleFactor: 2 });
    if (nativeAccess?.action) {
      const login = await context.request.post(nativeAccess.action, {
        form: { ticket: nativeAccess.ticket }, headers: { Origin: workbench }, maxRedirects: 0, timeout: 10000,
      });
      if (login.status() !== 303) throw new Error('图表导出会话未能打开。');
    }
    await context.route('**/*', route => {
      const address = new URL(route.request().url());
      return route.request().url() === previewUrl || address.origin === engine ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const response = await page.goto(previewUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (!response?.ok()) throw new Error('报表预览未能打开。');
    await page.addStyleTag({ content: printStyle });

    const frames = page.locator('iframe.native-saved-chart');
    const snapshots = [];
    for (const frame of await frames.all()) {
      const chart = frame.contentFrame().locator('[data-test="slice-container"]');
      await chart.locator('> div > *').first().waitFor({ state: 'visible' });
      await chart.evaluate(async element => {
        await document.fonts.ready;
        const canvases = Array.from(element.querySelectorAll('canvas'));
        if (!canvases.length) return;
        // Canvas animations are independent of the CSS animations disabled by screenshot().
        const start = performance.now();
        let lastPaint = '';
        let unchangedSince = start;
        while (performance.now() - start < 2700) {
          await new Promise(resolve => setTimeout(resolve, 130));
          const now = performance.now();
          let paint;
          try { paint = canvases.map(canvas => canvas.toDataURL()).join(); }
          catch { break; }
          if (paint !== lastPaint) {
            lastPaint = paint;
            unchangedSince = now;
          }
          if (now - start >= 650 && now - unchangedSince >= 350) break;
        }
      });
      const image = await frame.screenshot({ animations: 'disabled' });
      snapshots.push('data:image/png;base64,' + image.toString('base64'));
    }
    await frames.evaluateAll(async (elements, images) => {
      await Promise.all(elements.map(async (frame, index) => {
        const image = new Image();
        image.className = 'native-chart-print';
        image.alt = frame.title;
        image.src = images[index];
        await image.decode();
        frame.replaceWith(image);
      }));
    }, snapshots);
    await page.evaluate(async () => { await document.fonts.ready; });
    return await page.pdf({ format: 'A4', printBackground: true, margin: {
      top: '12mm', bottom: '12mm', left: '14mm', right: '14mm',
    } });
  } finally {
    await browser.close();
  }
}
