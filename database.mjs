import pg from 'pg';

export function createDatabase({ connectionString, cloudEnv, cloudKey }) {
  if (connectionString) {
    const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 8000 });
    pool.on('error', () => console.error('权限数据库空闲连接中断'));
    return (sql, parameters) => pool.query(sql, parameters);
  }
  if (!cloudKey || !/^[a-z][a-z0-9-]{5,50}$/.test(cloudEnv || '')) return null;
  const endpoint = 'https://' + cloudEnv + '.api.tcloudbasegateway.cn/v1/rdb/exec-pgsql';
  return async (sql, parameters) => {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + cloudKey },
      // CloudBase defaults to a read-only transaction when its role is omitted.
      body: JSON.stringify({ sql, parameters, role: 'cloudbase_postgres' }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(payload)) {
      const cloudCode = payload?.code ?? payload?.error?.code;
      const code = typeof cloudCode === 'string' && /^[A-Z0-9_]{2,40}$/.test(cloudCode) ? cloudCode : 'CLOUDBASE_' + response.status;
      throw Object.assign(new Error('CloudBase PostgreSQL 请求失败'), { code });
    }
    return { rows: payload, rowCount: payload.length };
  };
}
