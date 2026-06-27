document.addEventListener('DOMContentLoaded', () => {
  // Application State
  let currentUser = null;
  let activeLayoutChanged = false;
  let renderer = null;

  // DOM Elements - Auth
  const authOverlay = document.getElementById('auth-overlay');
  const authForm = document.getElementById('auth-form');
  const authUsernameInput = document.getElementById('auth-username');
  const authPasswordInput = document.getElementById('auth-password');
  const authSubmitBtn = document.getElementById('auth-submit-btn');
  const authErrorMsg = document.getElementById('auth-error-msg');
  const authSuccessMsg = document.getElementById('auth-success-msg');
  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  let authMode = 'login'; // 'login' or 'register'

  // DOM Elements - Main App
  const appContainer = document.getElementById('app-container');
  const displayUsername = document.getElementById('display-username');
  const btnLogout = document.getElementById('btn-logout');
  const btnSettings = document.getElementById('btn-settings');
  const btnSaveUi = document.getElementById('btn-save-ui');
  const btnResetUi = document.getElementById('btn-reset-ui');
  const a2uiCanvas = document.getElementById('a2ui-canvas');

  // DOM Elements - Chat Sidebar
  const chatMessages = document.getElementById('chat-messages');
  const chatInputForm = document.getElementById('chat-input-form');
  const chatInput = document.getElementById('chat-input');
  const btnSendChat = document.getElementById('btn-send-chat');

  // DOM Elements - Settings Modal
  const settingsModal = document.getElementById('settings-modal');
  const modalCloseBtn = document.getElementById('modal-close-btn');
  const geminiKeyInput = document.getElementById('gemini-key-input');
  const btnSaveSettings = document.getElementById('btn-save-settings');
  const mcpSseUrl = document.getElementById('mcp-sse-url');

  // Initialize MCP info link based on origin
  mcpSseUrl.innerText = `${window.location.origin}/api/mcp`;

  // Load API Key from localStorage
  geminiKeyInput.value = localStorage.getItem('gemini_api_key') || '';

  // ----------------- Auth Tab Switching -----------------

  tabLogin.addEventListener('click', () => {
    authMode = 'login';
    tabLogin.classList.add('active');
    tabRegister.classList.remove('active');
    authSubmitBtn.innerText = 'Sign In';
    clearAuthMessages();
  });

  tabRegister.addEventListener('click', () => {
    authMode = 'register';
    tabRegister.classList.add('active');
    tabLogin.classList.remove('active');
    authSubmitBtn.innerText = 'Create Account';
    clearAuthMessages();
  });

  function clearAuthMessages() {
    authErrorMsg.classList.add('hidden');
    authSuccessMsg.classList.add('hidden');
    authErrorMsg.innerText = '';
    authSuccessMsg.innerText = '';
  }

  // ----------------- Auth Form Submission -----------------

  authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthMessages();

    const username = authUsernameInput.value.trim();
    const password = authPasswordInput.value;

    if (!username || !password) {
      showAuthError('Username and password are required.');
      return;
    }

    const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
    
    try {
      authSubmitBtn.disabled = true;
      authSubmitBtn.innerText = authMode === 'login' ? 'Signing In...' : 'Registering...';

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Server error occurred');
      }

      if (authMode === 'register') {
        showAuthSuccess('Account registered successfully! You can now log in.');
        tabLogin.click();
        authPasswordInput.value = '';
      } else {
        // Logged In Successful
        currentUser = data.user;
        loginUser();
      }
    } catch (err) {
      showAuthError(err.message);
    } finally {
      authSubmitBtn.disabled = false;
      authSubmitBtn.innerText = authMode === 'login' ? 'Sign In' : 'Create Account';
    }
  });

  function showAuthError(msg) {
    authErrorMsg.innerText = msg;
    authErrorMsg.classList.remove('hidden');
  }

  function showAuthSuccess(msg) {
    authSuccessMsg.innerText = msg;
    authSuccessMsg.classList.remove('hidden');
  }

  // ----------------- Login Flow -----------------

  async function loginUser() {
    authOverlay.classList.add('hidden');
    appContainer.classList.remove('hidden');
    displayUsername.innerText = currentUser.username;
    
    // Initialize A2UI renderer
    renderer = new A2UIRenderer(a2uiCanvas, (action) => {
      console.log('Unhandled custom renderer event action:', action);
    });

    // Populate data model tables
    await loadInitialDatabaseData();

    // Check if user has saved UI layout
    if (currentUser.saved_ui) {
      try {
        const customUi = typeof currentUser.saved_ui === 'string' ? JSON.parse(currentUser.saved_ui) : currentUser.saved_ui;
        if (customUi && Array.isArray(customUi) && customUi.length > 0) {
          renderer.processMessages(customUi);
          appendChatBubble('system', 'Welcome back! Loaded your saved dashboard layout successfully.');
          btnSaveUi.disabled = true;
          return;
        }
      } catch (e) {
        console.error('Error loading saved UI layout', e);
      }
    }

    // Otherwise, load default layout
    loadDefaultLayout();
  }

  // Fetches core tables from REST API and pushes to A2UI renderer state
  async function loadInitialDatabaseData() {
    const paths = ['/products', '/parties', '/stockList', '/transactions', '/dashboardSummary'];
    for (let p of paths) {
      await renderer.fetchDataPathFromBackend(p);
    }
  }

  function loadDefaultLayout() {
    const defaultMessages = [
      {
        version: "v1.0",
        createSurface: {
          surfaceId: "dashboard-canvas",
          catalogId: "https://a2ui.org/catalogs/basic/catalog.json"
        }
      },
      {
        version: "v1.0",
        updateComponents: {
          surfaceId: "dashboard-canvas",
          components: [
            { id: "root", component: "Container", direction: "column", spacing: 3, children: ["header-text", "alert-banner", "stats-row", "split-row"] },
            { id: "header-text", component: "Text", text: "# Inventory Control Tower\nReal-time stock balance, valuation, and master database registry.", variant: "h1" },
            { id: "alert-banner", component: "Alert", message: "Live dashboard active. Valuation calculates on recent supplier costs.", type: "info" },
            
            // Stats Card Row
            { id: "stats-row", component: "Container", direction: "row", spacing: 2, children: ["card-sku-count", "card-stock-qty", "card-stock-val"] },
            
            { id: "card-sku-count", component: "Card", title: "Active SKUs", subtitle: "Product Master Count", children: ["txt-sku-count"] },
            { id: "txt-sku-count", component: "Text", text: "## {/dashboardSummary/productCount} Products\nUnique catalog codes registered", variant: "body" },
            
            { id: "card-stock-qty", component: "Card", title: "Total Items in Stock", subtitle: "Sum of current physical balances", children: ["txt-stock-qty"] },
            { id: "txt-stock-qty", component: "Text", text: "## {/dashboardSummary/totalStockQuantity} Units\nTotal count across all items", variant: "body" },
            
            { id: "card-stock-val", component: "Card", title: "Total Portfolio Valuation", subtitle: "Asset inventory value", children: ["txt-stock-val"] },
            { id: "txt-stock-val", component: "Text", text: "## ${/dashboardSummary/totalStockValue}\nBased on recent vendor costs", variant: "body" },
            
            // Split layout row
            { id: "split-row", component: "Container", direction: "row", spacing: 3, children: ["stock-card", "recent-tx-card"] },
            
            // Stock balances table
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

            // Recent Transactions table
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
          ]
        }
      }
    ];

    renderer.processMessages(defaultMessages);
    activeLayoutChanged = false;
    btnSaveUi.disabled = true;
  }

  // ----------------- Save and Reset Layout Actions -----------------

  btnSaveUi.addEventListener('click', async () => {
    if (!currentUser || !renderer.surfaceId) return;

    // Build the exact messages array that recreates this dashboard components pool
    const savedUiPayload = [
      {
        version: "v1.0",
        createSurface: {
          surfaceId: renderer.surfaceId,
          catalogId: "https://a2ui.org/catalogs/basic/catalog.json"
        }
      },
      {
        version: "v1.0",
        updateComponents: {
          surfaceId: renderer.surfaceId,
          components: Object.values(renderer.components)
        }
      }
    ];

    try {
      btnSaveUi.disabled = true;
      btnSaveUi.innerText = 'Saving...';

      const response = await fetch('/api/user/ui', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUser.id,
          savedUi: savedUiPayload
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error);

      // Keep user object state synced locally
      currentUser.saved_ui = savedUiPayload;
      renderer.showToast('Your custom dashboard layout has been saved successfully!');
      activeLayoutChanged = false;
    } catch (e) {
      renderer.showToast('Failed to save layout: ' + e.message, 'error');
      btnSaveUi.disabled = false;
    } finally {
      btnSaveUi.innerText = '💾 Save Layout';
    }
  });

  btnResetUi.addEventListener('click', () => {
    if (confirm('Are you sure you want to revert to the default dashboard? Any unsaved custom panels will be lost.')) {
      loadDefaultLayout();
      renderer.showToast('Reverted to default layout.');
    }
  });

  btnLogout.addEventListener('click', () => {
    currentUser = null;
    renderer = null;
    activeLayoutChanged = false;
    appContainer.classList.add('hidden');
    authOverlay.classList.remove('hidden');
    authUsernameInput.value = '';
    authPasswordInput.value = '';
    clearAuthMessages();
  });

  // ----------------- Settings / Gemini API Key Modal -----------------

  btnSettings.addEventListener('click', () => {
    settingsModal.classList.remove('hidden');
  });

  modalCloseBtn.addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });

  btnSaveSettings.addEventListener('click', () => {
    const key = geminiKeyInput.value.trim();
    if (key) {
      localStorage.setItem('gemini_api_key', key);
    } else {
      localStorage.removeItem('gemini_api_key');
    }
    settingsModal.classList.add('hidden');
    if (renderer) renderer.showToast('Settings saved successfully!');
  });

  // Close modal when clicking outside content
  window.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      settingsModal.classList.add('hidden');
    }
  });

  // ----------------- AI UI Assistant Chat Logic -----------------

  chatInputForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = chatInput.value.trim();
    if (!prompt) return;

    chatInput.value = '';
    
    // Append user message
    appendChatBubble('user', prompt);

    // Call chat agent API
    await queryA2UIAgent(prompt);
  });

  // Hook up sugggested prompt buttons in feed
  document.addEventListener('click', (e) => {
    if (e.target.classList.contains('suggest-btn')) {
      const prompt = e.target.getAttribute('data-prompt');
      appendChatBubble('user', prompt);
      queryA2UIAgent(prompt);
    }
  });

  async function queryA2UIAgent(prompt) {
    appendLoadingBubble();

    try {
      const apiKey = localStorage.getItem('gemini_api_key') || '';
      const response = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          currentComponents: Object.values(renderer.components),
          apiKey
        })
      });

      removeLoadingBubble();
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Server error processing chat request');
      }

      if (data.messages && Array.isArray(data.messages)) {
        // Stream A2UI messages directly to renderer
        renderer.processMessages(data.messages);
        
        let assistantMessage = 'Dynamic layout compiled and injected!';
        if (data.warning) {
          assistantMessage += `\n*(Note: ${data.warning})*`;
        }
        appendChatBubble('assistant', assistantMessage);
        
        // Mark layout changes
        activeLayoutChanged = true;
        btnSaveUi.disabled = false;
      } else {
        throw new Error('AI agent returned empty layout modifications.');
      }
    } catch (err) {
      removeLoadingBubble();
      appendChatBubble('system', `Error generating layout: ${err.message}. Running fallback dashboard.`);
      renderer.showToast(err.message, 'error');
    }
  }

  function appendChatBubble(role, text) {
    const bubble = document.createElement('div');
    bubble.className = `chat-msg ${role}-msg`;
    
    // Parse simple newlines to <br> for display
    bubble.innerHTML = renderer ? renderer.parseSimpleMarkdown(text) : text.replace(/\n/g, '<br>');
    
    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function appendLoadingBubble() {
    const bubble = document.createElement('div');
    bubble.id = 'chat-loading-bubble';
    bubble.className = 'chat-msg assistant-msg';
    bubble.innerHTML = '<div style="display: flex; align-items: center; gap: 0.5rem;"><div class="spinner" style="width: 15px; height: 15px; border-width: 2px; margin: 0;"></div><span>Compiling components layout...</span></div>';
    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    
    btnSendChat.disabled = true;
    chatInput.disabled = true;
  }

  function removeLoadingBubble() {
    const bubble = document.getElementById('chat-loading-bubble');
    if (bubble) bubble.remove();
    
    btnSendChat.disabled = false;
    chatInput.disabled = false;
    chatInput.focus();
  }
});
