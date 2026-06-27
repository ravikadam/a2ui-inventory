const assert = require('assert').strict;

async function testAgentGeneration() {
  console.log("=== Starting AI Chat Agent Verification Test ===");

  const prompt = "I want to see active SKU and along with top 6 products , I need to name of top two products. Remove Total Portfolio Valuation widget. For physical stock balance do not show Category. Also allow me to see movement for one of the product in same physical stock balance UI - provide link for that on SKU";
  
  try {
    // Call the server chat endpoint directly
    console.log("1. Sending custom user layout prompt to /api/agent/chat...");
    
    const response = await fetch('http://localhost:3000/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: prompt,
        currentComponents: [],
        apiKey: process.env.OPENAI_API_KEY // Use the valid key from environment
      })
    });

    const data = await response.json();
    assert.equal(response.status, 200, "Response status should be 200");
    assert.ok(data.messages, "Response should contain messages list");
    console.log("   - Server response OK");

    console.log("2. Inspecting generated A2UI component tree...");
    
    // Find the updateComponents message
    const updateMsg = data.messages.find(m => m.updateComponents);
    assert.ok(updateMsg, "Should contain an updateComponents message");
    
    const components = updateMsg.updateComponents.components;
    assert.ok(Array.isArray(components), "Components should be an array");
    console.log(`   - Received ${components.length} component definitions from AI agent`);

    // Verify: Stock table is defined (can bind to /stockList or /top6Products)
    const stockTable = components.find(c => c.component === 'Table' && (c.dataBinding === '/stockList' || c.dataBinding === '/top6Products'));
    assert.ok(stockTable, "Should define stock balance Table component");

    // Verify: Category column is removed
    const hasCategory = stockTable.columns.some(col => col.key === 'category');
    assert.ok(!hasCategory, "stock-table must not contain 'category' column");
    console.log("   - Verified: 'category' column removed from physical stock balances");

    // Verify: onSkuClick link configuration is set on the table or column
    const hasClickAction = stockTable.onSkuClick || stockTable.columns.some(col => col.onSkuClick);
    assert.ok(hasClickAction, "stock-table must have 'onSkuClick' interaction defined on table or column");
    const clickAction = stockTable.onSkuClick || stockTable.columns.find(col => col.onSkuClick).onSkuClick;
    assert.equal(clickAction.path, '/selectedProductId', "onSkuClick path should target '/selectedProductId'");
    console.log("   - Verified: SKU link click handler maps to '/selectedProductId'");

    // Verify: Portfolio Valuation card is removed
    const root = components.find(c => c.id === 'root');
    if (root && root.children) {
      const hasValuation = root.children.includes('card-stock-val') || root.children.includes('txt-stock-val');
      assert.ok(!hasValuation, "Root container children must not contain portfolio valuation card");
    }
    const valuationCard = components.find(c => c.id === 'card-stock-val');
    assert.ok(!valuationCard, "Portfolio Valuation card should be removed from components pool");
    console.log("   - Verified: Total Portfolio Valuation widget removed successfully");

    // Verify: Movements table is present (searched recursively since AI might nest it)
    let movementTable = null;
    const findTableRecursively = (list) => {
      for (let item of list) {
        if (item && typeof item === 'object') {
          if (item.dataBinding === '/filteredTransactions') {
            movementTable = item;
            return;
          }
          if (Array.isArray(item.children)) {
            findTableRecursively(item.children);
          }
        }
      }
    };
    findTableRecursively(components);
    assert.ok(movementTable, "Should define a table bound to '/filteredTransactions' to show movement history");
    console.log("   - Verified: Same-page transaction movement table is present and bound to filtered results");

    console.log("\n=== AI Chat Agent Verification Passed Successfully! ===");
    console.log("The live AI compiles your exact requirements dynamically into working A2UI code.\n");
  } catch (err) {
    console.error("\n!!! AI CHAT AGENT VERIFICATION FAILED !!!");
    console.error(err);
    process.exit(1);
  }
}

testAgentGeneration();
