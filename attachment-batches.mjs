import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachmentChunkBytes, attachmentLimit, totalAttachmentBytes } from './public/attachment-limits.js';
import { AttachmentError, attachmentInfo } from './attachments.mjs';

const lifetime = 15 * 60 * 1000;

export class AttachmentBatches {
  #batches = new Map();
  #directory;

  constructor() {
    setInterval(() => this.#sweep(), 60000).unref();
    process.once('exit', () => {
      if (this.#directory) rmSync(this.#directory, { recursive: true, force: true });
    });
  }

  #sweep() {
    for (const batch of this.#batches.values()) {
      if (!batch.busy && batch.expires < Date.now()) this.remove(batch);
    }
  }

  create(session, items) {
    this.#sweep();
    if (!Array.isArray(items) || !items.length || items.length > attachmentLimit) {
      throw new AttachmentError('每轮请选择 1 至 10 个附件。', 413);
    }
    const files = items.map(item => attachmentInfo(item?.name, item?.size));
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (total > totalAttachmentBytes) throw new AttachmentError('本轮附件合计超过 100 MB。', 413);
    const reserved = [...this.#batches.values()].reduce((sum, batch) => sum + batch.total, 0);
    if (this.#batches.size >= 16 || reserved + total > 3 * totalAttachmentBytes) {
      throw new AttachmentError('当前有较多附件正在传输，请稍后重试。', 429);
    }
    if (!this.#directory) this.#directory = mkdtempSync(join(tmpdir(), 'bookln-bi-attachments-'));
    const id = randomUUID();
    const directory = join(this.#directory, id);
    mkdirSync(directory, { mode: 0o700 });
    const batch = { id, directory, session, total, expires: Date.now() + lifetime, busy: false,
      files: files.map((file, index) => ({ ...file, path: join(directory, String(index)), received: 0 })) };
    this.#batches.set(id, batch);
    return id;
  }

  get(id, session) {
    this.#sweep();
    const batch = this.#batches.get(id);
    if (!batch || batch.session !== session) throw new AttachmentError('附件上传已过期，请重新发送。', 404);
    if (batch.busy) throw new AttachmentError('附件正在传输或处理，请稍后重试。', 409);
    return batch;
  }

  async write(batch, index, offset, readChunk) {
    const file = batch.files[index];
    if (!Number.isInteger(index) || !file || !Number.isInteger(offset) || offset < 0 ||
      offset % attachmentChunkBytes !== 0 || offset >= file.size || offset > file.received) {
      throw new AttachmentError('附件分段位置无效，请重新发送。');
    }
    const expected = Math.min(attachmentChunkBytes, file.size - offset);
    batch.busy = true;
    try {
      const bytes = await readChunk(expected);
      if (bytes.length !== expected) throw new AttachmentError('附件分段长度不完整，请重新发送。');
      if (offset === file.received) {
        appendFileSync(file.path, bytes, { mode: 0o600 });
        file.received += bytes.length;
      }
      batch.expires = Date.now() + lifetime;
    } finally {
      batch.busy = false;
    }
  }

  async consume(batch, parse) {
    if (batch.files.some(file => file.received !== file.size)) {
      throw new AttachmentError('附件尚未传输完成，请重新发送。');
    }
    batch.busy = true;
    try { return await parse(batch.files); }
    finally { this.remove(batch); }
  }

  remove(batch) {
    this.#batches.delete(batch.id);
    rmSync(batch.directory, { recursive: true, force: true });
  }
}
