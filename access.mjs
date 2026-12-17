import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

import { allFields, platformKeys, validateSelection, filterFieldsByRows, normalizeFields, normalizeRowGrants, sections } from './report-fields.mjs';

export { sections };
export const merchants = Object.freeze({
  chenyue: '晨阅教育', zhiyuan: '知源课堂', chengguang: '橙光教辅', qingshan: '青杉学习', haixing: '海星成长',
});

export function merchantIds(account, section) {
  return account.rowGrants?.[section] ? Object.keys(account.rowGrants[section]) : account.merchants;
}

export function merchantDimensionOptions(account, section, fields = account.fields[section]) {
  return fields?.includes('merchant')
    ? Object.fromEntries(merchantIds(account, section).map(id => [id, merchants[id]])) : {};
}

const scryptAsync = promisify(scrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
const dummy = '0'.repeat(32) + ':' + '0'.repeat(128);
const hours = 8;
export const loginLifetime = hours * 3600;
const validEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(value);
const roles = ['admin', 'internal', 'merchant', 'personal'];
const appError = (status, message) => Object.assign(new Error(message), { status });

async function makePassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw appError(400, '密码需为 12 至 256 个字符。');
  }
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await scryptAsync(password, salt, 64)).toString('hex');
}

async function verify(password, record = dummy) {
  const [salt, hashed] = record.split(':');
  const guess = await scryptAsync(password, salt, 64);
  return timingSafeEqual(guess, Buffer.from(hashed, 'hex'));
}

// Pre-catalog accounts keep their existing datasets. New sources require explicit grants.
function existingFields(row) {
  if (row.field_grants) return row.field_grants;
  const fields = allFields(row.role === 'personal' ? undefined : row.section_ids);
  if (fields.channels) fields.channels = fields.channels.filter(key =>
    !platformKeys.includes(key) && !['application', 'profile_grade', 'province', 'subject'].includes(key));
  if (fields.payment) fields.payment = fields.payment.filter(key => key !== 'lead_product');
  if (fields.overview) fields.overview = fields.overview.filter(key =>
    !key.startsWith('sale_') && !key.startsWith('cohort_') &&
    !['week', 'sold_product', 'category', 'reception', 'first_age'].includes(key));
  return fields;
}

export function publicAccount(row) {
  const rowGrants = row.role === 'admin' ? {} : row.row_grants ?? {};
  const fields = row.role === 'admin' ? allFields() : { ...filterFieldsByRows(existingFields(row), rowGrants) };
  if (fields.payment && !fields.payment.some(key => key.startsWith('team_'))) {
    fields.payment = [...fields.payment, 'team_shulianke', 'team_bawan'];
  }
  return {
    id: row.id, username: row.username, name: row.display_name, role: row.role,
    merchants: row.role === 'admin' || !row.merchant_ids.length ? Object.keys(merchants) : row.merchant_ids,
    sections: Object.keys(fields), fields, rowGrants, granular: row.role !== 'admin' && row.field_grants !== null,
    mcpEnabled: row.mcp_enabled, enabled: row.enabled, revision: row.revision,
  };
}

