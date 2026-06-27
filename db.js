const fs = require('fs');
const path = require('path');

let dbType = 'sqlite';
let dbInstance = null;
let fallbackDb = null;
const fallbackPath = path.join(__dirname, 'db_fallback.json');

// Define database tables and structure
const initialFallbackData = {
  users: [],
  products: [],
  parties: [],
  transactions: []
};

// Expose a promise that resolves when database and seeding is ready
let initResolve;
let initReject;
const initPromise = new Promise((resolve, reject) => {
  initResolve = resolve;
  initReject = reject;
});

// Try to initialize SQLite
try {
  const sqlite3 = require('sqlite3').verbose();
  const dbPath = path.join(__dirname, 'inventory.db');
  dbInstance = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      console.warn('Failed to open SQLite database. Falling back to JSON file database.', err.message);
      initFallbackDb();
    } else {
      initSqliteTables();
    }
  });
} catch (e) {
  console.warn('sqlite3 package not available or failed to load. Falling back to JSON file database.');
  initFallbackDb();
}

function initFallbackDb() {
  dbType = 'json';
  if (fs.existsSync(fallbackPath)) {
    try {
      fallbackDb = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
      if (!fallbackDb.users) fallbackDb.users = [];
      if (!fallbackDb.products) fallbackDb.products = [];
      if (!fallbackDb.parties) fallbackDb.parties = [];
      if (!fallbackDb.transactions) fallbackDb.transactions = [];
    } catch (e) {
      fallbackDb = { ...initialFallbackData };
      saveFallbackDb();
    }
  } else {
    fallbackDb = { ...initialFallbackData };
    saveFallbackDb();
  }
  seedMockDataIfEmpty()
    .then(initResolve)
    .catch(initReject);
}

function saveFallbackDb() {
  if (dbType === 'json') {
    fs.writeFileSync(fallbackPath, JSON.stringify(fallbackDb, null, 2), 'utf8');
  }
}

