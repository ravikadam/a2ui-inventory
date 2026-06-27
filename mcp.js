const readline = require('readline');
const db = require('./db');

// List of tools offered by the MCP Server
const TOOLS = [
  {
    name: 'list_products',
    description: 'Get all products/SKUs in the master catalog.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'create_product',
    description: 'Add a new product/SKU to the master catalog.',
    inputSchema: {
      type: 'object',
      properties: {
        sku: { type: 'string', description: 'Unique SKU code (e.g. SKU-SAM-99)' },
        name: { type: 'string', description: 'Name of the product' },
        description: { type: 'string', description: 'Description of the product features' },
        category: { type: 'string', description: 'Category e.g. Electronics, Accessories' },
        unit: { type: 'string', description: 'Unit of measure, e.g. Pcs, Box, Kg' }
      },
      required: ['sku', 'name', 'unit']
    }
  },
  {
    name: 'list_parties',
    description: 'Get a list of registered parties (suppliers and customers).',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['supplier', 'customer'], description: 'Optional filter by party type' }
      }
    }
  },
  {
    name: 'create_party',
    description: 'Register a new business party (supplier or customer).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name of the business or department' },
        type: { type: 'string', enum: ['supplier', 'customer'], description: 'Whether they supply stock or receive stock' },
        contact: { type: 'string', description: 'Contact info like email or phone number' }
      },
      required: ['name', 'type']
    }
  },
  {
    name: 'get_stock_levels',
    description: 'View current calculated stock in-hand balances for all products.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'record_receipt',
    description: 'Record receiving stock from a supplier (adds stock).',
    inputSchema: {
      type: 'object',
      properties: {
        product_id: { type: 'number', description: 'ID of the product being received' },
        party_id: { type: 'number', description: 'ID of the supplier party' },
        quantity: { type: 'number', description: 'Quantity received' },
        price: { type: 'number', description: 'Receipt cost price per unit' }
      },
      required: ['product_id', 'party_id', 'quantity', 'price']
    }
  },
  {
    name: 'record_issue',
    description: 'Record issuing stock to a customer or department (removes stock). Validates if sufficient stock exists.',
    inputSchema: {
      type: 'object',
      properties: {
        product_id: { type: 'number', description: 'ID of the product being issued' },
        party_id: { type: 'number', description: 'ID of the customer party' },
        quantity: { type: 'number', description: 'Quantity issued' },
        price: { type: 'number', description: 'Issue selling price per unit' }
      },
      required: ['product_id', 'party_id', 'quantity', 'price']
    }
  },
  {
    name: 'get_dashboard_summary',
    description: 'Get total SKU count, party count, stock valuation, and total physical item quantities in hand.',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  }
];

// Handles tool calls by invoking internal database functions
async function handleCallTool(name, args) {
  try {
    switch (name) {
      case 'list_products': {
        const rows = await db.query("SELECT * FROM products ORDER BY name ASC");
        return {
          content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }]
        };
      }
      
      case 'create_product': {
        const { sku, name: prodName, description, category, unit } = args;
        const result = await db.run(
          "INSERT INTO products (sku, name, description, category, unit) VALUES (?, ?, ?, ?, ?)",
          [sku, prodName, description || '', category || 'Uncategorized', unit]
        );
        return {
          content: [{ type: 'text', text: `Successfully registered product SKU "${sku}" (ID: ${result.lastID}).` }]
        };
      }

      case 'list_parties': {
        const { type } = args;
        let sql = "SELECT * FROM parties";
        let params = [];
        if (type) {
          sql += " WHERE type = ?";
          params.push(type);
        }
        sql += " ORDER BY name ASC";
        const rows = await db.query(sql, params);
        return {
          content: [{ type: 'text', text: JSON.stringify(rows, null, 2) }]
        };
      }

      case 'create_party': {
        const { name: partyName, type, contact } = args;
        const result = await db.run(
          "INSERT INTO parties (name, type, contact) VALUES (?, ?, ?)",
          [partyName, type, contact || '']
        );
        return {
          content: [{ type: 'text', text: `Successfully registered ${type} "${partyName}" (ID: ${result.lastID}).` }]
        };
      }

      case 'get_stock_levels': {
        const products = await db.query("SELECT * FROM products");
        const report = [];
        for (let p of products) {
          const receipts = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'", [p.id]);
          const issues = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'", [p.id]);
          const stock = (receipts[0]?.total || 0) - (issues[0]?.total || 0);
          report.push({
            id: p.id,
            sku: p.sku,
            name: p.name,
            unit: p.unit,
            stock: stock
          });
        }
        return {
          content: [{ type: 'text', text: JSON.stringify(report, null, 2) }]
        };
      }

      case 'record_receipt': {
        const { product_id, party_id, quantity, price } = args;
        // Verify supplier
        const parties = await db.query("SELECT type FROM parties WHERE id = ?", [party_id]);
        if (parties.length === 0 || parties[0].type !== 'supplier') {
          return {
            isError: true,
            content: [{ type: 'text', text: `Error: Party ID ${party_id} is not registered as a supplier.` }]
          };
        }

        const date = new Date().toISOString();
        const result = await db.run(
          "INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)",
          [product_id, party_id, 'receipt', parseFloat(quantity), parseFloat(price), date]
        );
        return {
          content: [{ type: 'text', text: `Recorded receipt transaction of ${quantity} units (ID: ${result.lastID}).` }]
        };
      }

      case 'record_issue': {
        const { product_id, party_id, quantity, price } = args;
        // Verify customer
        const parties = await db.query("SELECT type FROM parties WHERE id = ?", [party_id]);
        if (parties.length === 0 || parties[0].type !== 'customer') {
          return {
            isError: true,
            content: [{ type: 'text', text: `Error: Party ID ${party_id} is not registered as a customer.` }]
          };
        }

        // Check stock
        const receipts = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'", [product_id]);
        const issues = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'", [product_id]);
        const currentStock = (receipts[0]?.total || 0) - (issues[0]?.total || 0);

        if (currentStock < parseFloat(quantity)) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Error: Insufficient stock. Current stock is ${currentStock} units, cannot issue ${quantity} units.` }]
          };
        }

        const date = new Date().toISOString();
        const result = await db.run(
          "INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)",
          [product_id, party_id, 'issue', parseFloat(quantity), parseFloat(price), date]
        );
        return {
          content: [{ type: 'text', text: `Recorded issue transaction of ${quantity} units (ID: ${result.lastID}).` }]
        };
      }

      case 'get_dashboard_summary': {
        const prods = await db.query("SELECT COUNT(*) as count FROM products");
        const parties = await db.query("SELECT COUNT(*) as count FROM parties");
        const txs = await db.query("SELECT COUNT(*) as count FROM transactions");
        
        // Stock summary
        const stockList = await db.query("SELECT * FROM products");
        let totalQty = 0;
        let totalVal = 0;
        for (let p of stockList) {
          const receipts = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'", [p.id]);
          const issues = await db.query("SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'", [p.id]);
          const stock = (receipts[0]?.total || 0) - (issues[0]?.total || 0);
          
          const lastTx = await db.query("SELECT price FROM transactions WHERE product_id = ? AND type = 'receipt' ORDER BY date DESC LIMIT 1", [p.id]);
          const cost = lastTx[0]?.price || 0;
          
          totalQty += stock;
          totalVal += (stock * cost);
        }

        const summary = {
          totalProducts: prods[0]?.count || 0,
          totalParties: parties[0]?.count || 0,
          totalTransactions: txs[0]?.count || 0,
          totalStockQuantity: totalQty,
          totalStockValue: totalVal
        };

        return {
          content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }]
        };
      }

      default:
        return {
          isError: true,
          content: [{ type: 'text', text: `Error: Tool "${name}" not found.` }]
        };
    }
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Database error: ${err.message}` }]
    };
  }
}