export function createAccess(query, initialPasswordHash, administrator = '') {
  let initializing;
  async function initialize() {
    await query(`DO $schema$
      BEGIN
        PERFORM pg_advisory_xact_lock(920251130);
        CREATE SCHEMA IF NOT EXISTS shulianke_bi;
        REVOKE ALL ON SCHEMA shulianke_bi FROM PUBLIC;
        CREATE TABLE IF NOT EXISTS shulianke_bi.accounts (
          id uuid PRIMARY KEY, username text UNIQUE NOT NULL, display_name text NOT NULL,
          password_hash text NOT NULL, role text NOT NULL CHECK (role IN ('admin', 'internal', 'merchant', 'personal')),
          merchant_ids text[] NOT NULL, section_ids text[] NOT NULL,
          enabled boolean NOT NULL DEFAULT true, revision integer NOT NULL DEFAULT 1
        );
        ALTER TABLE shulianke_bi.accounts ADD COLUMN IF NOT EXISTS field_grants jsonb;
        ALTER TABLE shulianke_bi.accounts ADD COLUMN IF NOT EXISTS row_grants jsonb;
        ALTER TABLE shulianke_bi.accounts ADD COLUMN IF NOT EXISTS mcp_enabled boolean NOT NULL DEFAULT false;
        CREATE TABLE IF NOT EXISTS shulianke_bi.mcp_keys (
          id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES shulianke_bi.accounts(id),
          token_hash text UNIQUE NOT NULL, label text NOT NULL, prefix text NOT NULL,
          fields jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS bi_mcp_keys_owner ON shulianke_bi.mcp_keys (account_id);
        CREATE TABLE IF NOT EXISTS shulianke_bi.sessions (
          token_hash text PRIMARY KEY, account_id uuid NOT NULL REFERENCES shulianke_bi.accounts(id),
          expires_at timestamptz NOT NULL
        );
        CREATE INDEX IF NOT EXISTS bi_sessions_user ON shulianke_bi.sessions(account_id);
        CREATE TABLE IF NOT EXISTS shulianke_bi.login_limits (
          bucket text PRIMARY KEY, hits integer NOT NULL, until_at timestamptz NOT NULL
        );
        CREATE TABLE IF NOT EXISTS shulianke_bi.workspace (
          account_id uuid NOT NULL REFERENCES shulianke_bi.accounts(id), revision integer NOT NULL,
          snapshot jsonb NOT NULL, PRIMARY KEY (account_id, revision)
        );
        CREATE TABLE IF NOT EXISTS shulianke_bi.chat_turns (
          account_id uuid NOT NULL REFERENCES shulianke_bi.accounts(id), revision integer NOT NULL,
          session_id uuid NOT NULL, id uuid NOT NULL, started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
          input jsonb NOT NULL, outcome jsonb,
          PRIMARY KEY (account_id, revision, session_id, id)
        );
        CREATE INDEX IF NOT EXISTS bi_chat_turns_recent
          ON shulianke_bi.chat_turns (account_id, revision, session_id, started_at DESC);
        CREATE TABLE IF NOT EXISTS shulianke_bi.sources (
          account_id uuid NOT NULL REFERENCES shulianke_bi.accounts(id),
          id uuid NOT NULL, name text NOT NULL, columns text[] NOT NULL, data jsonb NOT NULL,
          slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 12), row_count integer NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, id), UNIQUE (account_id, slot)
        );
        ALTER TABLE shulianke_bi.sources ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
        CREATE TABLE IF NOT EXISTS shulianke_bi.reports (
          account_id uuid NOT NULL REFERENCES shulianke_bi.accounts(id), revision integer NOT NULL,
          session_id uuid NOT NULL, name text NOT NULL, html text NOT NULL, metadata jsonb NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (account_id, revision, session_id, name)
        );
        CREATE TABLE IF NOT EXISTS shulianke_bi.access_log (
          logged_at timestamptz NOT NULL DEFAULT now(), actor_id uuid NOT NULL,
          account_id uuid NOT NULL, action text NOT NULL, details jsonb NOT NULL
        );
      END
    $schema$`);
    if (initialPasswordHash) {
      if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(initialPasswordHash) || !validEmail(administrator)) {
        throw new Error('管理员初始化配置无效');
      }
      await query(`INSERT INTO shulianke_bi.accounts
        (id, username, display_name, password_hash, role, merchant_ids, section_ids)
        SELECT $1, $2, '平台管理员', $3, 'admin', '{}', '{}'
        WHERE NOT EXISTS (SELECT 1 FROM shulianke_bi.accounts WHERE role = 'admin')
        ON CONFLICT DO NOTHING`, [randomUUID(), administrator.toLowerCase(), initialPasswordHash]);
    }
  }
  function ready() {
    if (!initializing) initializing = initialize().catch(error => {
      initializing = null;
      console.error('权限数据库初始化失败：', error.code || error.name);
      throw appError(503, '权限服务暂不可用，请联系管理员。');
    });
    return initializing;
  }
  async function session(token) {
    if (!token) return null;
    await ready();
    const { rows } = await query(`SELECT a.* FROM shulianke_bi.sessions s
      JOIN shulianke_bi.accounts a ON a.id = s.account_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND a.enabled`, [digest(token)]);
    return rows.length ? publicAccount(rows[0]) : null;
  }
  async function rateLimit(action, address, cap) {
    const bucket = action + ':' + digest(address);
    await query('DELETE FROM shulianke_bi.login_limits WHERE until_at <= now()');
    const { rows: [limit] } = await query(`INSERT INTO shulianke_bi.login_limits AS l
      VALUES ($1, 1, now() + interval '1 minute')
      ON CONFLICT (bucket) DO UPDATE SET hits = CASE WHEN l.until_at <= now() THEN 1 ELSE l.hits + 1 END,
      until_at = CASE WHEN l.until_at <= now() THEN excluded.until_at ELSE l.until_at END RETURNING hits`, [bucket]);
    if (limit.hits > cap) throw appError(429, '尝试次数过多，请稍后再试。');
  }
  async function login(username, password, previousToken, address) {
    await ready();
    const normalized = username.toLowerCase();
    if (!validEmail(normalized)) return null;
    await rateLimit('login-ip', address, 30);
    await rateLimit('login-email', normalized, 10);
    await query('DELETE FROM shulianke_bi.sessions WHERE expires_at <= now()');
    const { rows: [row] } = await query('SELECT * FROM shulianke_bi.accounts WHERE username = $1', [normalized]);
    const valid = await verify(password, row?.password_hash);
    if (!valid || !row?.enabled) return null;
    const token = randomBytes(32).toString('base64url');
    const result = await query(`WITH current_account AS (
      SELECT id FROM shulianke_bi.accounts WHERE id = $1 AND enabled AND revision = $2
        AND password_hash = $3 FOR UPDATE
    ), revoked AS (
      DELETE FROM shulianke_bi.sessions WHERE token_hash = $4 AND EXISTS (SELECT 1 FROM current_account)
    )
    INSERT INTO shulianke_bi.sessions (token_hash, account_id, expires_at)
      SELECT $5, id, now() + $6::int * interval '1 second' FROM current_account RETURNING account_id`,
    [row.id, row.revision, row.password_hash, previousToken ? digest(previousToken) : null, digest(token), loginLifetime]);
    return result.rowCount ? token : null;
  }
  async function register(email, password, address) {
    if (!validEmail(email)) throw appError(400, '请输入有效的邮箱。');
    await ready();
    await rateLimit('register', address, 8);
    const username = email.toLowerCase();
    const hash = await makePassword(password);
    const { rowCount } = await query(`INSERT INTO shulianke_bi.accounts
      (id, username, display_name, password_hash, role, merchant_ids, section_ids)
      VALUES ($1, $2, $3, $4, 'personal', '{}', '{}') ON CONFLICT DO NOTHING RETURNING id`,
    [randomUUID(), username, username.split('@')[0], hash]);
    if (!rowCount) throw appError(409, '注册未完成。已有账号可以直接登录。');
  }
  async function logout(token) {
    if (!token) return;
    await ready();
    await query('DELETE FROM shulianke_bi.sessions WHERE token_hash = $1', [digest(token)]);
  }
  async function list() {
    await ready();
    const { rows } = await query('SELECT * FROM shulianke_bi.accounts ORDER BY role, username');
    return rows.map(row => ({ ...publicAccount(row), primaryAdmin: row.role === 'admin' &&
      row.username === administrator.toLowerCase() }));
  }
  async function update(actor, body, rowOptions) {
    const { role, enabled, revision, mcpEnabled } = body;
    const username = typeof body.username === 'string' && body.username.trim().toLowerCase();
    const name = typeof body.name === 'string' && body.name.trim();
    const fields = normalizeFields(body.fields ?? {});
    if (actor.role !== 'admin') throw appError(403, '只有管理员可以管理权限。');
    if (!validEmail(username) || !name || name.length > 80 || !roles.includes(role) ||
        typeof enabled !== 'boolean' || typeof mcpEnabled !== 'boolean' || !fields ||
        (revision !== undefined && (!Number.isInteger(revision) || revision < 1))) {
      throw appError(400, '请填写有效的账号、角色和数据栏目。');
    }
    const rows = body.rowGrants === undefined ? undefined : normalizeRowGrants(body.rowGrants, rowOptions ?? {}, fields);
    if (rows === null) throw appError(400, '请选择商家及其关联的商品。');
    if (role === 'merchant' && enabled && Object.keys(fields).some(section => !rows?.[section])) {
      throw appError(400, '请为商家账号的每个已选模块设置商家与商品范围。');
    }
    if (rows && filterFieldsByRows(fields, rows).settlement?.length !== fields.settlement?.length) {
      throw appError(400, '按具体售卖商品授权分成结算时，请仅选择销售指标及可用维度。');
    }
    const problem = validateSelection(fields);
    if (problem) throw appError(400, problem);
    if ((role === 'merchant' || rows?.channels) && fields.channels?.some(k => platformKeys.includes(k))) {
      throw appError(400, '商家范围不能授权平台流量与画像。');
    }
    const primaryAdmin = username === administrator.toLowerCase();
    if (primaryAdmin && (role !== 'admin' || !enabled || (actor.username !== username && body.password))) {
      throw appError(403, '初始管理员必须保持启用，密码仅可由本人修改。');
    }
    const password = body.password === undefined || body.password === '' ? null : await makePassword(body.password);
    if (revision === undefined && !password) throw appError(400, '新账号需要设置初始密码。');
    const { rows: [row] } = await query(`WITH old AS (
      SELECT * FROM shulianke_bi.accounts WHERE username = $2 FOR UPDATE
    ), updated AS (
      INSERT INTO shulianke_bi.accounts
        (id, username, display_name, password_hash, role, merchant_ids, section_ids, enabled, revision, field_grants, mcp_enabled, row_grants)
      SELECT COALESCE(old.id, $1::uuid), $2, $3, COALESCE($4, old.password_hash), $5,
        COALESCE(old.merchant_ids, '{}'::text[]), ARRAY(SELECT jsonb_object_keys($6::jsonb)), $7,
        COALESCE(old.revision, 0) + 1, $6::jsonb, $8, COALESCE($12::jsonb, old.row_grants)
      FROM (SELECT 1) AS entry LEFT JOIN old ON true
      WHERE EXISTS (SELECT 1 FROM shulianke_bi.accounts WHERE id=$10 AND enabled AND role='admin' AND revision=$11)
        AND ((old.id IS NULL AND $9::int IS NULL AND $5 <> 'personal')
          OR (old.revision = $9 AND (old.role='personal')=($5='personal')
              AND (old.role <> 'personal' OR $4::text IS NULL)))
      ON CONFLICT (username) DO UPDATE SET display_name = excluded.display_name, password_hash = excluded.password_hash,
        role = excluded.role, section_ids = excluded.section_ids, field_grants = excluded.field_grants,
        mcp_enabled = excluded.mcp_enabled, row_grants = excluded.row_grants, enabled = excluded.enabled, revision = excluded.revision
        WHERE accounts.id = excluded.id AND accounts.revision = $9
      RETURNING *
    ), revoked AS (
      DELETE FROM shulianke_bi.sessions WHERE account_id IN (SELECT id FROM updated WHERE id <> $10)
    ), keys_revoked AS (
      DELETE FROM shulianke_bi.mcp_keys WHERE account_id IN (
        SELECT updated.id FROM updated LEFT JOIN old ON true
        WHERE NOT updated.mcp_enabled OR NOT updated.enabled OR updated.role IS DISTINCT FROM old.role
      )
    ), audited AS (
      INSERT INTO shulianke_bi.access_log (actor_id, account_id, action, details)
        SELECT $10, updated.id, CASE WHEN old.id IS NULL THEN 'create' ELSE 'update' END,
          jsonb_build_object('before', to_jsonb(old) - 'password_hash',
            'after', to_jsonb(updated) - 'password_hash', 'passwordChanged', $4::text IS NOT NULL)
        FROM updated LEFT JOIN old ON true
    )
    SELECT * FROM updated`, [
      randomUUID(), username, name, password, role, JSON.stringify(fields), enabled, mcpEnabled,
      revision ?? null, actor.id, actor.revision, rows && JSON.stringify(rows),
    ]);
    if (!row) throw appError(409, '邮箱已占用或权限已变化，请刷新后重试。');
    return publicAccount(row);
  }

  async function mcpKeys(actor) {
    const { rows } = await query(`SELECT m.id, m.label, m.prefix, m.fields, m.created_at FROM shulianke_bi.mcp_keys m
      JOIN shulianke_bi.accounts a ON a.id=m.account_id WHERE a.id=$1 AND a.enabled AND a.mcp_enabled
      ORDER BY m.created_at DESC`, [actor.id]);
    return rows;
  }

  async function createMcpKey(actor, body) {
    if (!actor.mcpEnabled) throw appError(403, '管理员尚未为此账号开通 MCP。');
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const fields = normalizeFields(body.fields, actor.fields);
    if (!label || label.length > 64 || !fields || !Object.keys(fields).length) {
      throw appError(400, '请填写 Key 名称并至少选择一个有权限的指标。');
    }
    const problem = validateSelection(fields);
    if (problem) throw appError(400, problem);
    const token = 'blbi_' + randomBytes(32).toString('base64url');
    const { rows: [row] } = await query(`WITH owner AS (
      SELECT id FROM shulianke_bi.accounts WHERE id=$1 AND revision=$2 AND enabled AND mcp_enabled FOR UPDATE
    )
    INSERT INTO shulianke_bi.mcp_keys (id, account_id, label, prefix, fields, token_hash)
      SELECT $3, id, $4, $5, $6::jsonb, $7 FROM owner
      WHERE (SELECT COUNT(*) FROM shulianke_bi.mcp_keys WHERE account_id=$1) < 32
      RETURNING id, label, prefix, fields, created_at`,
    [actor.id, actor.revision, randomUUID(), label, token.slice(0, 13), JSON.stringify(fields), digest(token)]);
    if (!row) throw appError(409, '账号权限已变化或已达到 32 把 Key 的上限。');
    return { ...row, token };
  }

  async function revokeMcpKey(actor, id) {
    await query('DELETE FROM shulianke_bi.mcp_keys WHERE account_id=$1 AND id=$2::uuid', [actor.id, id]);
  }

  async function mcpIdentity(token) {
    if (typeof token !== 'string' || !/^blbi_[A-Za-z0-9_-]{43}$/.test(token)) return null;
    await ready();
    const { rows: [row] } = await query(`SELECT a.*, m.id AS key_id, m.fields AS key_fields
      FROM shulianke_bi.mcp_keys m JOIN shulianke_bi.accounts a ON a.id=m.account_id
      WHERE m.token_hash=$1 AND a.enabled AND a.mcp_enabled`, [digest(token)]);
    return row ? { account: publicAccount(row), keyId: row.key_id, fields: row.key_fields } : null;
  }
  async function changePassword(actor, current, next) {
    if (typeof current !== 'string' || !current || current.length > 256) throw appError(400, '请填写当前密码。');
    const { rows: [row] } = await query('SELECT password_hash FROM shulianke_bi.accounts WHERE id = $1', [actor.id]);
    if (!row || !await verify(current, row.password_hash)) throw appError(401, '当前密码不正确。');
    const passwordHash = await makePassword(next);
    const result = await query(`WITH changed AS (
      UPDATE shulianke_bi.accounts SET password_hash = $1 WHERE id = $2 AND revision = $3 AND password_hash = $4 RETURNING id
    ), revoked AS (
      DELETE FROM shulianke_bi.sessions WHERE account_id IN (SELECT id FROM changed)
    )
    INSERT INTO shulianke_bi.access_log (actor_id, account_id, action, details)
      SELECT id, id, 'password', '{}'::jsonb FROM changed RETURNING account_id`, [passwordHash, actor.id, actor.revision, row.password_hash]);
    if (!result.rowCount) throw appError(409, '账号配置已变化，请重新登录。');
  }
  return {
    ready, session, login, register, logout, list, update, changePassword,
    mcpKeys, createMcpKey, revokeMcpKey, mcpIdentity,
    query,
  };
}
