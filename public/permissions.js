const roleNames = { admin: '平台管理员', internal: '内部账号', merchant: '商家账号', personal: '个人账号' };
const $ = id => document.getElementById(id);

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function checkboxes(fieldset, options, values, name) {
  fieldset.querySelectorAll('label').forEach(label => label.remove());
  for (const [value, text] of Object.entries(options)) {
    const label = node('label');
    const input = node('input');
    input.type = 'checkbox';
    input.name = name;
    input.value = value;
    input.checked = values.includes(value);
    label.append(input, document.createTextNode(text));
    fieldset.append(label);
  }
}

export function permissionsView(api, onPasswordChanged) {
  const accounts = $('permissions-accounts');
  const editor = $('account-editor');
  const form = $('account-editor-form');
  const passwordForm = $('account-password-form');
  const names = form.elements;
  let catalog;
  let editing;

  function edit(account) {
    editing = account;
    form.reset();
    $('account-editor-title').textContent = account ? '编辑账号权限' : '新增账号';
    names.username.value = account?.username ?? '';
    names.username.readOnly = Boolean(account);
    names.name.value = account?.name ?? '';
    names.role.value = account?.role ?? 'merchant';
    names.enabled.checked = account?.enabled ?? true;
    names.password.required = !account;
    names.password.placeholder = account ? '留空则保留原密码' : '至少 12 个字符';
    checkboxes($('account-merchants'), catalog.merchants, account?.merchants ?? [], 'merchants');
    checkboxes($('account-sections'), catalog.sections, account?.sections ?? [], 'sections');
    $('account-editor-status').textContent = '';
    editor.showModal();
  }

  $('new-bi-account').addEventListener('click', () => { if (catalog) edit(null); });
  form.addEventListener('change', event => {
    if (names.role.value !== 'merchant') return;
    const checked = [...$('account-merchants').querySelectorAll('input:checked')];
    const keep = event.target.name === 'merchants' && event.target.checked ? event.target : checked[0];
    for (const input of checked) input.checked = input === keep;
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    const data = new FormData(form);
    try {
      await api('/api/admin/accounts', {
        username: data.get('username'), name: data.get('name'), role: data.get('role'),
        enabled: names.enabled.checked, password: data.get('password'), revision: editing?.revision,
        merchants: data.getAll('merchants'), sections: data.getAll('sections'),
      });
      form.reset();
      editor.close();
      $('permissions-status').textContent = '账号权限已保存，该账号需要重新登录。';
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
      catalog = await (await api('/api/admin/accounts')).json();
      accounts.replaceChildren(...catalog.accounts.map(account => {
        const row = node('tr');
        const values = [
          account.name, account.username, roleNames[account.role],
          account.role === 'admin' ? '全部' : account.merchants.map(id => catalog.merchants[id]).join('、') || '—',
          account.role === 'admin' ? '全部' : account.sections.map(id => catalog.sections[id]).join('、') || '—',
          account.enabled ? '启用' : '停用',
        ];
        row.append(...values.map(value => node('td', value)));
        const action = node('td');
        if (['internal', 'merchant'].includes(account.role)) {
          const button = node('button', '编辑');
          button.type = 'button';
          button.className = 'outline action-button';
          button.addEventListener('click', () => edit(account));
          action.append(button);
        }
        row.append(action);
        return row;
      }));
      $('new-bi-account').disabled = false;
    } catch (error) { $('permissions-status').textContent = error.message; }
  }

  return user => {
    $('account-summary-name').textContent = user.name;
    $('account-summary-role').textContent = roleNames[user.role];
    $('account-summary-username').textContent = user.username;
    $('permissions-admin').hidden = user.role !== 'admin';
    if (user.role === 'admin') void loadAccounts();
  };
}
