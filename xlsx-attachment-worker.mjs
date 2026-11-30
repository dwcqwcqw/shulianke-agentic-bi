import { parentPort, workerData } from 'node:worker_threads';
import { unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/universal';

try {
  const { bytes, budget } = workerData;
  let files = 0;
  let expanded = 0;
  let tooLarge = false;
  unzipSync(bytes, {
    filter({ name, size, originalSize }) {
      expanded += Math.max(size, originalSize);
      if (++files > 128 || expanded > 12 * 1024 * 1024) {
        tooLarge = true;
        return false;
      }
      if (!/^[a-z0-9_./\[\]-]+$/i.test(name) || name.startsWith('/') || name.split('/').includes('..')) throw new Error();
      return false; // Validate the archive directory before unpacking.
    },
  });
  if (tooLarge) parentPort.postMessage({ tooLarge });
  else {
    const sheets = await readWorkbook(bytes);
    const perSheet = Math.floor(budget / Math.max(1, sheets.length));
    const preview = sheets.map(({ sheet, data }) => {
      let used = 0;
      const rows = [];
      for (const row of data) {
        const size = JSON.stringify(row).length + 1;
        if (used + size > perSheet) break;
        rows.push(row);
        used += size;
      }
      return { sheet, rowCount: data.length, rows, truncated: data.length > rows.length };
    });
    parentPort.postMessage({ source: { sheets: preview, truncated: preview.some(sheet => sheet.truncated) } });
  }
} catch {
  parentPort.postMessage({});
}
