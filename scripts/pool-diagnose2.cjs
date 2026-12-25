const { Pool } = require('pg');
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) { console.error('DATABASE_URL not set'); process.exit(1); }
async function main() {
  const pool = new Pool({ connectionString: DATABASE_URL, max: 10, idleTimeoutMillis: 120000 });
  console.log('=== Test 1: Fresh connection ===');
  const t0 = performance.now();
  const r1 = await pool.query('SELECT 1');
  const t1 = performance.now();
  console.log('First connection: ' + Math.round((t1 - t0) * 100) / 100 + 'ms');
  const t2 = performance.now();
  const r2 = await pool.query('SELECT * FROM conversations ORDER BY updated_at');
  const t3 = performance.now();
  console.log('Full query: ' + Math.round((t3 - t2) * 100) / 100 + 'ms, rows=' + r3.rows.length);
  const t4 = performance.now();
  const r4 = await pool.query('SELECT * FROM timeline_events ORDER BY at DESC LIMIT 200');
  const t5 = performance.now();
  console.log('Timeline query:', Math.round((t5 - t4) * 100) / 100 + 'ms, rows=' + r4.rows.length);
  await pool.end();
}
main().catch(e => console.error('ERROR:', e.message));