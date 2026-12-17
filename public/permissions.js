const roleNames = { admin: '内部 · 管理员', internal: '内部 · 普通员工', merchant: '商家账号', personal: '个人账号' };
const $ = id => document.getElementById(id);

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function associationPicker(options, names, checked, productLabel) {
  const box = node('div', undefined, 'scope-associations');
  const limit = node('input');
  limit.type = 'checkbox';
  limit.checked = Boolean(checked);
  const toggle = node('label');
  toggle.append(limit, document.createTextNode('限定商家和' + productLabel));
  box.append(toggle);
  const merchants = node('div', undefined, 'scope-merchants');
  const optionsByMerchant = [];
  function draw() {
    merchants.hidden = !limit.checked;
  }
  for (const [id, products] of Object.entries(options)) {
    const panel = node('details', undefined, 'scope-merchant');
    const name = node('summary', names[id]);
    const count = node('span', undefined, 'scope-count');
    name.append(count);
    panel.append(name);
    const choices = node('fieldset', undefined, 'scope-fields');
    const inputs = products.map(product => {
      const input = node('input');
      input.type = 'checkbox';
      input.value = product;
      input.checked = checked?.[id]?.includes(product) ?? false;
      const label = node('label');
      label.append(input, document.createTextNode(product));
      choices.append(label);
      return input;
    });
    const full = node('input');
    full.type = 'checkbox';
    full.checked = checked?.[id]?.includes('*') ?? false;
    const all = node('label');
    all.append(full, document.createTextNode('该商家全部' + productLabel));
    const value = () => full.checked ? ['*'] : inputs.filter(input => input.checked).map(input => input.value);
    const refresh = () => {
      choices.hidden = full.checked;
      count.textContent = full.checked ? '全部' + productLabel : value().length + ' 项已选';
      box.dispatchEvent(new Event('rowchange', { bubbles: true }));
    };
    panel.append(all, choices);
    panel.addEventListener('change', refresh);
    merchants.append(panel);
    optionsByMerchant.push([id, value]);
    refresh();
  }
  limit.addEventListener('change', draw);
  limit.addEventListener('change', () => box.dispatchEvent(new Event('rowchange', { bubbles: true })));
  box.append(merchants);
  draw();
  return {
    box, limit,
    require(value) {
      if (value) limit.checked = true;
      limit.disabled = value;
      draw();
    },
    read() {
      if (!limit.checked) return undefined;
      return Object.fromEntries(optionsByMerchant.flatMap(([id, value]) => value().length ? [[id, value()]] : []));
    },
  };
}

const settlementSales = ['sales_received', 'sales_refund', 'net_sales'];
const settlementProductDimensions = ['day', 'month', 'quarter', 'year', 'grade', 'merchant',
  'business_unit', 'category', 'sold_product'];

export function permissionGroups(id, section, allowed) {
  const dimensions = { ...section.dimensions };
  const groups = [];
  const add = (title, fields, note) => {
    const items = Object.entries(fields).filter(([key]) => !allowed || allowed.includes(key));
    if (items.length) groups.push([title, items, note]);
  };
  if (section.teams) add('授权团队', section.teams, '八腕智能仅含企微数据。');
  for (const group of section.groups ?? [{ label: '指标', keys: Object.keys(section.metrics) }]) {
    const fields = Object.fromEntries(group.keys.map(k => [k, section.metrics[k]]));
    // In other modules "by" describes compatible metrics, not checkbox placement.
    if (id === 'payment') {
      for (const key of group.by ?? []) {
        if (!Object.hasOwn(dimensions, key)) continue;
        fields[key] = dimensions[key];
        delete dimensions[key];
      }
    }
    add(group.label, fields, group.note);
  }
  add('查看维度', dimensions, id === 'payment' ? '' : '仅显示与已授权指标匹配的分组。');
  return groups;
}

