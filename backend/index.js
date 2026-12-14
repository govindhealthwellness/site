const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const cloudinary = require('cloudinary').v2;
const multer = require('multer');
const Razorpay = require('razorpay');
const nodemailer = require('nodemailer');
const { query: dbQuery, testConnection } = require('./db');
const { createToken, isAdmin, requireAdmin } = require('./auth');

console.log('[MAIL] SMTP Config:', {
    host: process.env.SMTP_HOST,
    user: process.env.SMTP_USER ? 'Present' : 'Missing',
    pass: process.env.SMTP_PASS ? 'Present' : 'Missing'
});

const app = express();
app.use(cors());
app.use(requireAdmin);
app.use(express.json());

// Transporter Config
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT || '465'),
    secure: process.env.SMTP_PORT === '465' || !process.env.SMTP_PORT,
    pool: true, // Reuse connections
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
});

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const sendOrderEmail = async (order, attempt = 1) => {
    const maxRetries = 3;
    try {
        const itemsList = order.items.map(it => `<li>${it.name} x ${it.qty} - ₹${it.price * it.qty}</li>`).join('');
        const mailOptions = {
            from: `"LuvBees Care" <${process.env.SMTP_USER}>`,
            to: order.customer.email,
            subject: `Order Confirmed - #${order.id} | LuvBees`,
            html: `
                <div style="font-family: sans-serif; color: #4A0404; max-width: 600px; margin: auto; border: 1px solid #FED3C7; padding: 20px; border-radius: 20px;">
                    <h1 style="color: #DA3A36; text-align: center;">Order Confirmed!</h1>
                    <p>Hi ${order.customer.name},</p>
                    <p>Thank you for feeding the flame with LuvBees! Your order <strong>#${order.id}</strong> has been successfully placed.</p>
                    <h3>Order Items:</h3>
                    <ul>${itemsList}</ul>
                    <p><strong>Total Amount:</strong> ₹${order.total}</p>
                    <hr style="border: none; border-top: 1px solid #FED3C7;" />
                    <p style="font-size: 12px; opacity: 0.7;">We'll notify you when your order is shipped!</p>
                </div>
            `
        };

        console.log(`[MAIL] Sending email for order #${order.id} (Attempt ${attempt})...`);
        await transporter.sendMail(mailOptions);
        console.log(`[MAIL] Email sent successfully for order #${order.id}`);
    } catch (error) {
        console.error(`[MAIL] Attempt ${attempt} failed:`, error.message);

        if (attempt < maxRetries) {
            const retryDelay = attempt * 3000; // 3s, 6s
            console.log(`[MAIL] Retrying in ${retryDelay / 1000}s...`);
            await sleep(retryDelay);
            return sendOrderEmail(order, attempt + 1);
        } else {
            console.error(`[MAIL] Max retries reached. Failed to send email for order #${order.id}`);
        }
    }
};

// Cloudinary Config
cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

// Razorpay Config
const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Multer for file upload handling (memory storage)
const storage = multer.memoryStorage();
const upload = multer({ storage: storage });

// Health check endpoint for debugging
app.get('/api/health', async (req, res) => {
    try {
        await testConnection();
        res.json({
            status: 'ok',
            database: 'MySQL connected',
            env: {
                hasDbPassword: !!process.env.DB_PASSWORD,
                hasCloudinary: !!process.env.CLOUDINARY_CLOUD_NAME,
                hasRazorpay: !!process.env.RAZORPAY_KEY_ID
            }
        });
    } catch (error) {
        res.status(500).json({
            status: 'error',
            database: 'MySQL connection failed',
            error: error.message,
            code: error.code
        });
    }
});

// --- Routes ---

