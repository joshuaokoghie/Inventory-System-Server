// src/config/database.ts
import { Pool, PoolConfig } from 'pg';

// The schema is managed by the SQL migrations in supabase/migrations, not by
// the server at start-up.
//
// DATABASE_URL should use the restricted pos_api role. The server also works
// with the postgres role: every query switches to `authenticated` either way
// (see models/database.ts). But only pos_api makes Postgres itself refuse a
// query that skips that step.
const getDatabaseConfig = (): PoolConfig => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }

  const safeUrl = process.env.DATABASE_URL.replace(/:[^:@/]+@/, ':****@');
  console.log('🔗 Database:', safeUrl);

  return {
    connectionString: process.env.DATABASE_URL,
    // Encrypt the connection to the Supabase pooler. Its certificate is signed
    // by Supabase's own CA; pass that CA as `ca` here to verify it as well.
    ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
};

const pool = new Pool(getDatabaseConfig());

export const checkDatabaseConnection = async (): Promise<void> => {
  const client = await pool.connect();
  try {
    const result = await client.query('select current_user as role, version()');
    console.log(`✅ Connected to PostgreSQL as ${result.rows[0].role}`);
  } finally {
    client.release();
  }
};

export { pool };