export function scopePicker(host, catalog, values = {}, ceiling, rowOptions, selectAll) {
  host.replaceChildren();
  const groups = [];
  const enabledOptions = () => groups.flatMap(({ options }) => options.filter(input => !input.disabled));
  const refreshAll = () => {
    if (!selectAll) return;
    const enabled = enabledOptions();
    selectAll.disabled = !enabled.length;
    selectAll.textContent = enabled.length && enabled.every(input => input.checked) ? '全部撤销' : '全选';
  };
  for (const [id, section] of Object.entries(catalog)) {
    if (ceiling && !ceiling[id]?.length) continue;
    const panel = node('details', undefined, 'scope-module');
    const summary = node('summary');
    const count = node('span', undefined, 'scope-count');
    summary.append(node('strong', section.label), count);
    panel.append(summary);
    const controls = node('div', undefined, 'scope-controls');
    const options = [];
    const buttons = [];
    for (const [title, items, note] of permissionGroups(id, section, ceiling?.[id])) {
      const group = node('fieldset', undefined, 'scope-fields');
      const legend = node('legend', title);
      const switchGroup = node('button', '全选', 'scope-group-toggle');
      switchGroup.type = 'button';
      switchGroup.setAttribute('aria-label', title + '全选或取消');
      const members = [];
      switchGroup.addEventListener('click', () => {
        const enabled = members.filter(input => !input.disabled);
        const checked = !enabled.every(input => input.checked);
        for (const input of enabled) input.checked = checked;
        refresh();
      });
      buttons.push({ members, switchGroup });
      legend.append(switchGroup);
      group.append(legend);
      if (note) group.append(node('small', note, 'scope-note'));
      for (const [field, caption] of items) {
        const label = node('label');
        const input = node('input');
        input.type = 'checkbox';
        input.value = field;
        input.checked = values[id]?.includes(field) ?? false;
        label.append(input, document.createTextNode(caption));
        group.append(label);
        members.push(input);
        options.push(input);
      }
      controls.append(group);
    }
    const button = node('button', '全选', 'outline action-button scope-select-all');
    button.type = 'button';
    let associations;
    const message = node('div', '', 'scope-warning');
    message.setAttribute('role', 'status');
    const picked = key => options.some(i => i.value === key && i.checked);
    let issue = '';
    const refresh = () => {
      const limited = associations?.limit.checked;
      const partial = id === 'settlement' && limited && Object.values(associations.read()).some(items => !items.includes('*'));
      for (const input of options) {
        const key = input.value;
        const incompatible = (partial && ![...settlementSales, ...settlementProductDimensions].includes(key)) ||
          (limited && (section.platformKeys?.includes(key) || ['application', 'province', 'profile_grade', 'subject'].includes(key))) ||
          (section.liveKeys?.includes(key) && picked('team_bawan') && !picked('team_shulianke'));
        input.disabled = Boolean(incompatible);
        if (input.disabled) input.checked = false;
      }
      for (const { members, switchGroup } of buttons) {
        const active = members.filter(i => !i.disabled);
        switchGroup.disabled = !active.length;
        switchGroup.textContent = !active.length ? '不适用' : active.every(i => i.checked) ? '取消全选' : '全选';
      }
      const total = options.filter(input => input.checked).length;
      issue = '';
      const missing = [...new Set(Object.entries(section.dependencies ?? {})
        .filter(([k, dim]) => picked(k) && !picked(dim)).map(([, dim]) => dim))];
      if (id === 'payment' && picked('lead_product') && !picked('merchant')) missing.unshift('merchant');
      if (missing.length) issue = '还需勾选「' + missing.map(k => section.dimensions[k]).join('」「') + '」。';
      else if (total && section.teams && !Object.keys(section.teams).some(picked)) issue = '请选择授权团队。';
      else if (picked('value_period') && !picked('value_per_fan') && !picked('rebate_total')) issue = '趋势周期需要单粉产值或返点收入。';
      else if (id !== 'payment' && section.groups) {
        const invalid = Object.keys(section.dimensions).filter(k => picked(k) &&
          !(section.only?.[k] ?? section.groups.filter(g => g.by.includes(k)).flatMap(g => g.keys)).some(picked));
        if (invalid.length) issue = '「' + invalid.map(k => section.dimensions[k]).join('、') + '」缺少可分组的指标。';
      }
      message.replaceChildren();
      if (issue) {
        message.append(node('span', issue));
        if (missing.length && missing.every(dim => options.some(i => i.value === dim))) {
          const include = node('button', '补选所需维度', 'scope-group-toggle');
          include.type = 'button';
          include.onclick = () => {
            for (const input of options) if (missing.includes(input.value) && !input.disabled) input.checked = true;
            refresh();
          };
          message.append(include);
        }
      } else if (partial) message.textContent = '限定具体售卖商品后，仅可授权销售收款、退款和净销售收入。';
      else if (id === 'channels' && limited) message.textContent = '限定商家时，仅可授权商家访客与导粉数据。';
      else if (id === 'channels') message.textContent = '平台、渠道和画像覆盖全部商家，请单独确认授权范围。';
      count.textContent = total ? total + ' 项已选' : '未授权';
      button.textContent = total === options.filter(input => !input.disabled).length ? '取消全选' : '全选';
      refreshAll();
    };
    button.addEventListener('click', () => {
      const enabled = options.filter(input => !input.disabled);
      const checked = !enabled.every(input => input.checked);
      for (const input of enabled) input.checked = checked;
      refresh();
    });
    controls.prepend(button);
    controls.addEventListener('change', refresh);
    controls.prepend(message);
    // Keep the corrective action reachable even when a long section is scrolled.
    message.setAttribute('aria-live', 'polite');
    if (rowOptions) {
      associations = associationPicker(rowOptions.options[id] ?? {}, rowOptions.merchantNames, rowOptions.values[id],
        id === 'payment' ? '在售商品' : '商品');
      controls.append(associations.box);
      associations.box.addEventListener('rowchange', refresh);
    }
    panel.append(controls);
    host.append(panel);
    groups.push({ id, options, metrics: section.metrics, associations, refresh, problem: () => issue, panel, message });
    refresh();
  }
  if (selectAll) {
    selectAll.onclick = () => {
      const enabled = enabledOptions();
      const checked = !enabled.every(input => input.checked);
      for (const input of enabled) input.checked = checked;
      for (const group of groups) group.refresh();
    };
    refreshAll();
  }
  return {
    requireRows(required) {
      for (const group of groups) { group.associations?.require(required); group.refresh(); }
    },
    fields() {
      return Object.fromEntries(groups.flatMap(({ id, options, metrics, problem, panel, message }) => {
        if (problem()) {
          panel.open = true;
          message.scrollIntoView({ block: 'nearest' });
          throw new Error(catalog[id].label + ' · ' + problem());
        }
        const fields = options.filter(input => input.checked && !input.disabled).map(input => input.value);
        if (!fields.length) return [];
        if (!fields.some(key => Object.hasOwn(metrics, key))) {
          throw new Error(catalog[id].label + '需要至少选择一个指标。');
        }
        return [[id, fields]];
      }));
    },
    rows(fields, enabled) {
      return Object.fromEntries(groups.flatMap(({ id, associations }) => {
        if (!fields[id]) return [];
        const rows = associations?.read();
        if (!rows) return [];
        if (!Object.keys(rows).length) {
          if (enabled) throw new Error(catalog[id].label + '需要选择商家及其商品。');
          return [];
        }
        return [[id, rows]];
      }));
    },
  };
}

