// Dual-mode storage & shared limiter contracts for Dukkan ERP:
// - Single-shop mode: local SQLite WAL + in-memory working state & local rate limiting.
// - SaaS multi-tenant mode: PostgreSQL (Cloud SQL) relational backend + pluggable shared limiter state.
import { isPostgresConfigured } from './index.ts';

export type StorageMode = 'sqlite' | 'postgres';

export interface LimiterRecord {
  count: number;
  resetAt: number;
}

export interface SharedLimiterStore {
  readonly kind: string;
  get(key: string): Promise<LimiterRecord | null> | LimiterRecord | null;
  set(key: string, record: LimiterRecord): Promise<void> | void;
  delete(key: string): Promise<void> | void;
}

export function resolveStorageMode(env: NodeJS.ProcessEnv = process.env): StorageMode {
  if (String(env['SAAS_MODE'] || '').trim() === 'true' && isPostgresConfigured(env)) {
    return 'postgres';
  }
  if (
    String(env['DUKKAN_PREFERRED_STORAGE'] || '')
      .trim()
      .toLowerCase() === 'postgres' &&
    isPostgresConfigured(env)
  ) {
    return 'postgres';
  }
  return 'sqlite';
}

export function getDualModeCapabilities(env: NodeJS.ProcessEnv = process.env) {
  const pgReady = isPostgresConfigured(env);
  const mode = resolveStorageMode(env);
  return {
    mode,
    sqliteAvailable: true,
    postgresConfigured: pgReady,
    saasMode: String(env['SAAS_MODE'] || '').trim() === 'true',
    multiReplicaReady: mode === 'postgres' && pgReady,
  };
}

export function createInMemoryLimiterStore(maxEntries = 10_000): SharedLimiterStore {
  const map = new Map<string, LimiterRecord>();
  const evictExpired = (now: number) => {
    if (map.size <= maxEntries) return;
    for (const [k, v] of map) {
      if (v.resetAt <= now) map.delete(k);
      if (map.size <= maxEntries * 0.9) return;
    }
    for (const k of map.keys()) {
      if (map.size <= maxEntries) return;
      map.delete(k);
    }
  };
  return {
    kind: 'in-memory',
    get(key: string) {
      const rec = map.get(key);
      if (!rec) return null;
      if (rec.resetAt <= Date.now()) {
        map.delete(key);
        return null;
      }
      return rec;
    },
    set(key: string, record: LimiterRecord) {
      map.set(key, record);
      evictExpired(Date.now());
    },
    delete(key: string) {
      map.delete(key);
    },
  };
}
