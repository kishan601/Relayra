/**
 * Prints the database schema inventory (version, tables, columns, constraints,
 * indexes, migration journal count). Never prints the connection string.
 * Usage: DATABASE_URL=... node scripts/db-schema-report.mjs
 */
import pg from 'pg';

const url = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(2); }
const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 8000 });

try {
  const v = await pool.query('select version() as v');
  console.log('server:', v.rows[0].v.split(',')[0]);

  const tables = await pool.query("select tablename from pg_tables where schemaname='public' order by 1");
  console.log('\ntables:', tables.rows.map((r) => r.tablename).join(', ') || '(none)');

  for (const { tablename } of tables.rows) {
    const cols = await pool.query(
      `select column_name, data_type, is_nullable, column_default
       from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [tablename]);
    console.log(`\n[${tablename}] ${cols.rows.length} columns`);
    for (const c of cols.rows) {
      console.log(`  ${c.column_name} ${c.data_type}${c.is_nullable === 'NO' ? ' NOT NULL' : ''}${c.column_default ? ` default ${c.column_default}` : ''}`);
    }
  }

  const cons = await pool.query(
    `select c.conname, c.contype, t.relname as table_name, pg_get_constraintdef(c.oid) as def
     from pg_constraint c join pg_class t on t.oid = c.conrelid
     join pg_namespace n on n.oid = t.relnamespace
     where n.nspname='public' order by t.relname, c.contype, c.conname`);
  console.log('\nconstraints:');
  for (const r of cons.rows) console.log(`  [${r.table_name}] ${r.contype === 'p' ? 'PK' : r.contype === 'f' ? 'FK' : r.contype === 'u' ? 'UNIQUE' : r.contype} ${r.conname}: ${r.def}`);

  const idx = await pool.query("select tablename, indexname, indexdef from pg_indexes where schemaname='public' order by tablename, indexname");
  console.log('\nindexes:');
  for (const r of idx.rows) console.log(`  [${r.tablename}] ${r.indexname}`);

  try {
    const j = await pool.query('select count(*)::int as n from drizzle.__drizzle_migrations');
    console.log('\nmigration journal entries:', j.rows[0].n);
  } catch {
    console.log('\nmigration journal: (not found)');
  }
} catch (e) {
  console.error('SCHEMA REPORT ERROR:', e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