function scopeCaption(fields, catalog) {
  return Object.entries(fields).map(([key, values]) => catalog[key].label + ' ' + values.length + ' 项').join('、') || '—';
}

function action(text, handler) {
  const button = node('button', text, 'outline action-button');
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

export function permissionsView(api, onPasswordChanged) {
  const accounts = $('permissions-accounts');
  const editor = $('account-editor');
  const form = $('account-editor-form');
  const passwordForm = $('account-password-form');
  const keyForm = $('mcp-key-form');
  const names = form.elements;
  let catalog;
  let editing;
  let user;
  let accountFields;
  let keyFields;
  let keyCatalog;
  let rowCatalog;
  let revoking;

  function roleChanged() {
    const admin = names.role.value === 'admin';
    $('account-scope').hidden = admin;
    $('account-full-scope').hidden = !admin;
    accountFields?.requireRows(names.role.value === 'merchant');
  }

  function edit(account) {
    editing = account;
    form.reset();
    $('account-editor-title').textContent = account ? '编辑账号权限' : '新增账号';
    names.username.value = account?.username ?? '';
    names.username.readOnly = Boolean(account);
    names.name.value = account?.name ?? '';
    names.role.value = account?.role ?? 'internal';
    names.role.disabled = Boolean(account?.primaryAdmin || account?.role === 'personal' || account?.id === user.id);
    names.role.querySelector('[value="personal"]').hidden = account?.role !== 'personal';
    names.enabled.checked = account?.enabled ?? true;
    names.enabled.disabled = Boolean(account?.primaryAdmin || account?.id === user.id);
    names.mcpEnabled.checked = account?.mcpEnabled ?? false;
    names.password.hidden = account?.role === 'personal' || (account?.primaryAdmin && account.id !== user.id);
    names.password.parentElement.hidden = names.password.hidden;
    names.password.required = !account;
    names.password.placeholder = account ? '留空则保留原密码' : '至少 12 个字符';
    const values = { ...(account?.rowGrants ?? {}) };
    if (account?.role === 'merchant' && !Object.keys(values).length && account.merchants?.length === 1) {
      const [merchant] = account.merchants;
      for (const id of account.sections) values[id] = { [merchant]: ['*'] };
    }
    accountFields = scopePicker($('account-fields'), catalog.fields, account?.fields, undefined,
      { ...rowCatalog, values }, $('account-fields-all'));
    roleChanged();
    $('account-editor-status').textContent = '';
    editor.showModal();
  }

  $('new-bi-account').addEventListener('click', () => { if (catalog) edit(null); });
  names.role.addEventListener('change', roleChanged);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      const fields = names.role.value === 'admin' ? {} : accountFields.fields();
      const updated = await (await api('/api/admin/accounts', {
        username: names.username.value, name: names.name.value, role: names.role.value,
        enabled: names.enabled.checked, password: names.password.value, revision: editing?.revision,
        fields, rowGrants: accountFields.rows(fields, names.enabled.checked), mcpEnabled: names.mcpEnabled.checked,
      })).json();
      editor.close();
      if (updated.id === user.id) {
        location.reload();
        return;
      }
      $('permissions-status').textContent = '账号权限已保存。';
      await loadAccounts();
    } catch (error) { $('account-editor-status').textContent = error.message; }
    finally { button.disabled = false; }
  });
  editor.addEventListener('close', () => form.reset());

  passwordForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    const data = new FormData(passwordForm);
    button.disabled = true;
    try {
      if (data.get('next') !== data.get('confirm')) throw new Error('两次输入的新密码不同。');
      await api('/api/auth/password', { current: data.get('current'), next: data.get('next') });
      passwordForm.reset();
      onPasswordChanged();
    } catch (error) { $('account-password-status').textContent = error.message; }
    finally { button.disabled = false; }
  });

  async function loadAccounts() {
    try {
      [catalog, rowCatalog] = await Promise.all(['/api/admin/accounts', '/api/admin/merchant-products']
        .map(async path => (await api(path)).json()));
      accounts.replaceChildren(...catalog.accounts.map(account => {
        const row = node('tr');
        const values = [account.name, account.username, roleNames[account.role],
          account.role === 'admin' ? '全部' : scopeCaption(account.fields, catalog.fields),
          account.mcpEnabled ? '已开通' : '未开通', account.enabled ? '启用' : '停用'];
        row.append(...values.map(value => node('td', value)));
        const cell = node('td');
        cell.append(action('编辑', () => edit(account)));
        row.append(cell);
        return row;
      }));
      $('new-bi-account').disabled = false;
    } catch (error) { $('permissions-status').textContent = error.message; }
  }

  const keyEditor = $('mcp-key-editor');
  const keyResult = $('mcp-key-result');
  const keyRevoke = $('mcp-key-revoke');
  const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
  async function loadKeys() {
    try {
      const result = await (await api('/api/mcp/keys')).json();
      keyCatalog = result.fields;
      $('mcp-keys').replaceChildren(...result.keys.map(key => {
        const row = node('tr');
        const fields = Object.fromEntries(Object.entries(key.fields).flatMap(([id, fields]) => {
          const current = fields.filter(field => user.fields[id]?.includes(field));
          return current.some(field => Object.hasOwn(keyCatalog[id].metrics, field)) ? [[id, current]] : [];
        }));
        const values = [key.label, key.prefix + '…', scopeCaption(fields, keyCatalog), date.format(new Date(key.created_at))];
        row.append(...values.map(value => node('td', value)));
        const cell = node('td');
        cell.append(action('撤销', () => {
          revoking = key;
          $('mcp-revoke-name').textContent = key.label + ' 将立即失效。';
          $('mcp-revoke-status').textContent = '';
          keyRevoke.showModal();
        }));
        row.append(cell);
        return row;
      }));
      $('new-mcp-key').disabled = !Object.keys(user.fields).length;
      if (!result.keys.length) $('mcp-status').textContent = '暂无 Key。';
    } catch (error) { $('mcp-status').textContent = error.message; }
  }

  $('new-mcp-key').addEventListener('click', () => {
    keyForm.reset();
    keyFields = scopePicker($('mcp-fields'), keyCatalog, {}, user.fields);
    $('mcp-form-status').textContent = '';
    keyEditor.showModal();
  });
  keyForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      const result = await (await api('/api/mcp/keys', {
        label: keyForm.elements.label.value, fields: keyFields.fields(),
      })).json();
      keyEditor.close();
      $('mcp-token').value = result.token;
      $('mcp-copy-status').textContent = '';
      keyResult.showModal();
      $('mcp-status').textContent = '';
      await loadKeys();
    } catch (error) { $('mcp-form-status').textContent = error.message; }
    finally { button.disabled = false; }
  });
  keyResult.addEventListener('close', () => { $('mcp-token').value = ''; });
  $('mcp-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('mcp-token').value);
      $('mcp-copy-status').textContent = '已复制。';
    } catch {
      $('mcp-token').select();
      $('mcp-copy-status').textContent = '请复制已选中的 Key。';
    }
  });
  $('mcp-revoke').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api('/api/mcp/keys/' + revoking.id, {}, undefined, 'DELETE');
      keyRevoke.close();
      $('mcp-status').textContent = 'Key 已撤销。';
      await loadKeys();
    } catch (error) { $('mcp-revoke-status').textContent = error.message; }
    finally { button.disabled = false; }
  });

  return account => {
    user = account;
    $('account-summary-name').textContent = account.name;
    $('account-summary-role').textContent = roleNames[account.role];
    $('account-summary-username').textContent = account.username;
    $('permissions-admin').hidden = account.role !== 'admin';
    $('permissions-mcp').hidden = !account.mcpEnabled;
    if (account.role === 'admin') void loadAccounts();
    if (account.mcpEnabled) {
      $('mcp-endpoint').value = new URL('/mcp', location.origin).href;
      void loadKeys();
    }
  };
}
