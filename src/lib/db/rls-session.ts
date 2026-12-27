import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema';

type SqlClient = ReturnType<typeof import('postgres')>;
type Reserved = Awaited<ReturnType<SqlClient['reserve']>>;
export type AppDb = ReturnType<typeof drizzle<typeof schema>>;

export type RlsStore = {
  db: AppDb | null;
  reserved: Reserved | null;
  initPromise: Promise<RlsStore> | null;
  released: boolean;
  safetyTimer: ReturnType<typeof setTimeout> | null;
};

export const rlsAls = new AsyncLocalStorage<RlsStore>();

const globalForRls = globalThis as unknown as {
  officiaRoleBypassesRls?: boolean;
};

export function createRlsStore(): RlsStore {
  return {
    db: null,
    reserved: null,
    initPromise: null,
    released: false,
    safetyTimer: null,
  };
}

/**
 * Must be called synchronously BEFORE the first `await` in the request entry point
 * (`requireTenant`) so Node.js AsyncLocalStorage propagates the mutable store
 * back to the caller after `await requireTenant()` resolves.
 */
export function enterRlsStore(store?: RlsStore): RlsStore {
  const existing = rlsAls.getStore();
  if (store) {
    if (existing !== store) {
      rlsAls.enterWith(store);
    }
    return store;
  }
  if (existing) return existing;
  const created = createRlsStore();
  rlsAls.enterWith(created);
  return created;
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function currentRoleBypassesRls(client: SqlClient): Promise<boolean> {
  if (typeof globalForRls.officiaRoleBypassesRls === 'boolean') {
    return globalForRls.officiaRoleBypassesRls;
  }
  const roleRows = await withDeadline((async () => await client`
    SELECT r.rolsuper, r.rolbypassrls
    FROM pg_roles r
    WHERE r.rolname = current_user
  `)(), 8_000);
  const [role] = roleRows;
  if (role?.rolsuper || role?.rolbypassrls) {
    globalForRls.officiaRoleBypassesRls = true;
    return true;
  }
  const owned = await withDeadline((async () => await client`
    SELECT 1 AS ok
    FROM pg_class c
    JOIN pg_roles r ON r.oid = c.relowner
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND r.rolname = current_user
    LIMIT 1
  `)(), 8_000);
  globalForRls.officiaRoleBypassesRls = owned.length > 0;
  return globalForRls.officiaRoleBypassesRls;
}

export async function releaseStore(store: RlsStore) {
  if (store.released) return;
  store.released = true;
  if (store.safetyTimer) {
    clearTimeout(store.safetyTimer);
    store.safetyTimer = null;
  }
  const reserved = store.reserved;
  store.reserved = null;
  store.db = null;
  if (!reserved) return;
  try {
    await reserved`
      SELECT
        set_config('app.current_tenant_id', '', false),
        set_config('app.current_user_id', '', false),
        set_config('app.current_user_role', '', false),
        set_config('app.current_clerk_id', '', false)
    `;
  } catch {
    // Connection may already be closed at request end.
  } finally {
    try {
      reserved.release();
    } catch {
      // Ignore already-released connections.
    }
  }
}

export async function ensureRequestConnection(client: SqlClient, targetStore?: RlsStore): Promise<RlsStore> {
  const store = enterRlsStore(targetStore);
  if (store.db && !store.released) return store;
  if (store.initPromise) return store.initPromise;

  if (process.env.NEXT_RUNTIME !== 'nodejs') {
    throw new Error('RLS session requires the Node.js runtime');
  }

  store.initPromise = (async () => {
    try {
      if (await currentRoleBypassesRls(client)) {
        store.db = drizzle(client, { schema });
        store.reserved = null;
        return store;
      }

      if (typeof client.reserve !== 'function') {
        throw new Error('Postgres client cannot reserve a session');
      }

      const pending = client.reserve();
      let reserved: Reserved;
      try {
        reserved = await withDeadline(pending, 8_000);
      } catch (error) {
        void pending.then((late) => {
          try {
            late.release();
          } catch {
            // The late reservation may already be closed.
          }
        }).catch(() => {});
        throw error instanceof Error && error.message === 'timeout'
          ? new Error('RLS session timed out')
          : error;
      }

      store.reserved = reserved;
      store.db = drizzle(reserved, { schema });
      store.released = false;

      // Safety net so a reserved connection can never leak permanently if `after()` is unavailable.
      store.safetyTimer = setTimeout(() => {
        void releaseStore(store);
      }, 30_000);
      store.safetyTimer.unref?.();

      try {
        const { after } = await import('next/server');
        after(() => releaseStore(store));
      } catch {
        // Fallback safetyTimer will release the connection.
      }

      return store;
    } catch (error) {
      store.initPromise = null;
      throw error;
    }
  })();

  return store.initPromise;
}

export async function setRlsGucs(opts: {
  clerkId?: string;
  tenantId?: string;
  userId?: string;
  role?: string;
  store?: RlsStore;
}): Promise<void> {
  const store = opts.store ?? rlsAls.getStore();
  if (!store?.reserved) {
    return;
  }
  await store.reserved`
    SELECT
      set_config('app.current_clerk_id', ${opts.clerkId ?? ''}, false),
      set_config('app.current_tenant_id', ${opts.tenantId ?? ''}, false),
      set_config('app.current_user_id', ${opts.userId ?? ''}, false),
      set_config('app.current_user_role', ${opts.role ?? ''}, false)
  `;
}

export async function bindRequestRlsContext(opts: {
  client: SqlClient;
  clerkId?: string;
  tenantId?: string;
  userId?: string;
  role?: string;
  store?: RlsStore;
}): Promise<RlsStore> {
  const store = await ensureRequestConnection(opts.client, opts.store);
  await setRlsGucs({
    clerkId: opts.clerkId,
    tenantId: opts.tenantId,
    userId: opts.userId,
    role: opts.role,
    store,
  });
  return store;
}
