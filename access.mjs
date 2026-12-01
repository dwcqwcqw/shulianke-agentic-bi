import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const sections = Object.freeze({
  overview: '经营总览', channels: '渠道导粉', payment: '支付与 LTV', settlement: '分成与结算',
});
export const merchants = Object.freeze({
  chenyue: '晨阅教育', zhiyuan: '知源课堂', chengguang: '橙光教辅', qingshan: '青杉学习', haixing: '海星成长',
});

const scryptAsync = promisify(scrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
const dummy = '0'.repeat(32) + ':' + '0'.repeat(128);
const hours = 8;
export const loginLifetime = hours * 3600;
const validEmail = value => typeof value === 'string' && value.length <= 254 &&
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(value);
const roles = ['internal', 'merchant'];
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

function publicAccount(row) {
  return {
    id: row.id, username: row.username, name: row.display_name, role: row.role,
    merchants: row.role === 'admin' ? Object.keys(merchants) : row.merchant_ids,
    sections: row.role === 'admin' ? Object.keys(sections) : row.section_ids,
    enabled: row.enabled, revision: row.revision,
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
    return rows.map(publicAccount);
  }
  async function update(actor, body) {
    const { role, enabled, revision } = body;
    const username = typeof body.username === 'string' && body.username.trim().toLowerCase();
    const name = typeof body.name === 'string' && body.name.trim();
    const checked = (values, options) => Array.isArray(values) &&
      values.length <= Object.keys(options).length && new Set(values).size === values.length &&
      values.every(value => typeof value === 'string' && Object.hasOwn(options, value));
    if (!validEmail(username) || !name || name.length > 80 || !roles.includes(role) ||
        typeof enabled !== 'boolean' || !checked(body.merchants, merchants) || !checked(body.sections, sections) ||
        (enabled && (!body.merchants.length || !body.sections.length)) ||
        (role === 'merchant' && body.merchants.length > 1)) {
      throw appError(400, '请填写有效的账号、角色、商家和数据模块。商家账号最多可选一家商家。');
    }
    const password = body.password === undefined || body.password === '' ? null : await makePassword(body.password);
    if (revision === undefined && !password) throw appError(400, '新账号需要设置初始密码。');
    const { rows: [row] } = await query(`WITH old AS (
      SELECT * FROM shulianke_bi.accounts WHERE username = $2 FOR UPDATE
    ), updated AS (
      INSERT INTO shulianke_bi.accounts
        (id, username, display_name, password_hash, role, merchant_ids, section_ids, enabled, revision)
      SELECT COALESCE(old.id, $1::uuid), $2, $3, COALESCE($4, old.password_hash), $5, ARRAY(SELECT jsonb_array_elements_text($6::jsonb)), ARRAY(SELECT jsonb_array_elements_text($7::jsonb)), $8, COALESCE(old.revision, 0) + 1
      FROM (SELECT 1) AS entry LEFT JOIN old ON true
      WHERE (old.id IS NULL AND $9::int IS NULL)
         OR (old.revision = $9 AND old.role IN ('internal', 'merchant'))
      ON CONFLICT (username) DO UPDATE SET display_name = excluded.display_name, password_hash = excluded.password_hash,
        role = excluded.role, merchant_ids = excluded.merchant_ids, section_ids = excluded.section_ids,
        enabled = excluded.enabled, revision = excluded.revision
        WHERE accounts.id = excluded.id AND accounts.revision = $9
      RETURNING *
    ), revoked AS (
      DELETE FROM shulianke_bi.sessions WHERE account_id IN (SELECT id FROM updated)
    ), audited AS (
      INSERT INTO shulianke_bi.access_log (actor_id, account_id, action, details)
        SELECT $10, updated.id, CASE WHEN old.id IS NULL THEN 'create' ELSE 'update' END,
          jsonb_build_object('before', to_jsonb(old) - 'password_hash',
            'after', to_jsonb(updated) - 'password_hash', 'passwordChanged', $4::text IS NOT NULL)
        FROM updated LEFT JOIN old ON true
    )
    SELECT * FROM updated`, [
      randomUUID(), username, name, password, role, JSON.stringify(body.merchants), JSON.stringify(body.sections), enabled,
      revision ?? null, actor.id,
    ]);
    if (!row) throw appError(409, '邮箱已占用或权限已变化，请刷新后重试。');
    return publicAccount(row);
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
    query,
  };
}
