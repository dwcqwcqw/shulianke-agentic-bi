import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const marketplaceName = 'openai-curated-remote';

function identity(plugin) {
  return {
    id: plugin.id,
    name: plugin.interface?.displayName || plugin.name,
    description: plugin.interface?.shortDescription || '',
    version: plugin.localVersion || plugin.version || null,
    enabled: Boolean(plugin.installed && plugin.enabled),
  };
}

function connectUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {}
  return null;
}

export class PluginLibrary {
  #installed = new Map();
  #matches = new Map();
  #adding = new Set();
  #refreshing;

  constructor(codex, file, defaultId, version) {
    this.codex = codex;
    this.file = file;
    this.defaultId = defaultId;
    this.entries = [{ id: defaultId, name: 'Data', description: '分析数据、诊断指标和生成报告。', version }];
    try {
      const entries = JSON.parse(readFileSync(file, 'utf8'));
      this.entries.push(...entries.filter(entry => entry.id !== defaultId));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  entriesForApp() {
    return this.entries.map(entry => {
      const local = this.#installed.get(entry.id);
      return {
        ...entry, ...local,
        description: entry.id === this.defaultId ? entry.description : local?.description || entry.description,
        enabled: local?.enabled ?? false,
      };
    });
  }

  async refresh() {
    if (this.#refreshing) return this.#refreshing;
    this.#refreshing = this.codex.call('plugin/installed', {}, 28000).then(({ marketplaces }) => {
      this.#installed = new Map(marketplaces.flatMap(marketplace => marketplace.plugins)
        .filter(item => item.installed).map(item => [item.id, identity(item)]));
      return this.entriesForApp();
    }).finally(() => { this.#refreshing = null; });
    return this.#refreshing;
  }

  async search(query) {
    await this.refresh();
    const now = Date.now();
    for (const [id, match] of this.#matches) {
      if (match.expires < now) this.#matches.delete(id);
    }
    const eligible = new Map();
    const term = query.toLowerCase();
    let exact = false;
    for (const installed of this.#installed.values()) {
      if (!installed.id.endsWith('@' + marketplaceName)) continue;
      const keys = [installed.name.toLowerCase(), installed.id.split('@')[0].toLowerCase()];
      if (!keys.some(value => value.includes(term))) continue;
      if (keys.includes(term) && installed.enabled) exact = true;
      const added = this.entries.some(entry => entry.id === installed.id);
      this.#matches.set(installed.id, { plugin: null, expires: now + 15 * 60_000 });
      eligible.set(installed.id, { ...installed, installed: true, added, action: added ? 'added' : installed.enabled ? 'add' : 'official' });
    }
    if (exact) return [...eligible.values()];
    let result;
    try {
      result = await this.codex.call('plugin/search', { searchTerm: query, scope: 'global', limit: 12 }, 30000);
    } catch (error) {
      if (eligible.size) return [...eligible.values()];
      throw error;
    }
    for (const item of result.data) {
      if (item.marketplaceName !== marketplaceName || item.marketplacePath) continue;
      const { plugin } = item;
      const installed = this.#installed.get(plugin.id);
      const added = this.entries.some(entry => entry.id === plugin.id);
      const canInstall = plugin.availability === 'AVAILABLE' && plugin.installPolicy !== 'NOT_AVAILABLE';
      this.#matches.set(plugin.id, { plugin, expires: now + 15 * 60_000 });
      eligible.set(plugin.id, {
        ...identity(plugin), ...installed,
        installed: Boolean(installed),
        added,
        action: added ? 'added' : installed?.enabled ? 'add' : canInstall && !installed && !plugin.mustShowInstallationInterstitial ? 'install' : 'official',
      });
    }
    return [...eligible.values()];
  }

  async add(id) {
    if (this.entries.some(entry => entry.id === id)) return this.entriesForApp();
    if (this.#adding.has(id)) throw new Error('此插件正在添加，请稍等。');
    const match = this.#matches.get(id);
    if (!match || match.expires < Date.now()) throw new Error('请先在插件目录搜索并选择插件。');
    this.#adding.add(id);
    try {
      const { plugin } = match;
      await this.refresh();
      let entry = this.#installed.get(id);
      let apps = [];
      if (!entry?.enabled) {
        if (!plugin || entry || plugin.mustShowInstallationInterstitial || plugin.availability !== 'AVAILABLE' || plugin.installPolicy === 'NOT_AVAILABLE') {
          throw new Error('此插件需要在 ChatGPT 中安装或启用。');
        }
        const installed = await this.codex.call('plugin/install', {
          pluginName: plugin.name, remoteMarketplaceName: marketplaceName, installAttemptId: randomUUID(),
        }, 60000);
        apps = (installed.appsNeedingAuth ?? []).map(app => ({ name: app.name, url: connectUrl(app.installUrl) }));
        await this.refresh().catch(() => {});
        entry = this.#installed.get(id) ?? { ...identity(plugin), enabled: false };
      }
      this.entries.push({ ...entry, apps });
      try {
        const temporary = this.file + '.' + randomUUID();
        writeFileSync(temporary, JSON.stringify(this.entries), { mode: 0o600 });
        renameSync(temporary, this.file);
      } catch (error) {
        this.entries = this.entries.filter(item => item.id !== id);
        throw error;
      }
      return this.entriesForApp();
    } finally {
      this.#adding.delete(id);
    }
  }
}
