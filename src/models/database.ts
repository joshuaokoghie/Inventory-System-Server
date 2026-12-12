import { Pool, PoolClient, QueryResult } from 'pg';
import { pool, checkDatabaseConnection } from '../config/database';
import { currentClaims } from '../db/requestContext';

// Every query runs as the signed-in user. In a transaction, the connection
// switches to the `pos_user` role and sets the user's verified JWT claims.
// Row Level Security then decides which rows the query can see or change
// (private.current_user_id() gives the user's id in SQL). Both settings are
// transaction-local, so nothing leaks to the next request that reuses the
// pooled connection.
//
// pos_user is a role only this server can switch to. Signed-in users calling
// Supabase's Data API directly get the `authenticated` role, which has no
// table access, so every read and write goes through this server's rules.
//
// A query with no signed-in user is refused here, and pos_api has no table
// privileges of its own, so Postgres would refuse it too.
class DatabaseService {
  private static instance: DatabaseService;
  private connected = false;

  private constructor() {}

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService();
    }
    return DatabaseService.instance;
  }

  public async connect(): Promise<Pool> {
    if (!this.connected) {
      await checkDatabaseConnection();
      this.connected = true;
    }
    return pool;
  }

  public async close(): Promise<void> {
    if (this.connected) {
      await pool.end();
      this.connected = false;
      console.log('Database connection pool closed');
    }
  }

  private async asUser<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const claims = currentClaims();
    if (!claims) {
      throw new Error('Refusing to run a database query without a signed-in user');
    }

    const client = await pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      await client.query(
        "select set_config('role', 'pos_user', true), set_config('request.jwt.claims', $1, true)",
        [JSON.stringify(claims)]
      );
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true; // do not return a connection in an unknown state to the pool
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }

  public async run(query: string, params: any[] = []): Promise<{ lastID?: number; changes?: number }> {
    const result = await this.asUser((client) => client.query(query, params));
    return { changes: result.rowCount ?? undefined };
  }

  public async get<T>(query: string, params: any[] = []): Promise<T | undefined> {
    const result = await this.asUser((client) => client.query(query, params));
    return result.rows[0] as T;
  }

  public async all<T>(query: string, params: any[] = []): Promise<T[]> {
    const result = await this.asUser((client) => client.query(query, params));
    return result.rows as T[];
  }

  public async query(query: string, params: any[] = []): Promise<QueryResult<any>> {
    return this.asUser((client) => client.query(query, params));
  }

  // Several statements in one transaction, all as the signed-in user.
  public async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.asUser(callback);
  }

  public async multiInsert(baseQuery: string, values: any[][]): Promise<void> {
    await this.asUser(async (client) => {
      for (const params of values) {
        await client.query(baseQuery, params);
      }
    });
  }

  public async getTotalStockWorth(pharmacyId: string): Promise<number> {
    const result = await this.get<{ total_worth: number }>(`
      SELECT COALESCE(SUM(stock * buy_price), 0) as total_worth
      FROM products
      WHERE pharmacy_id = $1
    `, [pharmacyId]);

    return result?.total_worth || 0;
  }

  public getDatabaseInfo() {
    return {
      connected: this.connected,
      databaseType: 'PostgreSQL'
    };
  }
}

export const dbService = DatabaseService.getInstance();
