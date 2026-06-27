const db = require('./db');
const assert = require('assert').strict;

async function runTests() {
  console.log("=== Starting Inventory System Integration Tests ===");
  
  try {
    // Wait for database tables to create and seed
    await db.initPromise;
    console.log(`Database engine loaded: ${db.getDbType().toUpperCase()}`);

    // 1. Clean up old test data to ensure clean runs
    console.log("1. Cleaning old test records...");
    await db.run("DELETE FROM transactions WHERE product_id IN (SELECT id FROM products WHERE sku LIKE 'TEST-SKU-%')");
    await db.run("DELETE FROM products WHERE sku LIKE 'TEST-SKU-%'");
    await db.run("DELETE FROM parties WHERE name LIKE 'Test Party %'");
    await db.run("DELETE FROM users WHERE username = 'test_user_99'");

    // 2. Auth Test: Register User
    console.log("2. Testing User Registration...");
    const regResult = await db.run(
      "INSERT INTO users (username, password_hash, saved_ui) VALUES (?, ?, ?)",
      ['test_user_99', 'test_password_hash', '']
    );
    assert.ok(regResult.lastID, "User ID should be generated");
    console.log("   - User registration OK");

    // 3. Auth Test: Duplicate User Check
    console.log("3. Testing Duplicate User Constraint...");
    await assert.rejects(
      db.run("INSERT INTO users (username, password_hash, saved_ui) VALUES (?, ?, ?)", ['test_user_99', 'hash', '']),
      /UNIQUE/,
      "Should throw unique constraint exception on duplicate username"
    );
    console.log("   - Duplicate registration check OK");

    // 4. Products Test: Create Product
    console.log("4. Testing Product Creation...");
    const prodResult = await db.run(
      "INSERT INTO products (sku, name, description, category, unit) VALUES (?, ?, ?, ?, ?)",
      ['TEST-SKU-01', 'Test Widget A', 'Automated testing tool item', 'Testing', 'Box']
    );
    const testProductId = prodResult.lastID;
    assert.ok(testProductId, "Product ID should be generated");

    const prods = await db.query("SELECT * FROM products WHERE sku = ?", ['TEST-SKU-01']);
    assert.equal(prods.length, 1);
    assert.equal(prods[0].name, 'Test Widget A');
    console.log("   - Product creation OK");

    // 5. Parties Test: Create Parties
    console.log("5. Testing Party Creation...");
    const supplierResult = await db.run(
      "INSERT INTO parties (name, type, contact) VALUES (?, ?, ?)",
      ['Test Party Supplier', 'supplier', 'supplier@test.com']
    );
    const customerResult = await db.run(
      "INSERT INTO parties (name, type, contact) VALUES (?, ?, ?)",
      ['Test Party Customer', 'customer', 'customer@test.com']
    );
    const testSupplierId = supplierResult.lastID;
    const testCustomerId = customerResult.lastID;
    assert.ok(testSupplierId, "Supplier ID should be generated");
    assert.ok(testCustomerId, "Customer ID should be generated");
    console.log("   - Supplier and customer registration OK");

    // 6. Transactions Test: Record Receipt
    console.log("6. Testing Receipt Transaction (Adding stock)...");
    const receiptResult = await db.run(
      "INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)",
      [testProductId, testSupplierId, 'receipt', 100, 15.50, new Date().toISOString()]
    );
    assert.ok(receiptResult.lastID, "Receipt transaction ID should be generated");
    console.log("   - Receipt booked OK");

    // 7. Transactions Test: Record Issue
    console.log("7. Testing Issue Transaction (Removing stock)...");
    const issueResult = await db.run(
      "INSERT INTO transactions (product_id, party_id, type, quantity, price, date) VALUES (?, ?, ?, ?, ?, ?)",
      [testProductId, testCustomerId, 'issue', 40, 25.00, new Date().toISOString()]
    );
    assert.ok(issueResult.lastID, "Issue transaction ID should be generated");
    console.log("   - Issue booked OK");

    // 8. Calculation Test: Compute Stock Level
    console.log("8. Testing Stock Level Computation...");
    const receipts = await db.query(
      "SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'receipt'",
      [testProductId]
    );
    const issues = await db.query(
      "SELECT SUM(quantity) as total FROM transactions WHERE product_id = ? AND type = 'issue'",
      [testProductId]
    );
    const balance = (receipts[0].total || 0) - (issues[0].total || 0);
    assert.equal(balance, 60, "Stock balance should be 100 - 40 = 60");
    console.log(`   - Stock calculation OK: balance is ${balance}`);

    // 9. UI Storage Test: Save and Retrieve layout config
    console.log("9. Testing Custom UI Layout Storage...");
    const mockLayout = JSON.stringify([{ id: "root", type: "Container", children: ["card-1"] }]);
    await db.run("UPDATE users SET saved_ui = ? WHERE id = ?", [mockLayout, regResult.lastID]);
    
    const userRows = await db.query("SELECT saved_ui FROM users WHERE id = ?", [regResult.lastID]);
    assert.equal(userRows[0].saved_ui, mockLayout, "Saved UI layout should match saved JSON");
    console.log("   - UI storage write & read OK");

    console.log("\n=== Integration Tests Completed Successfully! ===");
    console.log("Everything is building, saving, and verifying correctly.\n");
  } catch (err) {
    console.error("\n!!! INTEGRATION TEST FAILED !!!");
    console.error(err);
    process.exit(1);
  }
}

runTests();