function initSqliteTables() {
  dbInstance.serialize(() => {
    dbInstance.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        password_hash TEXT,
        saved_ui TEXT
      )
    `);

    dbInstance.run(`
      CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT UNIQUE,
        name TEXT,
        description TEXT,
        category TEXT,
        unit TEXT
      )
    `);

    dbInstance.run(`
      CREATE TABLE IF NOT EXISTS parties (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        type TEXT, -- 'supplier' or 'customer'
        contact TEXT
      )
    `);

    dbInstance.run(`
      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER,
        party_id INTEGER,
        type TEXT, -- 'receipt' or 'issue'
        quantity REAL,
        price REAL,
        date TEXT,
        FOREIGN KEY(product_id) REFERENCES products(id),
        FOREIGN KEY(party_id) REFERENCES parties(id)
      )
    `, (err) => {
      if (err) {
        initReject(err);
      } else {
        seedMockDataIfEmpty()
          .then(initResolve)
          .catch(initReject);
      }
    });
  });
}

function seedMockDataIfEmpty() {
  return new Promise((resolve, reject) => {
    query("SELECT COUNT(*) as count FROM products")
      .then(res => {
        if (res && res[0] && res[0].count === 0) {
          console.log("Seeding mock database data...");
          
          // Products
          const mockProducts = [
            { sku: "SKU-APP-12", name: "Apple iPhone 15 Pro", description: "Titanium chassis, 128GB, Space Gray", category: "Electronics", unit: "Pcs" },
            { sku: "SKU-SAM-45", name: "Samsung Galaxy S24 Ultra", description: "AI camera, 256GB, Titanium Black", category: "Electronics", unit: "Pcs" },
            { sku: "SKU-LOG-78", name: "Logitech MX Master 3S", description: "Wireless mouse, ergonomic design", category: "Accessories", unit: "Pcs" },
            { sku: "SKU-CAN-09", name: "Canon EOS R5 Mirrorless", description: "45MP sensor, 8K video recording", category: "Cameras", unit: "Pcs" },
            { sku: "SKU-DLK-23", name: "Dell Link Hub Multi-port", description: "USB-C to HDMI, Ethernet, USB 3.0", category: "Accessories", unit: "Pcs" }
          ];

          // Parties
          const mockParties = [
            { name: "Supertron Electronics Pvt Ltd", type: "supplier", contact: "sales@supertron.com" },
            { name: "Global Trade Logistics", type: "supplier", contact: "logistics@globaltrade.com" },
            { name: "Reliance Digital Retail", type: "customer", contact: "procurement@reliance.com" },
            { name: "Croma Electronics Store", type: "customer", contact: "buyer@croma.com" },
            { name: "Corporate Supplies Inc", type: "customer", contact: "supplies@corporate.com" }
          ];

          // Seeding sequence
          let insertProds = mockProducts.map(p => run("INSERT INTO products (sku, name, description, category, unit) VALUES (?, ?, ?, ?, ?)", [p.sku, p.name, p.description, p.category, p.unit]));
          let insertParties = mockParties.map(pt => run("INSERT INTO parties (name, type, contact) VALUES (?, ?, ?)", [pt.name, pt.type, pt.contact]));

          Promise.all([...insertProds, ...insertParties]).then(() => {
            // Add some transactions
            const mockTransactions = [
              { product_sku: "SKU-APP-12", party_name: "Supertron Electronics Pvt Ltd", type: "receipt", quantity: 50, price: 999.00, date: "2026-06-25T10:00:00Z" },
              { product_sku: "SKU-SAM-45", party_name: "Supertron Electronics Pvt Ltd", type: "receipt", quantity: 30, price: 1199.00, date: "2026-06-25T11:30:00Z" },
              { product_sku: "SKU-LOG-78", party_name: "Global Trade Logistics", type: "receipt", quantity: 100, price: 99.00, date: "2026-06-26T09:15:00Z" },
              { product_sku: "SKU-APP-12", party_name: "Reliance Digital Retail", type: "issue", quantity: 15, price: 1299.00, date: "2026-06-26T14:00:00Z" },
              { product_sku: "SKU-SAM-45", party_name: "Croma Electronics Store", type: "issue", quantity: 10, price: 1499.00, date: "2026-06-27T08:45:00Z" }
            ];

            const insertTxPromises = mockTransactions.map(tx => {
              return Promise.all([
                query("SELECT id FROM products WHERE sku = ?", [tx.product_sku]),
                query("SELECT id FROM parties WHERE name = ?", [tx.party_name])
              ]).then(([prodRes, partyRes]) => {
                if (prodRes[0] && partyRes[0]) {
                  return run(
                    "INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)",
                    [prodRes[0].id, partyRes[0].id, tx.type, tx.quantity, tx.price, tx.date]
                  );
                }
              });
            });

            return Promise.all(insertTxPromises);
          }).then(() => {
            console.log("Mock database data successfully seeded!");
            resolve();
          }).catch(err => {
            console.error("Error seeding mock data:", err);
            reject(err);
          });
        } else {
          resolve();
        }
      })
      .catch(reject);
  });
}

// Unified Promise wrapper for query (reads)
function query(sql, params = []) {
  return new Promise((resolve, reject) => {
    if (dbType === 'sqlite') {
      dbInstance.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    } else {
      try {
        const result = executeJsonQuery(sql, params);
        resolve(result);
      } catch (err) {
        reject(err);
      }
    }
  });
}

// Unified Promise wrapper for run (writes)
function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    if (dbType === 'sqlite') {
      dbInstance.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve({ lastID: this.lastID, changes: this.changes });
      });
    } else {
      try {
        const result = executeJsonRun(sql, params);
        resolve(result);
      } catch (err) {
        reject(err);
      }
    }
  });
}

// Mock SQL parser & executor for fallback JSON database
function executeJsonQuery(sql, params) {
  const normSql = sql.trim().replace(/\s+/g, ' ').toLowerCase();

  if (normSql.startsWith('select count(*)')) {
    const table = normSql.includes('products') ? 'products' : 
                  normSql.includes('parties') ? 'parties' : 'transactions';
    return [{ count: fallbackDb[table].length }];
  }

  if (normSql.includes('select id from products where sku = ?')) {
    const sku = params[0];
    const match = fallbackDb.products.find(p => p.sku === sku);
    return match ? [{ id: match.id }] : [];
  }

  if (normSql.includes('select id from parties where name = ?')) {
    const name = params[0];
    const match = fallbackDb.parties.find(p => p.name === name);
    return match ? [{ id: match.id }] : [];
  }

  if (normSql.includes('from users where username = ?')) {
    const username = params[0];
    const match = fallbackDb.users.find(u => u.username === username);
    return match ? [match] : [];
  }

  if (normSql.includes('from products') && normSql.includes('where id = ?')) {
    const id = params[0];
    const match = fallbackDb.products.find(p => p.id === id);
    return match ? [match] : [];
  }

  if (normSql.includes('from parties') && normSql.includes('where id = ?')) {
    const id = params[0];
    const match = fallbackDb.parties.find(p => p.id === id);
    return match ? [match] : [];
  }

  if (normSql.includes('from products') && normSql.includes('where sku = ?')) {
    const sku = params[0];
    const match = fallbackDb.products.find(p => p.sku === sku);
    return match ? [match] : [];
  }

  if (normSql.includes('from products')) {
    return fallbackDb.products;
  }

  if (normSql.includes('from parties')) {
    if (normSql.includes('where type = ?')) {
      const type = params[0];
      return fallbackDb.parties.filter(p => p.type === type);
    }
    return fallbackDb.parties;
  }

  if (normSql.includes('from transactions')) {
    // Richer transaction join simulation
    return fallbackDb.transactions.map(t => {
      const prod = fallbackDb.products.find(p => p.id === t.product_id) || {};
      const party = fallbackDb.parties.find(p => p.id === t.party_id) || {};
      return {
        id: t.id,
        product_id: t.product_id,
        party_id: t.party_id,
        type: t.type,
        quantity: t.quantity,
        price: t.price,
        date: t.date,
        product_sku: prod.sku,
        product_name: prod.name,
        party_name: party.name
      };
    });
  }

  throw new Error('Unsupported fallback SQL query: ' + sql);
}

function executeJsonRun(sql, params) {
  const normSql = sql.trim().replace(/\s+/g, ' ').toLowerCase();

  if (normSql.startsWith('insert into users')) {
    // INSERT INTO users (username, password_hash, saved_ui) VALUES (?, ?, ?)
    const username = params[0];
    const password_hash = params[1];
    const saved_ui = params[2] || '';
    if (fallbackDb.users.some(u => u.username === username)) {
      throw new Error('UNIQUE constraint failed: users.username');
    }
    const newId = fallbackDb.users.length + 1;
    fallbackDb.users.push({ id: newId, username, password_hash, saved_ui });
    saveFallbackDb();
    return { lastID: newId, changes: 1 };
  }

  if (normSql.startsWith('update users set saved_ui = ?')) {
    // UPDATE users SET saved_ui = ? WHERE id = ?
    const saved_ui = params[0];
    const id = params[1];
    const idx = fallbackDb.users.findIndex(u => u.id === parseInt(id));
    if (idx !== -1) {
      fallbackDb.users[idx].saved_ui = saved_ui;
      saveFallbackDb();
      return { lastID: id, changes: 1 };
    }
    return { lastID: null, changes: 0 };
  }

  if (normSql.startsWith('insert into products')) {
    // INSERT INTO products (sku, name, description, category, unit) VALUES (?, ?, ?, ?, ?)
    const sku = params[0];
    const name = params[1];
    const description = params[2];
    const category = params[3];
    const unit = params[4];
    if (fallbackDb.products.some(p => p.sku === sku)) {
      throw new Error('UNIQUE constraint failed: products.sku');
    }
    const newId = fallbackDb.products.length + 1;
    fallbackDb.products.push({ id: newId, sku, name, description, category, unit });
    saveFallbackDb();
    return { lastID: newId, changes: 1 };
  }

  if (normSql.startsWith('update products set')) {
    // UPDATE products SET sku = ?, name = ?, description = ?, category = ?, unit = ? WHERE id = ?
    const sku = params[0];
    const name = params[1];
    const description = params[2];
    const category = params[3];
    const unit = params[4];
    const id = params[5];
    const idx = fallbackDb.products.findIndex(p => p.id === parseInt(id));
    if (idx !== -1) {
      fallbackDb.products[idx] = { id: parseInt(id), sku, name, description, category, unit };
      saveFallbackDb();
      return { lastID: id, changes: 1 };
    }
    return { lastID: null, changes: 0 };
  }

  if (normSql.startsWith('delete from products where id = ?')) {
    const id = params[0];
    const idx = fallbackDb.products.findIndex(p => p.id === parseInt(id));
    if (idx !== -1) {
      fallbackDb.products.splice(idx, 1);
      saveFallbackDb();
      return { lastID: id, changes: 1 };
    }
    return { lastID: null, changes: 0 };
  }

  if (normSql.startsWith('insert into parties')) {
    // INSERT INTO parties (name, type, contact) VALUES (?, ?, ?)
    const name = params[0];
    const type = params[1];
    const contact = params[2];
    const newId = fallbackDb.parties.length + 1;
    fallbackDb.parties.push({ id: newId, name, type, contact });
    saveFallbackDb();
    return { lastID: newId, changes: 1 };
  }

  if (normSql.startsWith('update parties set')) {
    // UPDATE parties SET name = ?, type = ?, contact = ? WHERE id = ?
    const name = params[0];
    const type = params[1];
    const contact = params[2];
    const id = params[3];
    const idx = fallbackDb.parties.findIndex(p => p.id === parseInt(id));
    if (idx !== -1) {
      fallbackDb.parties[idx] = { id: parseInt(id), name, type, contact };
      saveFallbackDb();
      return { lastID: id, changes: 1 };
    }
    return { lastID: null, changes: 0 };
  }

  if (normSql.startsWith('delete from parties where id = ?')) {
    const id = params[0];
    const idx = fallbackDb.parties.findIndex(p => p.id === parseInt(id));
    if (idx !== -1) {
      fallbackDb.parties.splice(idx, 1);
      saveFallbackDb();
      return { lastID: id, changes: 1 };
    }
    return { lastID: null, changes: 0 };
  }

  if (normSql.startsWith('insert into transactions')) {
    // INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)
    const product_id = params[0];
    const party_id = params[1];
    const type = params[2];
    const quantity = parseFloat(params[3]);
    const price = parseFloat(params[4]);
    const date = params[5];
    const newId = fallbackDb.transactions.length + 1;
    fallbackDb.transactions.push({ id: newId, product_id, party_id, type, quantity, price, date });
    saveFallbackDb();
    return { lastID: newId, changes: 1 };
  }

  throw new Error('Unsupported fallback SQL mutation: ' + sql);
}

module.exports = {
  query,
  run,
  getDbType: () => dbType,
  initPromise
};
