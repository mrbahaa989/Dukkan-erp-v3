// Zero-dependency Redis RESP2 client & SharedLimiterStore adapter for multi-replica SaaS.
// Supports redis:// and rediss:// URLs with AUTH and automatic timeouts.
// Falls back cleanly to in-memory storage in single-shop mode when REDIS_URL is unset.
import net from 'node:net';
import tls from 'node:tls';

/** @param {string} rawUrl */
export function parseRedisUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') return null;
  const dbPath = u.pathname.replace(/^\//, '');
  const db = dbPath ? Number(dbPath) : 0;
  return {
    tls: u.protocol === 'rediss:',
    host: u.hostname || '127.0.0.1',
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : '',
    password: u.password ? decodeURIComponent(u.password) : '',
    db: Number.isInteger(db) && db >= 0 ? db : 0,
  };
}

/** @param {Array<string | number>} args */
export function encodeRespCommand(args) {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const str = String(arg);
    out += `$${Buffer.byteLength(str, 'utf8')}\r\n${str}\r\n`;
  }
  return out;
}

/**
 * Parse a single RESP2 reply frame from a Buffer string.
 * @param {string} data
 */
export function parseRespReply(data) {
  if (!data) return null;
  const prefix = data[0];
  const lineEnd = data.indexOf('\r\n');
  if (lineEnd === -1) return null;
  const head = data.slice(1, lineEnd);
  if (prefix === '+') return { value: head, rest: data.slice(lineEnd + 2) };
  if (prefix === ':') return { value: Number(head), rest: data.slice(lineEnd + 2) };
  if (prefix === '-') return { error: new Error(head), rest: data.slice(lineEnd + 2) };
  if (prefix === '$') {
    const len = Number(head);
    if (len < 0) return { value: null, rest: data.slice(lineEnd + 2) };
    const start = lineEnd + 2;
    if (data.length < start + len + 2) return null;
    return { value: data.slice(start, start + len), rest: data.slice(start + len + 2) };
  }
  return { error: new Error(`Unsupported RESP reply: ${prefix}`), rest: '' };
}

/**
 * Create a lightweight single-command Redis runner (no external packages).
 * @param {NonNullable<ReturnType<typeof parseRedisUrl>>} cfg
 * @param {{ timeoutMs?: number }} [opts]
 */
function createRedisRunner(cfg, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs || 1500);
  /** @param {Array<Array<string | number>>} commands */
  return async function pipeline(commands) {
    return new Promise((resolve, reject) => {
      let settled = false;
      /** @param {Error} err */
      const fail = (err) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(err);
      };
      const all = [];
      if (cfg.password) {
        all.push(cfg.username ? ['AUTH', cfg.username, cfg.password] : ['AUTH', cfg.password]);
      }
      if (cfg.db > 0) all.push(['SELECT', cfg.db]);
      all.push(...commands);

      const socket = cfg.tls
        ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
        : net.createConnection({ host: cfg.host, port: cfg.port });
      socket.setTimeout(timeoutMs, () => fail(new Error('Redis timeout')));
      socket.on('error', fail);

      let buf = '';
      /** @type {Array<any>} */
      const results = [];
      socket.on('connect', () => {
        socket.write(all.map(encodeRespCommand).join(''));
      });
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (results.length < all.length) {
          const parsed = parseRespReply(buf);
          if (!parsed) break;
          if (parsed.error) return fail(parsed.error);
          results.push(parsed.value);
          buf = parsed.rest;
        }
        if (results.length === all.length && !settled) {
          settled = true;
          socket.end();
          resolve(results.slice(all.length - commands.length));
        }
      });
    });
  };
}

/**
 * Create a Redis-backed SharedLimiterStore matching src/db/store-adapter.ts.
 * @param {string} redisUrl
 * @param {{ prefix?: string, timeoutMs?: number }} [opts]
 */
export function createRedisLimiterStore(redisUrl, opts = {}) {
  const cfg = parseRedisUrl(redisUrl);
  if (!cfg) {
    throw new Error('Invalid REDIS_URL (expected redis:// or rediss://)');
  }
  const prefix = String(opts.prefix || 'dk:lim:');
  const run = createRedisRunner(cfg, opts);

  return {
    kind: 'redis',
    async ping() {
      const start = Date.now();
      const [reply] = await run([['PING']]);
      return { ok: reply === 'PONG', latencyMs: Date.now() - start };
    },
    /** @param {string} key */
    async get(key) {
      const [raw] = await run([['GET', prefix + key]]);
      if (!raw) return null;
      try {
        const rec = JSON.parse(String(raw));
        if (!rec || typeof rec.count !== 'number' || typeof rec.resetAt !== 'number') return null;
        if (rec.resetAt <= Date.now()) return null;
        return rec;
      } catch {
        return null;
      }
    },
    /** @param {string} key @param {{ count: number, resetAt: number }} record */
    async set(key, record) {
      const ttlMs = Math.max(1000, Math.floor(record.resetAt - Date.now()));
      await run([['SET', prefix + key, JSON.stringify(record), 'PX', ttlMs]]);
    },
    /** @param {string} key */
    async delete(key) {
      await run([['DEL', prefix + key]]);
    },
    /** @param {string} key @param {number} windowMs */
    async incr(key, windowMs) {
      const ttlMs = Math.max(1000, Math.floor(windowMs));
      const [count, pttl] = await run([
        ['INCR', prefix + key],
        ['PTTL', prefix + key],
      ]);
      const needsExpire = Number(pttl) < 0;
      if (needsExpire) {
        await run([['PEXPIRE', prefix + key, ttlMs]]);
      }
      return {
        count: Number(count || 1),
        resetAt: Date.now() + (needsExpire ? ttlMs : Number(pttl || ttlMs)),
      };
    },
  };
}

/**
 * Resolve shared limiter backend: Redis when REDIS_URL is configured, otherwise in-memory.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function resolveLimiterCapabilities(env = process.env) {
  const cfg = parseRedisUrl(env.REDIS_URL || '');
  return {
    backend: cfg ? 'redis' : 'in-memory',
    redisConfigured: Boolean(cfg),
    redisTls: Boolean(cfg?.tls),
    redisHost: cfg?.host || '',
  };
}
