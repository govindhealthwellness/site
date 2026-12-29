const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { getPool } = require('./db');

// Creates any missing tables. Never changes or removes existing data.
async function initDb() {
  const pool = getPool();
  await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  await pool.end();
  console.log('Database initialized');
}

initDb().catch((err) => {
  console.error('Init DB Error:', err);
  process.exit(1);
});
