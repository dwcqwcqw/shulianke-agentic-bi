import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';

export const dataPluginId = 'data-analytics@openai-curated-remote';

export class CodexConnection extends EventEmitter {
  #process;
  #ready;
  #sequence = 0;
  #pending = new Map();

  constructor(bin, cwd) {
    super();
    this.bin = bin;
    this.cwd = cwd;
  }

  async start() {
    if (this.#ready) return this.#ready;
    const child = spawn(this.bin, [
      'app-server', '--listen', 'stdio://',
      '-c', 'approval_policy="never"',
      '-c', 'features.hooks=false',
    ], { cwd: this.cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    this.#process = child;
    createInterface({ input: child.stdout }).on('line', line => {
      try { this.#receive(JSON.parse(line)); } catch (error) { this.emit('diagnostic', error); }
    });
    const disconnected = () => {
      if (this.#process !== child) return;
      this.#process = undefined;
      this.#ready = undefined;
      for (const request of this.#pending.values()) request.reject(new Error('Codex 连接已关闭。'));
      this.#pending.clear();
      this.emit('disconnect');
    };
    child.on('error', disconnected);
    child.stdin.on('error', disconnected);
    child.on('close', disconnected);
    this.#ready = this.#request('initialize', {
      clientInfo: { name: 'data_studio', title: '云梯Agentic BI', version: '1.1.0' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    }, 15000).then(() => this.#send({ method: 'initialized' })).catch(error => {
      child.kill();
      disconnected();
      throw error;
    });
    return this.#ready;
  }

  async call(method, params, timeout) {
    await this.start();
    return this.#request(method, params, timeout);
  }

  respondToTool(id, result) {
    this.#send({ id, result });
  }

  close() {
    this.#process?.kill();
  }

  #send(message) {
    const input = this.#process?.stdin;
    if (!input?.writable) throw new Error('Codex 未运行。');
    input.write(JSON.stringify(message) + '\n');
  }

  #request(method, params, timeout = 20000) {
    return new Promise((resolve, reject) => {
      const id = ++this.#sequence;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(method + ' 超时。'));
      }, timeout);
      this.#pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      try {
        this.#send({ id, method, params });
      } catch (error) {
        this.#pending.get(id).reject(error);
        this.#pending.delete(id);
      }
    });
  }

  #receive(message) {
    if (message.method) {
      if (Object.hasOwn(message, 'id')) {
        if (message.method === 'item/tool/call' && this.emit('tool', message.id, message.params)) return;
        this.#send({
          id: message.id,
          error: { code: -32000, message: 'This local client does not approve interactive or external actions.' },
        });
      } else {
        this.emit('notification', message.method, message.params);
      }
      return;
    }
    const request = this.#pending.get(message.id);
    if (!request) return;
    this.#pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  }
}
