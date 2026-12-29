const crypto = require('crypto');

const TOKEN_HOURS = 12;

// Serverless instances share no memory, so the signing key comes from settings they all have.
// Changing ADMIN_PASS (or ADMIN_TOKEN_SECRET) signs every admin out.
const keySource = process.env.ADMIN_TOKEN_SECRET || process.env.DATABASE_URL;
const key = keySource
    ? crypto.createHash('sha256').update(`luvbees-admin|${keySource}|${process.env.ADMIN_PASS || ''}`).digest()
    : crypto.randomBytes(32);

const sign = (expires) => crypto.createHmac('sha256', key).update(String(expires)).digest('hex');

const createToken = () => {
    const expires = Date.now() + TOKEN_HOURS * 60 * 60 * 1000;
    return `${expires}.${sign(expires)}`;
};

const isValidToken = (token) => {
    const match = /^(\d{1,15})\.([0-9a-f]{64})$/.exec(token || '');
    if (!match || Number(match[1]) < Date.now()) return false;
    return crypto.timingSafeEqual(Buffer.from(match[2], 'hex'), Buffer.from(sign(match[1]), 'hex'));
};

const isAdmin = (req) => isValidToken((req.get('authorization') || '').replace(/^Bearer /, ''));

// What the shop itself needs. Everything else under /api requires an admin login,
// so a newly added route is private until it is listed here.
const PUBLIC_ROUTES = [
    ['GET', /^\/api\/health$/],
    ['GET', /^\/api\/products$/],
    ['GET', /^\/api\/configs\/[^/]+$/],
    ['GET', /^\/api\/promocodes$/], // returns only auto-applied codes without a login
    ['POST', /^\/api\/verify-promo$/],
    ['POST', /^\/api\/create-razorpay-order$/],
    ['POST', /^\/api\/orders$/],
    ['POST', /^\/api\/admin\/login$/]
];

const requireAdmin = (req, res, next) => {
    // Express matches routes ignoring case and a trailing slash, so compare the same way.
    const path = req.path.toLowerCase().replace(/(.)\/$/, '$1');
    if (path !== '/api' && !path.startsWith('/api/')) return next();
    if (PUBLIC_ROUTES.some(([method, route]) => method === req.method && route.test(path))) return next();
    if (isAdmin(req)) return next();
    res.status(401).json({ error: 'Admin login required' });
};

module.exports = { createToken, isAdmin, requireAdmin };
