/**
 * Database connectivity check. Prints server version and public tables only.
 * Never prints the connection string or credentials.
 * Usage: DATABASE_URL=... node scripts/db-connect-check.mjs
 */
import pg from 'pg';

const url = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }

const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 8000 });
try {
  const r = await pool.query('select version() as v, current_database() as db');
  console.log('CONNECTED');
  console.log('server:', r.rows[0].v.split(',')[0]);
  console.log('database:', r.rows[0].db);
  const t = await pool.query("select tablename from pg_tables where schemaname = 'public' order by 1");
  console.log('public tables:', t.rows.map((x) => x.tablename).join(', ') || '(none)');
} catch (e) {
  console.error('CONNECT ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
