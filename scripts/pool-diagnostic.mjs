import { Pool } from 'pg';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL not set');
  process.exit(1);
}

async function measure(label, fn) {
  const start = performance.now();
  const result = await fn();
  const ms = Math.round((performance.now() - start) * 100) / 100;
  console.log(`${label.padEnd(40)} ${ms}ms`);
  return result;
}

async function main() {
  // Create pool with EXACT same config as running server
  const pool = new pg.Pool({
    connectionString: DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 120_000,
  });

  console.log('=== Test 1: Fresh connection ===');
  const r1 = await pool.query('SELECT 1 AS test');
  console.log(`  Result: ${r1.rows[0].test}`);

  console.log('');
  console.log('=== Test 2: Warm connection reuse ===');
  const r2 = await pool.query('SELECT 1 AS test');
  console.log(`  Result: ${r2.rows[0].test}`);

  console.log('');
  console.log('=== Test 3: Full conversations query (as the API does) ===');
  const t0 = performance.now();
  const r3 = await pool.query('SELECT * FROM conversations ORDER BY updated_at');
  const t5 = performance.now();
  console.log(`  Query execution: ${Math.round((t3 - t2) * 100) / 100}ms, rows: ${r3.rows.length}`);

  // Simulate application overhead: JSON.stringify the result (like Express does)
  const t6 = performance.now();
  const json = JSON.stringify(r5.rows);
  const t7 = performance.now();
  console.log(`  JSON.stringify of ${r5.rows.length} rows: ${Math.round((t7 - t6) * 100) / 100}ms`);

  console.log('');
  console.log('=== Test 8: Idle 12s then query (simulating polling gap) ===');
  await new Promise((r) => setTimeout(r, 12000));
  const t10 = performance.now();
  const r11 = await pool.query('SELECT * FROM conversations ORDER BY updated_at LIMIT 1');
  const t11 = performance.now();
  console.log(`  Query after 12s idle: ${Math.round((t11 - t10) * 100) / 100}ms`);

  console.log('');
  console.log('=== Test 9: Idle 12s again then query ===');
  await new Promise((r) => setTimeout(r, 12000));
  const t12 = performance.now();
  const r13 = await pool.query('SELECT * FROM conversations ORDER BY updated_at LIMIT 1');
  const t13 = performance.now();
  console.log(`  Query after 24s idle total: ${Math.round((t13 - t12) * 100) / 100}ms`);

  await pool.end();
}

main().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});