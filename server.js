const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const db = require('./db');
const { initMcpExpress } = require('./mcp');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// Simple password hashing (for demo purposes)
function hashPassword(pwd) {
  let hash = 0;
  for (let i = 0; i < pwd.length; i++) {
    hash = (hash << 5) - hash + pwd.charCodeAt(i);
    hash |= 0; // Convert to 32bit integer
  }
  return 'demo_hash_' + hash;
}

// ----------------- Authentication Endpoints -----------------

app.post('/api/auth/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  try {
    const pwdHash = hashPassword(password);
    const result = await db.run(
      "INSERT INTO users (username, password_hash, saved_ui) VALUES (?, ?, ?)",
      [username, pwdHash, '']
    );
    res.status(201).json({ message: 'User registered successfully', userId: result.lastID });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      res.status(400).json({ error: 'Username already exists' });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  try {
    const rows = await db.query("SELECT * FROM users WHERE username = ?", [username]);
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const user = rows[0];
    const pwdHash = hashPassword(password);
    if (user.password_hash !== pwdHash) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    res.json({
      message: 'Login successful',
      user: { id: user.id, username: user.username, saved_ui: user.saved_ui }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ----------------- Inventory API Endpoints -----------------

// Get all products
app.get('/api/products', async (req, res) => {
  try {
    const products = await db.query("SELECT * FROM products ORDER BY name ASC");
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create product
app.post('/api/products', async (req, res) => {
  const { sku, name, description, category, unit } = req.body;
  if (!sku || !name || !unit) {
    return res.status(400).json({ error: 'SKU, name, and unit are required fields' });
  }

  try {
    const result = await db.run(
      "INSERT INTO products (sku, name, description, category, unit) VALUES (?, ?, ?, ?, ?)",
      [sku, name, description || '', category || 'Uncategorized', unit]
    );
    res.status(201).json({ message: 'Product created successfully', productId: result.lastID });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      res.status(400).json({ error: 'Product SKU already exists' });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

// Get all parties
app.get('/api/parties', async (req, res) => {
  const { type } = req.query; // 'supplier' or 'customer'
  try {
    let queryStr = "SELECT * FROM parties";
    let params = [];
    if (type) {
      queryStr += " WHERE type = ?";
      params.push(type);
    }
    queryStr += " ORDER BY name ASC";
    const parties = await db.query(queryStr, params);
    res.json(parties);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create party
app.post('/api/parties', async (req, res) => {
  const { name, type, contact } = req.body;
  if (!name || !type) {
    return res.status(400).json({ error: 'Name and type are required' });
  }
  if (type !== 'supplier' && type !== 'customer') {
    return res.status(400).json({ error: "Type must be either 'supplier' or 'customer'" });
  }

  try {
    const result = await db.run(
      "INSERT INTO parties (name, type, contact) VALUES (?, ?, ?)",
      [name, type, contact || '']
    );
    res.status(201).json({ message: 'Party created successfully', partyId: result.lastID });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get stock status (calculated)
app.get('/api/stock', async (req, res) => {
  try {
    const products = await db.query("SELECT * FROM products");
    const stockReport = [];

    for (let p of products) {
      // Calculate receipts
      const receipts = await db.query(
        "SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'",
        [p.id]
      );
      // Calculate issues
      const issues = await db.query(
        "SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'",
        [p.id]
      );

      const totalReceipts = receipts[0]?.total || 0;
      const totalIssues = issues[0]?.total || 0;
      const balance = totalReceipts - totalIssues;

      // Get last transaction date and price
      const lastTx = await db.query(
        "SELECT price, date FROM transactions WHERE product_id = ? ORDER BY date DESC LIMIT 1",
        [p.id]
      );

      stockReport.push({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        unit: p.unit,
        receipts: totalReceipts,
        issues: totalIssues,
        stock: balance,
        lastPrice: lastTx[0]?.price || 0,
        lastUpdated: lastTx[0]?.date || 'No transactions'
      });
    }

    res.json(stockReport);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get transactions
app.get('/api/transactions', async (req, res) => {
  try {
    // In SQL fallback, db.query handles joins mock-style. In SQLite, we run standard SQL.
    let transactions;
    if (db.getDbType() === 'sqlite') {
      transactions = await db.query(`
        SELECT t.id, t.product_id, t.type, t.quantity, t.price, t.date,
               p.sku as product_sku, p.name as product_name,
               pt.name as party_name
        FROM transactions t
        LEFT JOIN products p ON t.product_id = p.id
        LEFT JOIN parties pt ON t.party_id = pt.id
        ORDER BY t.date DESC
      `);
    } else {
      transactions = await db.query("SELECT * FROM transactions");
    }
    res.json(transactions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Record a transaction (receipt/issue)
app.post('/api/transactions', async (req, res) => {
  const { product_id, party_id, type, quantity, price, date } = req.body;
  if (!product_id || !party_id || !type || !quantity || !price) {
    return res.status(400).json({ error: 'product_id, party_id, type, quantity, and price are required fields' });
  }
  if (type !== 'receipt' && type !== 'issue') {
    return res.status(400).json({ error: "Transaction type must be 'receipt' or 'issue'" });
  }

  try {
    // Validate product and party exist
    const prods = await db.query("SELECT * FROM products WHERE id = ?", [product_id]);
    if (prods.length === 0) return res.status(404).json({ error: 'Product not found' });

    const parties = await db.query("SELECT * FROM parties WHERE id = ?", [party_id]);
    if (parties.length === 0) return res.status(404).json({ error: 'Party not found' });

    const party = parties[0];
    if (type === 'receipt' && party.type !== 'supplier') {
      return res.status(400).json({ error: 'Receipt transactions must be associated with a supplier' });
    }
    if (type === 'issue' && party.type !== 'customer') {
      return res.status(400).json({ error: 'Issue transactions must be associated with a customer' });
    }

    // Check stock if issue
    if (type === 'issue') {
      const receipts = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'", [product_id]);
      const issues = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'", [product_id]);
      const currentStock = (receipts[0]?.total || 0) - (issues[0]?.total || 0);

      if (currentStock < parseFloat(quantity)) {
        return res.status(400).json({ error: `Insufficient stock. Current stock is ${currentStock} but requested issue is ${quantity}` });
      }
    }

    const txDate = date || new Date().toISOString();
    const result = await db.run(
      "INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)",
      [product_id, party_id, type, parseFloat(quantity), parseFloat(price), txDate]
    );

    res.status(201).json({ message: 'Transaction recorded successfully', transactionId: result.lastID });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Dashboard reports summary
app.get('/api/reports/dashboard', async (req, res) => {
  try {
    const products = await db.query("SELECT COUNT(*) as count FROM products");
    const parties = await db.query("SELECT COUNT(*) as count FROM parties");
    const transactions = await db.query("SELECT COUNT(*) as count FROM transactions");
    
    // Get stock levels to calculate totals
    const stockList = await db.query("SELECT * FROM products");
    let totalStockQty = 0;
    let totalStockValue = 0;
    
    for (let p of stockList) {
      const receipts = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'", [p.id]);
      const issues = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'", [p.id]);
      const stock = (receipts[0]?.total || 0) - (issues[0]?.total || 0);
      
      const lastTx = await db.query("SELECT price FROM transactions WHERE product_id = ? AND type = 'receipt' ORDER BY date DESC LIMIT 1", [p.id]);
      const cost = lastTx[0]?.price || 0;
      
      totalStockQty += stock;
      totalStockValue += (stock * cost);
    }

    res.json({
      productCount: products[0]?.count || 0,
      partyCount: parties[0]?.count || 0,
      transactionCount: transactions[0]?.count || 0,
      totalStockQuantity: totalStockQty,
      totalStockValue: parseFloat(totalStockValue.toFixed(2))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ----------------- User UI Customization Endpoints -----------------

// Save UI layout for user
app.post('/api/user/ui', async (req, res) => {
  const { userId, savedUi } = req.body;
  if (!userId) {
    return res.status(400).json({ error: 'userId is required' });
  }

  try {
    const uiString = typeof savedUi === 'string' ? savedUi : JSON.stringify(savedUi);
    await db.run("UPDATE users SET saved_ui = ? WHERE id = ?", [uiString, userId]);
    res.json({ message: 'Dashboard UI configuration saved successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get UI layout for user
app.get('/api/user/ui', async (req, res) => {
  const { userId } = req.query;
  if (!userId) {
    return res.status(400).json({ error: 'userId is required' });
  }

  try {
    const rows = await db.query("SELECT saved_ui FROM users WHERE id = ?", [userId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    let savedUi = rows[0].saved_ui || '';
    if (savedUi) {
      try {
        savedUi = JSON.parse(savedUi);
      } catch (e) {
        // Leave as string
      }
    }
    res.json({ savedUi });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ----------------- A2UI Chat Agent Endpoint -----------------

app.post('/api/agent/chat', async (req, res) => {
  const { prompt, currentComponents, apiKey } = req.body;
  if (!prompt) {
    return res.status(400).json({ error: 'Prompt is required' });
  }

  // System instructions for the A2UI agent
  const systemPrompt = `You are an expert AI dashboard designer specializing in A2UI (Agent-to-User Interface) protocol.
A2UI is a strictly declarative UI streaming protocol. Your job is to generate a list of A2UI messages that build or update a dynamic inventory dashboard.

### Schema Spec for Basic Catalog:
You have a flat list of components (adjacency list). Each component has an "id" and a "component" type.
Supported components:
1. "Container": properties: { "direction": "row"|"column", "spacing": 0..5, "align": "start"|"center"|"end"|"stretch", "justify": "start"|"center"|"between", "children": [child_ids] }
2. "Card": properties: { "title": "string", "subtitle": "string", "children": [child_ids] }
3. "Text": properties: { "text": "markdown text", "variant": "h1"|"h2"|"h3"|"body"|"caption", "color": "default"|"muted"|"success"|"warning"|"danger" }
4. "TextField" / "NumberField": properties: { "label": "string", "placeholder": "string", "binding": "JSON Pointer to data model" }
5. "SelectField": properties: { "label": "string", "binding": "JSON Pointer to data model", "optionsBinding": "JSON Pointer to options list in data model (array of objects with value, label)" }
6. "Button": properties: { "label": "string", "variant": "primary"|"secondary"|"danger", "action": ActionObject }
7. "Table": properties: { "columns": [ { "key": "string", "label": "string" } ], "dataBinding": "JSON Pointer to array in data model" }
8. "Alert": properties: { "message": "string", "type": "info"|"warning"|"success"|"danger" }

### Data Model Bindings:
The frontend initializes a local data model containing tables fetched from the database APIs:
- "/products": array of products: { id, sku, name, description, category, unit }
- "/parties": array of all parties: { id, name, type, contact }
- "/suppliers": array of suppliers: { value: id, label: name }
- "/customers": array of customers: { value: id, label: name }
- "/stockList": array of stock status: { product_id, sku, name, category, unit, receipts, issues, stock, lastPrice }
- "/transactions": array of transactions: { id, type, quantity, price, date, product_sku, product_name, party_name }
- "/dashboardSummary": object: { productCount, partyCount, transactionCount, totalStockQuantity, totalStockValue }

New computed paths (calculated on the client):
- "/top6Products": array of the top 6 products by stock quantity.
- "/topProduct1Name": name of the product with the highest stock level.
- "/topProduct2Name": name of the product with the second highest stock level.
- "/selectedProductId": input path representing the currently selected product ID.
- "/filteredTransactions": array of transactions for the product matching "/selectedProductId".
- "/selectedProductName": SKU + Name of the product matching "/selectedProductId".

Input Bindings (used for forms):
- "/newProduct": { sku, name, description, category, unit }
- "/newParty": { name, type, contact }
- "/newTx": { product_id, party_id, type, quantity, price }

### ActionObject Schemas (Local Actions):
We support executing operations locally. You can attach these to buttons:
1. Api Call Action:
{
  "type": "api_call",
  "url": "/api/products" | "/api/parties" | "/api/transactions",
  "method": "POST",
  "bodyMap": {
    "sku": "/newProduct/sku",
    "name": "/newProduct/name",
    "description": "/newProduct/description",
    "category": "/newProduct/category",
    "unit": "/newProduct/unit"
  },
  "onSuccess": {
    "type": "sequence",
    "actions": [
      { "type": "toast", "message": "Success notification message" },
      { "type": "refresh_data", "paths": ["/products", "/stockList", "/dashboardSummary", "/transactions"] },
      { "type": "clear_data", "paths": ["/newProduct", "/newParty", "/newTx"] }
    ]
  }
}
2. Set Data Action (Sets value directly on the client):
{
  "type": "set_data",
  "path": "/selectedProductId",
  "value": 123
}

### Clickable Table Links:
Inside the "Table" component columns list, if key is "sku", you can add "onSkuClick" to render cells as links:
{
  "id": "stock-table",
  "component": "Table",
  "columns": [
    { "key": "sku", "label": "SKU" },
    { "key": "name", "label": "Name" }
  ],
  "dataBinding": "/top6Products",
  "onSkuClick": { "path": "/selectedProductId", "valueKey": "product_id" }
}
Clicking a link in the SKU column will automatically update the data model at "/selectedProductId", which dynamically triggers calculations for "/filteredTransactions" and "/selectedProductName".

### Product Movement Guideline (CRITICAL):
If the user requests to see product movement, transactions history, or logs for a selected item/SKU:
1. You MUST define a Table component whose dataBinding is "/filteredTransactions" (this shows the selected item's transactions). Include columns like date, type, quantity, price, party_name.
2. Put this movement table in a side-by-side or stacked Card/Container next to the stock table so they are visible on the same page.
3. You can show the selected SKU name by using "{/selectedProductName}" in the movement card's title or subtitle.
4. Ensure the main stock table (bound to "/top6Products" or "/stockList") contains the "onSkuClick" configuration targeting "/selectedProductId" (e.g. onSkuClick: { "path": "/selectedProductId", "valueKey": "product_id" }) on the main table or on the SKU column object. Without this, the link is broken. Do not omit the movement table.

### Output Format:
Return a JSON object with a single key "messages" containing a JSON array of A2UI messages. No explanations, no markdown blocks. Just the JSON object.
Example structure of JSON object to return:
{
  "messages": [
    {
      "version": "v1.0",
      "createSurface": {
        "surfaceId": "dashboard-canvas",
        "catalogId": "https://a2ui.org/catalogs/basic/catalog.json"
      }
    },
    {
      "version": "v1.0",
      "updateComponents": {
        "surfaceId": "dashboard-canvas",
        "components": [
          { "id": "root", "component": "Container", "direction": "column", "spacing": 3, "children": ["title-card"] }
        ]
      }
    }
  ]
}`;

  const activeKey = apiKey || process.env.OPENAI_API_KEY;

  if (activeKey) {
    try {
      const isOpenAI = activeKey.startsWith('sk-');
      let response;

      if (isOpenAI) {
        // Call OpenAI Chat Completions API
        response = await fetch(
          'https://api.openai.com/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${activeKey}`
            },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: `User request: "${prompt}"\nCurrent components configuration: ${JSON.stringify(currentComponents)}` }
              ],
              response_format: { type: 'json_object' }
            })
          }
        );

        const data = await response.json();
        console.log('OpenAI API status:', response.status);
        if (data.choices && data.choices[0] && data.choices[0].message) {
          const content = data.choices[0].message.content;
          console.log('OpenAI raw content:', content);
          const parsed = JSON.parse(content);
          let a2uiMessages = parsed;
          if (parsed.messages && Array.isArray(parsed.messages)) {
            a2uiMessages = parsed.messages;
          } else if (Array.isArray(parsed)) {
            a2uiMessages = parsed;
          }
          return res.json({ messages: a2uiMessages });
        } else {
          throw new Error(data.error?.message || 'Empty or invalid response from OpenAI');
        }
      } else {
        // Call Gemini API
        response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${activeKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                { role: 'user', parts: [{ text: `${systemPrompt}\n\nUser request: "${prompt}"\nCurrent components configuration: ${JSON.stringify(currentComponents)}` }] }
              ],
              generationConfig: {
                responseMimeType: 'application/json'
              }
            })
          }
        );

        const data = await response.json();
        if (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts[0]) {
          let textResult = data.candidates[0].content.parts[0].text;
          textResult = textResult.replace(/^```json\s*/, '').replace(/```$/, '').trim();
          const parsed = JSON.parse(textResult);
          let a2uiMessages = parsed;
          if (parsed.messages && Array.isArray(parsed.messages)) {
            a2uiMessages = parsed.messages;
          }
          return res.json({ messages: a2uiMessages });
        } else {
          throw new Error(data.error?.message || 'Empty or invalid response from Gemini');
        }
      }
    } catch (err) {
      console.error('AI API call failed, using fallback mock generator', err.message);
      return res.json({ messages: generateMockA2UIResponse(prompt), warning: 'Used local mock AI generator: ' + err.message });
    }
  } else {
    // Generate high-quality mock layout based on user's keywords
    return res.json({ messages: generateMockA2UIResponse(prompt) });
  }
});

// Helper for generating dynamic mock responses based on prompt keywords
function generateMockA2UIResponse(prompt) {
  const normPrompt = prompt.toLowerCase();
  
  let surfaceId = "dashboard-canvas";
  let createMsg = {
    version: "v1.0",
    createSurface: {
      surfaceId: surfaceId,
      catalogId: "https://a2ui.org/catalogs/basic/catalog.json"
    }
  };

  let components = [];
  
  if (normPrompt.includes('top 6') || normPrompt.includes('top two') || normPrompt.includes('valuation') || normPrompt.includes('movement')) {
    components = [
      { id: "root", component: "Container", direction: "column", spacing: 3, children: ["header-text", "alert-banner", "stats-row", "split-row"] },
      { id: "header-text", component: "Text", text: "# Inventory Control Tower (Custom Layout)\nReal-time stock balance, top products, and movement history.", variant: "h1" },
      { id: "alert-banner", component: "Alert", message: "Click any SKU link in the Stock Balances table to view its full transaction history on the right.", type: "success" },
      
      // Stats Cards Row (Valuation removed)
      { id: "stats-row", component: "Container", direction: "row", spacing: 2, children: ["card-sku-count", "card-top-products"] },
      
      { id: "card-sku-count", component: "Card", title: "Active SKUs", subtitle: "Product Master Count", children: ["txt-sku-count"] },
      { id: "txt-sku-count", component: "Text", text: "## {/dashboardSummary/productCount} Products\nUnique catalog codes registered", variant: "body" },
      
      { id: "card-top-products", component: "Card", title: "Top Products by Stock Quantity", subtitle: "Name of top two products", children: ["txt-top-products"] },
      { id: "txt-top-products", component: "Text", text: "1. **{/topProduct1Name}**\n2. **{/topProduct2Name}**", variant: "body" },
      
      // Split layout row
      { id: "split-row", component: "Container", direction: "row", spacing: 3, children: ["stock-card", "recent-tx-card"] },
      
      // Top 6 Stock balances (No Category column, SKU onSkuClick)
      { id: "stock-card", component: "Card", title: "Top 6 Products Stock", subtitle: "Calculated stock on hand (Category removed)", children: ["stock-table"] },
      { 
        id: "stock-table", 
        component: "Table", 
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Item Name" },
          { key: "stock", label: "Qty in Hand" },
          { key: "unit", label: "Unit" }
        ],
        dataBinding: "/top6Products",
        onSkuClick: { path: "/selectedProductId", valueKey: "product_id" }
      },

      // Product Movement history
      { id: "recent-tx-card", component: "Card", title: "Product Movements", subtitle: "History for: {/selectedProductName}", children: ["recent-tx-table"] },
      { 
        id: "recent-tx-table", 
        component: "Table", 
        columns: [
          { key: "date", label: "Date" },
          { key: "type", label: "Type" },
          { key: "quantity", label: "Qty" },
          { key: "price", label: "Price ($)" },
          { key: "party_name", label: "Party" }
        ],
        dataBinding: "/filteredTransactions" 
      }
    ];
  } else if (normPrompt.includes('product') || normPrompt.includes('sku') || normPrompt.includes('master')) {
    // Generate Product Master View
    components = [
      { id: "root", component: "Container", direction: "column", spacing: 3, children: ["header-text", "split-row"] },
      { id: "header-text", component: "Text", text: "# Product Master Management\nView and manage your inventory item catalog (SKUs) below.", variant: "h2" },
      { id: "split-row", component: "Container", direction: "row", spacing: 3, children: ["product-form-card", "product-list-card"] },
      
      // Form Card
      { id: "product-form-card", component: "Card", title: "Add New Product SKU", subtitle: "Define catalog details for stock tracking", children: ["form-container"] },
      { id: "form-container", component: "Container", direction: "column", spacing: 2, children: ["input-sku", "input-name", "input-desc", "input-cat", "input-unit", "btn-submit"] },
      { id: "input-sku", component: "TextField", label: "SKU Code", placeholder: "e.g. SKU-APP-88", binding: "/newProduct/sku" },
      { id: "input-name", component: "TextField", label: "Product Name", placeholder: "e.g. Apple Airpods Pro", binding: "/newProduct/name" },
      { id: "input-desc", component: "TextField", label: "Description", placeholder: "e.g. Noise cancelling wireless earbuds", binding: "/newProduct/description" },
      { id: "input-cat", component: "TextField", label: "Category", placeholder: "e.g. Accessories", binding: "/newProduct/category" },
      { id: "input-unit", component: "TextField", label: "Measurement Unit", placeholder: "e.g. Pcs, Box, Kg", binding: "/newProduct/unit" },
      { 
        id: "btn-submit", 
        component: "Button", 
        label: "Create Product SKU", 
        variant: "primary",
        action: {
          type: "api_call",
          url: "/api/products",
          method: "POST",
          bodyMap: {
            sku: "/newProduct/sku",
            name: "/newProduct/name",
            description: "/newProduct/description",
            category: "/newProduct/category",
            unit: "/newProduct/unit"
          },
          onSuccess: {
            type: "sequence",
            actions: [
              { type: "toast", message: "Product SKU added to master catalog!" },
              { type: "refresh_data", paths: ["/products", "/stockList", "/dashboardSummary"] },
              { type: "clear_data", paths: ["/newProduct"] }
            ]
          }
        }
      },

      // List Card
      { id: "product-list-card", component: "Card", title: "Active SKU Registry", subtitle: "Currently configured product master database", children: ["product-table"] },
      { 
        id: "product-table", 
        component: "Table", 
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Product Name" },
          { key: "category", label: "Category" },
          { key: "unit", label: "Unit" }
        ],
        dataBinding: "/products" 
      }
    ];
  } else if (normPrompt.includes('issue') || normPrompt.includes('receipt') || normPrompt.includes('transaction')) {
    // Generate Transaction (Issues & Receipts) View
    components = [
      { id: "root", component: "Container", direction: "column", spacing: 3, children: ["header-text", "split-row"] },
      { id: "header-text", component: "Text", text: "# Stock Transactions\nRecord stock receipts from suppliers and issues to customers/departments.", variant: "h2" },
      { id: "split-row", component: "Container", direction: "row", spacing: 3, children: ["tx-form-card", "tx-history-card"] },
      
      // Transaction Form
      { id: "tx-form-card", component: "Card", title: "Record Stock Movement", subtitle: "Select items, parties and quantities", children: ["tx-form-container"] },
      { id: "tx-form-container", component: "Container", direction: "column", spacing: 2, children: ["select-tx-type", "select-product", "select-party", "input-qty", "input-price", "btn-submit-tx"] },
      
      { id: "select-tx-type", component: "SelectField", label: "Movement Type", binding: "/newTx/type", optionsBinding: "/txTypes" },
      { id: "select-product", component: "SelectField", label: "Select SKU / Product", binding: "/newTx/product_id", optionsBinding: "/productsListOptions" },
      { id: "select-party", component: "SelectField", label: "Select Associated Party", binding: "/newTx/party_id", optionsBinding: "/partiesListOptions" },
      { id: "input-qty", component: "NumberField", label: "Quantity", binding: "/newTx/quantity" },
      { id: "input-price", component: "NumberField", label: "Price per Unit ($)", binding: "/newTx/price" },
      
      { 
        id: "btn-submit-tx", 
        component: "Button", 
        label: "Record Stock Transaction", 
        variant: "primary",
        action: {
          type: "api_call",
          url: "/api/transactions",
          method: "POST",
          bodyMap: {
            product_id: "/newTx/product_id",
            party_id: "/newTx/party_id",
            type: "/newTx/type",
            quantity: "/newTx/quantity",
            price: "/newTx/price"
          },
          onSuccess: {
            type: "sequence",
            actions: [
              { type: "toast", message: "Transaction successfully booked and stock updated!" },
              { type: "refresh_data", paths: ["/transactions", "/stockList", "/dashboardSummary"] },
              { type: "clear_data", paths: ["/newTx"] }
            ]
          }
        }
      },

      // History Card
      { id: "tx-history-card", component: "Card", title: "Recent Transactions Log", subtitle: "Live audit feed of latest stock transactions", children: ["tx-table"] },
      { 
        id: "tx-table", 
        component: "Table", 
        columns: [
          { key: "date", label: "Date" },
          { key: "product_sku", label: "SKU" },
          { key: "product_name", label: "Product Name" },
          { key: "type", label: "Type" },
          { key: "quantity", label: "Qty" },
          { key: "price", label: "Price ($)" },
          { key: "party_name", label: "Party" }
        ],
        dataBinding: "/transactions" 
      }
    ];
  } else if (normPrompt.includes('party') || normPrompt.includes('supplier') || normPrompt.includes('customer')) {
    // Generate Party Master View
    components = [
      { id: "root", component: "Container", direction: "column", spacing: 3, children: ["header-text", "split-row"] },
      { id: "header-text", component: "Text", text: "# Contacts & Parties Master\nConfigure suppliers (vendors) and customers/departments below.", variant: "h2" },
      { id: "split-row", component: "Container", direction: "row", spacing: 3, children: ["party-form-card", "party-list-card"] },

      // Form Card
      { id: "party-form-card", component: "Card", title: "Register Business Party", subtitle: "Add external supplier or internal issuing customer", children: ["party-form"] },
      { id: "party-form", component: "Container", direction: "column", spacing: 2, children: ["party-name", "party-type", "party-contact", "btn-party-submit"] },
      { id: "party-name", component: "TextField", label: "Party / Business Name", placeholder: "e.g. Dell Distributor East", binding: "/newParty/name" },
      { id: "party-type", component: "SelectField", label: "Party Type", binding: "/newParty/type", optionsBinding: "/partyTypes" },
      { id: "party-contact", component: "TextField", label: "Email / Phone Contact", placeholder: "e.g. supplies@dell.com", binding: "/newParty/contact" },
      {
        id: "btn-party-submit",
        component: "Button",
        label: "Save Party",
        variant: "primary",
        action: {
          type: "api_call",
          url: "/api/parties",
          method: "POST",
          bodyMap: {
            name: "/newParty/name",
            type: "/newParty/type",
            contact: "/newParty/contact"
          },
          onSuccess: {
            type: "sequence",
            actions: [
              { type: "toast", message: "Business party registered successfully!" },
              { type: "refresh_data", paths: ["/parties", "/dashboardSummary"] },
              { type: "clear_data", paths: ["/newParty"] }
            ]
          }
        }
      },

      // List Card
      { id: "party-list-card", component: "Card", title: "Registered Partners", subtitle: "List of authorized suppliers and issues receivers", children: ["party-table"] },
      {
        id: "party-table",
        component: "Table",
        columns: [
          { key: "name", label: "Business Name" },
          { key: "type", label: "Type" },
          { key: "contact", label: "Contact Details" }
        ],
        dataBinding: "/parties"
      }
    ];
  } else {
    // Generate default Dashboard summary view
    components = [
      { id: "root", component: "Container", direction: "column", spacing: 3, children: ["header-text", "alert-banner", "stats-row", "split-row"] },
      { id: "header-text", component: "Text", text: "# Inventory Control Tower\nReal-time stock balance, valuation, and master database registry.", variant: "h1" },
      { id: "alert-banner", component: "Alert", message: "System operational. Stock valuation is based on latest receipt costs.", type: "success" },
      
      // Stats Cards Row
      { id: "stats-row", component: "Container", direction: "row", spacing: 2, children: ["card-sku-count", "card-stock-qty", "card-stock-val"] },
      
      { id: "card-sku-count", component: "Card", title: "Active SKUs", subtitle: "Product Master Count", children: ["txt-sku-count"] },
      { id: "txt-sku-count", component: "Text", text: "## {/dashboardSummary/productCount} Products\nUnique catalog codes registered", variant: "body" },
      
      { id: "card-stock-qty", component: "Card", title: "Total Items in Stock", subtitle: "Sum of current physical balances", children: ["txt-stock-qty"] },
      { id: "txt-stock-qty", component: "Text", text: "## {/dashboardSummary/totalStockQuantity} Units\nTotal count across all items", variant: "body" },
      
      { id: "card-stock-val", component: "Card", title: "Total Portfolio Valuation", subtitle: "Asset inventory value", children: ["txt-stock-val"] },
      { id: "txt-stock-val", component: "Text", text: "## ${/dashboardSummary/totalStockValue}\nBased on recent vendor costs", variant: "body" },
      
      // Splitted table view
      { id: "split-row", component: "Container", direction: "row", spacing: 3, children: ["stock-card", "recent-tx-card"] },
      
      // Stock balances
      { id: "stock-card", component: "Card", title: "Physical Stock Balances", subtitle: "Live calculated stock on hand", children: ["stock-table"] },
      { 
        id: "stock-table", 
        component: "Table", 
        columns: [
          { key: "sku", label: "SKU" },
          { key: "name", label: "Item Name" },
          { key: "category", label: "Category" },
          { key: "stock", label: "Qty in Hand" },
          { key: "unit", label: "Unit" }
        ],
        dataBinding: "/stockList" 
      },

      // Recent Transactions
      { id: "recent-tx-card", component: "Card", title: "Recent Movements", subtitle: "Latest receipts and issues", children: ["recent-tx-table"] },
      { 
        id: "recent-tx-table", 
        component: "Table", 
        columns: [
          { key: "date", label: "Date" },
          { key: "product_sku", label: "SKU" },
          { key: "type", label: "Type" },
          { key: "quantity", label: "Qty" },
          { key: "party_name", label: "Party" }
        ],
        dataBinding: "/transactions" 
      }
    ];
  }

  let componentsMsg = {
    version: "v1.0",
    updateComponents: {
      surfaceId: surfaceId,
      components: components
    }
  };

  return [createMsg, componentsMsg];
}

// ----------------- Initialize MCP SSE routes -----------------
initMcpExpress(app);

app.listen(PORT, () => {
  console.log(`Inventory Demo Server running at http://localhost:${PORT}`);
});
