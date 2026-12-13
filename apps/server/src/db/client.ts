import { Pool, type QueryResult, type QueryResultRow } from 'pg';

export interface DbQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbQueryable {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ): Promise<DbQueryResult<T>>;
}

export interface DbClient extends DbQueryable {
  transaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export function normalizePgResult<T>(
  res: QueryResult<QueryResultRow> | QueryResult<QueryResultRow>[]
): DbQueryResult<T> {
  const final = Array.isArray(res) ? res[res.length - 1] : res;
  const rows = (final?.rows ?? []) as T[];
  return {
    rows,
    rowCount: final?.rowCount ?? rows.length,
  };
}

export function createPostgresClient(databaseUrl: string): DbClient {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL (or POSTGRES_PASSWORD) is required to connect to PostgreSQL.');
  }

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  return {
    async query<T = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ): Promise<DbQueryResult<T>> {
      const res =
        params.length > 0
          ? await pool.query<QueryResultRow>(sql, [...params])
          : await pool.query<QueryResultRow>(sql);
      return normalizePgResult<T>(res);
    },

    async transaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      const tx: DbQueryable = {
        async query<R = Record<string, unknown>>(
          sql: string,
          params: readonly unknown[] = []
        ): Promise<DbQueryResult<R>> {
          const res =
            params.length > 0
              ? await client.query<QueryResultRow>(sql, [...params])
              : await client.query<QueryResultRow>(sql);
          return normalizePgResult<R>(res);
        },
      };

      try {
        await client.query('BEGIN');
        const value = await fn(tx);
        await client.query('COMMIT');
        return value;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback errors when connection is already broken
        }
        throw err;
      } finally {
        client.release();
      }
    },

    async ping(): Promise<boolean> {
      try {
        await pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },

    async close(): Promise<void> {
      await pool.end();
    },
  };
}