// Products
app.get('/api/products', async (req, res) => {
    try {
        const [rows] = await dbQuery('SELECT * FROM products');
        const products = rows.map(p => {
            // Parse categories: support both old single-string and new JSON array format
            let categories = [];
            if (p.categories) {
                try {
                    const parsed = JSON.parse(p.categories);
                    categories = Array.isArray(parsed) ? parsed : [parsed];
                } catch {
                    categories = p.categories ? [p.categories] : [];
                }
            } else if (p.category) {
                // Backwards compatibility: old single category field
                categories = [p.category];
            }
            return {
                ...p,
                price: Number(p.price),
                regularPrice: Number(p.regularPrice),
                active: Boolean(p.active),
                categories,
                category: categories[0] || '' // Keep legacy field for backwards compat
            };
        });
        res.json(products);
    } catch (err) {
        console.error('[API] Error fetching products:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/products', async (req, res) => {
    try {
        const { name, price, regularPrice, description, imageUrl, categories, category, active, label } = req.body;
        // Support both new 'categories' array and old 'category' string
        const cats = categories || (category ? [category] : []);
        const catsJson = JSON.stringify(cats);
        const [result] = await dbQuery(
            'INSERT INTO products (name, price, regularPrice, description, imageUrl, category, categories, active, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [name, price, regularPrice, description, imageUrl, cats[0] || '', catsJson, active, label || null]
        );
        res.json({ id: result.insertId, ...req.body, categories: cats });
    } catch (err) {
        console.error('[API] Error creating product:', err);
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/products/:id', async (req, res) => {
    try {
        const { name, price, regularPrice, description, imageUrl, categories, category, active, label } = req.body;
        // Support both new 'categories' array and old 'category' string
        const cats = categories || (category ? [category] : []);
        const catsJson = JSON.stringify(cats);
        await dbQuery(
            'UPDATE products SET name=?, price=?, regularPrice=?, description=?, imageUrl=?, category=?, categories=?, active=?, label=? WHERE id=?',
            [name, price, regularPrice, description, imageUrl, cats[0] || '', catsJson, active, label || null, req.params.id]
        );
        res.json({ success: true });
    } catch (err) {
        console.error('[API] Error updating product:', err);
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/products/:id', async (req, res) => {
    try {
        await dbQuery('DELETE FROM products WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('[API] Error deleting product:', err);
        res.status(500).json({ error: err.message });
    }
});

// Remove category from all products (used when deleting a category)
app.post('/api/products/remove-category', async (req, res) => {
    try {
        const { categoryId } = req.body;
        if (!categoryId) return res.status(400).json({ error: 'categoryId required' });

        // Get all products that have this category
        const [rows] = await dbQuery('SELECT id, categories, category FROM products');
        let updated = 0;
        for (const p of rows) {
            let cats = [];
            try {
                const parsed = JSON.parse(p.categories);
                cats = Array.isArray(parsed) ? parsed : [parsed];
            } catch {
                cats = p.category ? [p.category] : [];
            }
            if (cats.includes(categoryId)) {
                const newCats = cats.filter(c => c !== categoryId);
                await dbQuery(
                    'UPDATE products SET categories=?, category=? WHERE id=?',
                    [JSON.stringify(newCats), newCats[0] || '', p.id]
                );
                updated++;
            }
        }
        res.json({ success: true, updated });
    } catch (err) {
        console.error('[API] Error removing category from products:', err);
        res.status(500).json({ error: err.message });
    }
});

// Configs (General getter/setter)
app.get('/api/configs/:key', async (req, res) => {
    try {
        const [rows] = await dbQuery('SELECT value FROM configs WHERE key_name = ?', [req.params.key]);
        if (rows.length > 0) {
            let val = rows[0].value;
            // MySQL JSON columns return objects directly
            res.json(val);
        } else {
            res.status(404).json({ error: 'Config not found' });
        }
    } catch (err) {
        console.error('[API] Error fetching config:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/configs/:key', async (req, res) => {
    try {
        const key = req.params.key;
        const value = JSON.stringify(req.body);

        await dbQuery(
            'INSERT INTO configs (key_name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = ?',
            [key, value, value]
        );

        res.json({ success: true });
    } catch (err) {
        console.error('[API] Error saving config:', err);
        res.status(500).json({ error: err.message });
    }
});

// Upload
app.post('/api/upload', upload.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).send('No file uploaded.');

        const b64 = Buffer.from(req.file.buffer).toString('base64');
        let dataURI = "data:" + req.file.mimetype + ";base64," + b64;

        const result = await cloudinary.uploader.upload(dataURI, {
            resource_type: "auto",
            folder: "luvbees"
        });

        res.json({ url: result.secure_url });
    } catch (err) {
        console.error("[API] Cloudinary Error:", err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/admin', (req, res) => {
    res.redirect('http://localhost:5173/admin');
});

// Admin Auth
app.post('/api/admin/login', (req, res) => {
    const { user, pass } = req.body;
    if (user === (process.env.ADMIN_USER || 'LUV') && pass === (process.env.ADMIN_PASS || 'bees123')) {
        res.json({ success: true, token: createToken() });
    } else {
        res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
});

// Orders
app.get('/api/orders', async (req, res) => {
    try {
        const [rows] = await dbQuery('SELECT * FROM orders ORDER BY created_at DESC');

        // Transform data: parse JSON and map customer_info to customer for frontend compatibility
        const orders = rows.map(order => {
            let customer_info = order.customer_info;
            let items = order.items;

            // Parse JSON if they're strings
            if (typeof customer_info === 'string') {
                try { customer_info = JSON.parse(customer_info); } catch (e) { customer_info = {}; }
            }
            if (typeof items === 'string') {
                try { items = JSON.parse(items); } catch (e) { items = []; }
            }

            return {
                ...order,
                customer: customer_info, // Map customer_info to customer for frontend
                items: items
            };
        });

        res.json(orders);
    } catch (err) {
        console.error('[API] Error fetching orders:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/orders', async (req, res) => {
    try {
        // Accept both 'customer' and 'customer_info' from frontend
        const { customer, customer_info, items, subtotal, shipCost, total, status = 'Pending' } = req.body;

        // Use whichever is provided
        const customerData = customer || customer_info;

        const [result] = await dbQuery(
            'INSERT INTO orders (customer_info, items, subtotal, shipCost, total, status) VALUES (?, ?, ?, ?, ?, ?)',
            [JSON.stringify(customerData), JSON.stringify(items), subtotal, shipCost, total, status]
        );

        const newOrder = { id: result.insertId, customer: customerData, items, total };
        await sendOrderEmail(newOrder); // Await for serverless stability

        res.json({ id: result.insertId, ...req.body });
    } catch (err) {
        console.error('[API] Error creating order:', err);
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/orders/:id/status', async (req, res) => {
    try {
        const { status } = req.body;
        await dbQuery('UPDATE orders SET status = ? WHERE id = ?', [status, req.params.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('[API] Error updating order status:', err);
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/orders/:id', async (req, res) => {
    try {
        await dbQuery('DELETE FROM orders WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('[API] Error deleting order:', err);
        res.status(500).json({ error: err.message });
    }
});

// Razorpay Create Order
app.post('/api/create-razorpay-order', async (req, res) => {
    try {
        const { amount, currency = 'INR' } = req.body;
        const options = {
            amount: amount * 100, // amount in smallest currency unit
            currency,
            receipt: `receipt_${Date.now()}`
        };
        const order = await razorpay.orders.create(options);
        res.json(order);
    } catch (error) {
        console.error('[API] Razorpay error:', error);
        res.status(500).json({ error: error.message });
    }
});

// --- Promo Codes API ---

// Init Table
// Init Table
(async () => {
    try {
        await dbQuery(`
            CREATE TABLE IF NOT EXISTS promocodes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                code VARCHAR(50) UNIQUE NOT NULL,
                type ENUM('flat', 'percent') NOT NULL,
                value DECIMAL(10,2) NOT NULL,
                active BOOLEAN DEFAULT TRUE,
                auto_apply BOOLEAN DEFAULT FALSE,
                min_order_value DECIMAL(10,2) DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        // Ensure new columns exist for existing tables
        try { await dbQuery("ALTER TABLE promocodes ADD COLUMN auto_apply BOOLEAN DEFAULT FALSE"); } catch (e) { }
        try { await dbQuery("ALTER TABLE promocodes ADD COLUMN min_order_value DECIMAL(10,2) DEFAULT 0"); } catch (e) { }
        // Ensure label column exists on products table
        try { await dbQuery("ALTER TABLE products ADD COLUMN label VARCHAR(50) DEFAULT NULL"); } catch (e) { }
        // Add categories column (JSON array) for multi-category support
        try { await dbQuery("ALTER TABLE products ADD COLUMN categories TEXT DEFAULT NULL"); } catch (e) { }
        // Migrate existing single category values to categories JSON array
        try {
            const [prods] = await dbQuery("SELECT id, category, categories FROM products WHERE categories IS NULL AND category IS NOT NULL AND category != ''");
            for (const p of prods) {
                await dbQuery('UPDATE products SET categories=? WHERE id=?', [JSON.stringify([p.category]), p.id]);
            }
            if (prods.length > 0) console.log(`[DB] Migrated ${prods.length} products to multi-category format`);
        } catch (e) { console.error('[DB] Category migration error:', e.message); }
        console.log('[DB] Promocodes table verified');
    } catch (e) { console.error('[DB] Failed to init promocodes table', e); }
})();

app.get('/api/promocodes', async (req, res) => {
    try {
        const [rows] = await dbQuery(isAdmin(req)
            ? 'SELECT * FROM promocodes ORDER BY created_at DESC'
            : 'SELECT * FROM promocodes WHERE active = TRUE AND auto_apply = TRUE ORDER BY created_at DESC');
        res.json(rows);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/promocodes', async (req, res) => {
    const { code, type, value, auto_apply = false, min_order_value = 0 } = req.body;
    try {
        await dbQuery(
            'INSERT INTO promocodes (code, type, value, auto_apply, min_order_value) VALUES (?, ?, ?, ?, ?)',
            [code.toUpperCase(), type, value, auto_apply, min_order_value]
        );
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/promocodes/:id', async (req, res) => {
    try {
        await dbQuery('DELETE FROM promocodes WHERE id = ?', [req.params.id]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/verify-promo', async (req, res) => {
    const { code } = req.body;
    try {
        const [rows] = await dbQuery('SELECT * FROM promocodes WHERE code = ? AND active = TRUE', [code.toUpperCase()]);
        if (rows.length > 0) {
            res.json({ valid: true, type: rows[0].type, value: rows[0].value, code: rows[0].code });
        } else {
            res.json({ valid: false });
        }
    } catch (err) { res.status(500).json({ error: err.message }); }
});

const PORT = process.env.PORT || 5000;
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`[SERVER] Running on port ${PORT}`);
    });
}

module.exports = app;
