import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/universal';

let expandedLimit = false;
try {
  const { path, budget } = workerData;
  const bytes = workerData.bytes ?? await readFile(path);
  let files = 0;
  let expanded = 0;
  unzipSync(bytes, {
    filter({ name, size, originalSize }) {
      expanded += Math.max(size, originalSize);
      if (++files > 128 || expanded > 100 * 1024 * 1024) {
        expandedLimit = true;
        throw new Error();
      }
      if (!/^[a-z0-9_./\[\]-]+$/i.test(name) || name.startsWith('/') || name.split('/').includes('..')) throw new Error();
      return false; // Validate the archive directory before unpacking.
    },
  });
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
} catch {
  parentPort.postMessage({ tooLarge: expandedLimit });
}