// ----------------- HTTP SSE MCP Transport Implementation -----------------

let clients = [];

function initMcpExpress(app) {
  // SSE connection endpoint
  app.get('/api/mcp', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const connectionId = Math.random().toString(36).substring(2, 15);
    const client = { id: connectionId, res };
    clients.push(client);

    // Initial endpoint event telling client where to send POST messages
    res.write(`event: endpoint\n`);
    res.write(`data: /api/mcp/message?connection_id=${connectionId}\n\n`);

    req.on('close', () => {
      clients = clients.filter(c => c.id !== connectionId);
    });
  });

  // Client messages post endpoint
  app.post('/api/mcp/message', async (req, res) => {
    const connectionId = req.query.connection_id;
    const body = req.body;

    if (!body || !body.method) {
      return res.status(400).json({ jsonrpc: '2.0', error: { code: -32600, message: 'Invalid Request' }, id: body?.id || null });
    }

    const { method, params, id } = body;
    
    // Process JSON-RPC request
    if (method === 'initialize') {
      return res.json({
        jsonrpc: '2.0',
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: {}
          },
          serverInfo: {
            name: 'a2ui-inventory-mcp',
            version: '1.0.0'
          }
        },
        id
      });
    }

    if (method === 'tools/list') {
      return res.json({
        jsonrpc: '2.0',
        result: {
          tools: TOOLS
        },
        id
      });
    }

    if (method === 'tools/call') {
      const { name, arguments: args } = params;
      const toolResult = await handleCallTool(name, args);
      return res.json({
        jsonrpc: '2.0',
        result: toolResult,
        id
      });
    }

    // Default JSON-RPC method not found
    return res.json({
      jsonrpc: '2.0',
      error: { code: -32601, message: `Method not found: ${method}` },
      id
    });
  });
}

// ----------------- Command Line Stdio MCP Transport Implementation -----------------

function startStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false
  });

  rl.on('line', async (line) => {
    if (!line.trim()) return;
    try {
      const request = JSON.parse(line);
      const { method, params, id } = request;
      
      let response = { jsonrpc: '2.0', id };

      if (method === 'initialize') {
        response.result = {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'a2ui-inventory-mcp-stdio', version: '1.0.0' }
        };
      } else if (method === 'tools/list') {
        response.result = { tools: TOOLS };
      } else if (method === 'tools/call') {
        const { name, arguments: args } = params;
        response.result = await handleCallTool(name, args);
      } else {
        response.error = { code: -32601, message: `Method not found: ${method}` };
      }

      console.log(JSON.stringify(response));
    } catch (e) {
      console.log(JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32700, message: 'Parse error: ' + e.message },
        id: null
      }));
    }
  });
}

// If run directly (e.g. `node mcp.js` or via script), start in stdio mode
if (require.main === module) {
  console.error("Starting MCP Inventory Server in stdio mode...");
  startStdioServer();
}

module.exports = {
  initMcpExpress
};
