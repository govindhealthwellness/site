const { Pool } = require('pg');
require('dotenv').config();

let pool = null;

function getPool() {
    if (pool) return pool;

    if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL environment variable is required');
    }

    // pg lets sslmode in the URL override the ssl option below, so take it out.
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.delete('sslmode');

    pool = new Pool({
        connectionString: url.toString(),
        // Encrypted, but Aiven signs with its own CA, so the certificate is not verified.
        ssl: { rejectUnauthorized: false },
        // The database allows 20 connections in total and every serverless instance has its own pool.
        max: 2,
        idleTimeoutMillis: 5000,
        connectionTimeoutMillis: 20000
    });
    // Without a listener, a dropped idle connection would crash the process.
    pool.on('error', (error) => console.error('[DB] Idle connection error:', error.message));
    return pool;
}

async function testConnection() {
    await getPool().query('SELECT 1');
    return true;
}

// Resolves to [rows]
async function query(sql, params = []) {
    try {
        const result = await getPool().query(sql, params);
        return [result.rows];
    } catch (error) {
        console.error('[DB] Query error:', error.code, error.message);
        console.error('[DB] Failed query:', sql);
        throw error;
    }
}

module.exports = {
    query,
    testConnection,
    getPool
};
