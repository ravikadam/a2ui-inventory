/**
 * A2UI Client-side Rendering Engine
 * Implements A2UI Protocol v1.0 Candidate
 */
class A2UIRenderer {
  constructor(canvasElement, onActionTriggered) {
    this.canvas = canvasElement;
    this.onAction = onActionTriggered || (() => {});
    
    // Core state
    this.surfaceId = null;
    this.components = {}; // Flat dictionary: id -> component definition
    this.dataModel = {
      // Core tables
      products: [],
      parties: [],
      stockList: [],
      transactions: [],
      dashboardSummary: { productCount: 0, partyCount: 0, transactionCount: 0, totalStockQuantity: 0, totalStockValue: 0 },
      
      // Form fields
      newProduct: { sku: '', name: '', description: '', category: '', unit: '' },
      newParty: { name: '', type: 'supplier', contact: '' },
      newTx: { product_id: '', party_id: '', type: 'receipt', quantity: '', price: '' },
      
      // Static dropdown options (pre-filled or computed)
      txTypes: [
        { value: 'receipt', label: 'Receipt (Receive Stock)' },
        { value: 'issue', label: 'Issue (Dispatch Stock)' }
      ],
      partyTypes: [
        { value: 'supplier', label: 'Supplier (Vendor)' },
        { value: 'customer', label: 'Customer (Receiver)' }
      ],
      productsListOptions: [], // Computed from products
      partiesListOptions: [],  // Computed from parties
      suppliers: [],          // Computed from parties where type = supplier
      customers: []           // Computed from parties where type = customer
    };
    
    // Binding callbacks (to update specific elements when paths change)
    this.bindings = [];
  }

  // Parses streaming A2UI JSON messages
  processMessages(messages) {
    if (!Array.isArray(messages)) {
      messages = [messages];
    }

    for (let msg of messages) {
      if (msg.createSurface) {
        this.surfaceId = msg.createSurface.surfaceId;
        this.components = {};
        this.bindings = [];
        this.canvas.innerHTML = '';
      } 
      
      else if (msg.updateComponents) {
        if (msg.updateComponents.surfaceId !== this.surfaceId) continue;
        const incoming = msg.updateComponents.components;
        if (Array.isArray(incoming)) {
          for (let comp of incoming) {
            this.components[comp.id] = comp;
          }
        }
        this.rebuildUI();
      } 
      
      else if (msg.updateDataModel) {
        if (msg.updateDataModel.surfaceId !== this.surfaceId) continue;
        const { path, value } = msg.updateDataModel;
        this.setDataModelValue(path, value);
      }
      
      else if (msg.deleteSurface) {
        if (msg.deleteSurface.surfaceId === this.surfaceId) {
          this.canvas.innerHTML = '';
          this.components = {};
          this.surfaceId = null;
        }
      }
    }
  }

  // Sets data model value via JSON Pointer path (e.g. /newProduct/sku)
  setDataModelValue(path, value) {
    if (typeof path !== 'string' || !path) {
      console.warn('setDataModelValue: invalid path ignored', path);
      return;
    }
    const parts = path.split('/').filter(p => p !== '');
    if (parts.length === 0) {
      this.dataModel = value;
    } else {
      let current = this.dataModel;
      for (let i = 0; i < parts.length - 1; i++) {
        if (current[parts[i]] === undefined) {
          current[parts[i]] = {};
        }
        current = current[parts[i]];
      }
      current[parts[parts.length - 1]] = value;
    }

    // Run computed properties updates
    this.updateComputedProperties();

    // Trigger updates for elements bound to this path
    this.triggerBindings(path);
  }

  // Gets data model value via JSON Pointer path
  getDataModelValue(path) {
    if (typeof path !== 'string' || !path) {
      return undefined;
    }
    const parts = path.split('/').filter(p => p !== '');
    let current = this.dataModel;
    for (let part of parts) {
      if (current === undefined || current === null) return undefined;
      current = current[part];
    }
    return current;
  }

  // Updates calculated options arrays based on raw products and parties
  updateComputedProperties() {
    // Map products to select options
    if (Array.isArray(this.dataModel.products)) {
      this.dataModel.productsListOptions = this.dataModel.products.map(p => ({
        value: p.id,
        label: `${p.sku} - ${p.name} (${p.unit})`
      }));
    }

    // Map parties to select options
    if (Array.isArray(this.dataModel.parties)) {
      this.dataModel.partiesListOptions = this.dataModel.parties.map(pt => ({
        value: pt.id,
        label: `${pt.name} (${pt.type === 'supplier' ? 'Supplier' : 'Customer'})`
      }));
      
      this.dataModel.suppliers = this.dataModel.parties
        .filter(pt => pt.type === 'supplier')
        .map(pt => ({ value: pt.id, label: pt.name }));
        
      this.dataModel.customers = this.dataModel.parties
        .filter(pt => pt.type === 'customer')
        .map(pt => ({ value: pt.id, label: pt.name }));
    }

    // Calculate top 6 products and names of top 2
    if (Array.isArray(this.dataModel.stockList)) {
      const sortedStock = [...this.dataModel.stockList].sort((a, b) => b.stock - a.stock);
      this.dataModel.top6Products = sortedStock.slice(0, 6);
      this.dataModel.topProduct1Name = sortedStock[0] ? sortedStock[0].name : 'N/A';
      this.dataModel.topProduct2Name = sortedStock[1] ? sortedStock[1].name : 'N/A';
    }

    // Filter transactions for selected product
    const selectedId = this.dataModel.selectedProductId;
    if (selectedId && Array.isArray(this.dataModel.transactions)) {
      this.dataModel.filteredTransactions = this.dataModel.transactions.filter(
        t => String(t.product_id) === String(selectedId)
      );
      const prod = this.dataModel.products.find(p => String(p.id) === String(selectedId));
      this.dataModel.selectedProductName = prod ? `${prod.sku} - ${prod.name}` : 'Unknown Product';
    } else {
      this.dataModel.filteredTransactions = [];
      this.dataModel.selectedProductName = 'No SKU Selected';
    }
  }

  // Register a DOM updating callback bound to a data path
  registerBinding(path, callback) {
    this.bindings.push({ path, callback });
  }

  // Trigger all bindings starting with or matching the path, including computed dependencies
  triggerBindings(changedPath) {
    const pathsToTrigger = new Set([changedPath]);
    
    // Add computed dependencies
    if (changedPath === '/selectedProductId') {
      pathsToTrigger.add('/filteredTransactions');
      pathsToTrigger.add('/selectedProductName');
    }
    if (changedPath === '/stockList') {
      pathsToTrigger.add('/top6Products');
      pathsToTrigger.add('/topProduct1Name');
      pathsToTrigger.add('/topProduct2Name');
    }
    if (changedPath === '/transactions') {
      pathsToTrigger.add('/filteredTransactions');
    }

    for (let binding of this.bindings) {
      let match = false;
      for (let p of pathsToTrigger) {
        if (binding.path === p || 
            binding.path.startsWith(p + '/') || 
            p.startsWith(binding.path + '/')) {
          match = true;
          break;
        }
      }
      if (match) {
        binding.callback();
      }
    }
  }

  // Reactive value binder: resolves literal, direct JSONPointer path, or template string, and registers bindings dynamically
  bindValue(dynamicVal, updateCallback) {
    const resolveAndGet = () => {
      if (dynamicVal && typeof dynamicVal === 'object' && dynamicVal.path) {
        const val = this.getDataModelValue(dynamicVal.path);
        return val !== undefined ? val : '';
      }
      if (typeof dynamicVal === 'string' && dynamicVal.startsWith('/')) {
        const val = this.getDataModelValue(dynamicVal);
        return val !== undefined ? val : '';
      }
      if (typeof dynamicVal === 'string') {
        return dynamicVal.replace(/\{(\/[^\}]+)\}/g, (match, path) => {
          const val = this.getDataModelValue(path);
          return val !== undefined ? val : '';
        });
      }
      return dynamicVal !== undefined ? dynamicVal : '';
    };

    // Register listeners for all paths referenced
    if (dynamicVal && typeof dynamicVal === 'object' && dynamicVal.path) {
      this.registerBinding(dynamicVal.path, () => updateCallback(resolveAndGet()));
    } else if (typeof dynamicVal === 'string') {
      if (dynamicVal.startsWith('/')) {
        this.registerBinding(dynamicVal, () => updateCallback(resolveAndGet()));
      } else {
        const matches = [...dynamicVal.matchAll(/\{(\/[^\}]+)\}/g)];
        for (let match of matches) {
          this.registerBinding(match[1], () => updateCallback(resolveAndGet()));
        }
      }
    }

    return resolveAndGet();
  }

  // Re-creates the HTML DOM nodes in the canvas
  rebuildUI() {
    this.bindings = []; // Clear current bindings since DOM is rebuilt
    this.canvas.innerHTML = '';
    
    // A2UI root node is typically named 'root'
    if (this.components['root']) {
      const rootNode = this.renderComponent('root');
      if (rootNode) {
        this.canvas.appendChild(rootNode);
      }
    } else {
      // If no root, find any top-level components or just alert
      const alertDiv = document.createElement('div');
      alertDiv.className = 'canvas-placeholder';
      alertDiv.innerHTML = '<p>No root container found. Describe a layout to construct components.</p>';
      this.canvas.appendChild(alertDiv);
    }
  }

  // Renders a single component and returns its DOM node
  renderComponent(id) {
    if (!id) return null;
    let comp;
    if (typeof id === 'object' && id !== null && id.id) {
      comp = id;
      this.components[comp.id] = comp;
    } else {
      comp = this.components[id];
    }
    if (!comp) return null;

    let el;
    switch (comp.component) {
      case 'Container':
        el = document.createElement('div');
        el.className = `a2ui-container direction-${comp.direction || 'row'} align-${comp.align || 'start'} justify-${comp.justify || 'start'} spacing-${comp.spacing || 0}`;
        
        if (Array.isArray(comp.children)) {
          for (let childId of comp.children) {
            const childNode = this.renderComponent(childId);
            if (childNode) el.appendChild(childNode);
          }
        }
        break;

      case 'Card':
        el = document.createElement('div');
        el.className = 'a2ui-card';
        
        if (comp.title) {
          const title = document.createElement('div');
          title.className = 'a2ui-card-title';
          title.innerText = this.bindValue(comp.title, (val) => { title.innerText = val; });
          el.appendChild(title);
        }
        
        if (comp.subtitle) {
          const sub = document.createElement('div');
          sub.className = 'a2ui-card-subtitle';
          sub.innerText = this.bindValue(comp.subtitle, (val) => { sub.innerText = val; });
          el.appendChild(sub);
        }

        if (Array.isArray(comp.children)) {
          for (let childId of comp.children) {
            const childNode = this.renderComponent(childId);
            if (childNode) el.appendChild(childNode);
          }
        }
        break;

      case 'Text':
        el = document.createElement('div');
        el.className = `a2ui-text variant-${comp.variant || 'body'} color-${comp.color || 'default'}`;
        
        el.innerHTML = this.parseSimpleMarkdown(this.bindValue(comp.text || '', (val) => {
          el.innerHTML = this.parseSimpleMarkdown(val);
        }));
        break;

      case 'TextField':
      case 'NumberField':
        el = document.createElement('div');
        el.className = 'a2ui-field-group';
        
        const label = document.createElement('label');
        label.className = 'a2ui-field-label';
        label.innerText = comp.label || '';
        el.appendChild(label);

        const input = document.createElement('input');
        input.type = comp.component === 'NumberField' ? 'number' : 'text';
        input.className = 'a2ui-input';
        input.placeholder = comp.placeholder || '';
        
        if (comp.binding) {
          input.value = this.getDataModelValue(comp.binding) || '';
          
          // Two-way binding: UI input -> Data Model
          input.addEventListener('input', (e) => {
            let val = e.target.value;
            if (comp.component === 'NumberField') {
              val = val === '' ? '' : parseFloat(val);
            }
            this.setDataModelValue(comp.binding, val);
          });
          
          // Two-way binding: Data Model -> UI input
          this.registerBinding(comp.binding, () => {
            const modelVal = this.getDataModelValue(comp.binding);
            if (input.value !== String(modelVal !== undefined ? modelVal : '')) {
              input.value = modelVal !== undefined ? modelVal : '';
            }
          });
        }
        el.appendChild(input);
        break;

      case 'SelectField':
        el = document.createElement('div');
        el.className = 'a2ui-field-group';
        
        const selLabel = document.createElement('label');
        selLabel.className = 'a2ui-field-label';
        selLabel.innerText = comp.label || '';
        el.appendChild(selLabel);

        const select = document.createElement('select');
        select.className = 'a2ui-input';
        
        const rebuildOptions = () => {
          select.innerHTML = '';
          const options = comp.optionsBinding ? this.getDataModelValue(comp.optionsBinding) : (comp.options || []);
          
          // Add default empty option
          const defaultOpt = document.createElement('option');
          defaultOpt.value = '';
          defaultOpt.innerText = '-- Select --';
          select.appendChild(defaultOpt);

          if (Array.isArray(options)) {
            for (let opt of options) {
              const optEl = document.createElement('option');
              optEl.value = opt.value;
              optEl.innerText = opt.label;
              if (String(opt.value) === String(this.getDataModelValue(comp.binding))) {
                optEl.selected = true;
              }
              select.appendChild(optEl);
            }
          }
        };

        rebuildOptions();

        // Two-way binding: UI select -> Data Model
        if (comp.binding) {
          select.addEventListener('change', (e) => {
            this.setDataModelValue(comp.binding, e.target.value);
          });
          
          this.registerBinding(comp.binding, () => {
            const val = this.getDataModelValue(comp.binding);
            if (select.value !== String(val !== undefined ? val : '')) {
              select.value = val !== undefined ? val : '';
            }
          });
        }

        // Dynamically rebuild options on change in lists
        if (comp.optionsBinding) {
          this.registerBinding(comp.optionsBinding, rebuildOptions);
        }
        el.appendChild(select);
        break;

      case 'Button':
        el = document.createElement('button');
        el.className = `btn btn-${comp.variant || 'outline'}`;
        el.innerText = comp.label || 'Submit';
        
        if (comp.action) {
          el.addEventListener('click', (e) => {
            e.preventDefault();
            this.executeAction(comp.action);
          });
        }
        break;

      case 'Table':
        el = document.createElement('div');
        el.className = 'a2ui-table-container';
        
        const table = document.createElement('table');
        table.className = 'a2ui-table';
        
        // Header
        const thead = document.createElement('thead');
        const headerRow = document.createElement('tr');
        if (Array.isArray(comp.columns)) {
          for (let col of comp.columns) {
            const th = document.createElement('th');
            th.innerText = col.label;
            headerRow.appendChild(th);
          }
        }
        thead.appendChild(headerRow);
        table.appendChild(thead);

        // Body with data binding
        const tbody = document.createElement('tbody');
        const renderTableBody = () => {
          tbody.innerHTML = '';
          const rows = comp.dataBinding ? this.getDataModelValue(comp.dataBinding) : [];
          
          if (Array.isArray(rows) && rows.length > 0) {
            for (let rowData of rows) {
              const tr = document.createElement('tr');
              for (let col of comp.columns) {
                const td = document.createElement('td');
                // Format values if dates
                let cellVal = rowData[col.key] !== undefined ? rowData[col.key] : '';
                if (col.key === 'date' && cellVal) {
                  try {
                    cellVal = new Date(cellVal).toLocaleString();
                  } catch (e) {}
                }
                
                const clickAction = col.onSkuClick || comp.onSkuClick;
                if (col.key === 'sku' && clickAction) {
                  const link = document.createElement('span');
                  link.innerText = cellVal;
                  link.className = 'a2ui-table-link';
                  link.style.textDecoration = 'underline';
                  link.style.color = '#38bdf8';
                  link.style.cursor = 'pointer';
                  link.addEventListener('click', (e) => {
                    e.preventDefault();
                    try {
                      const targetPath = typeof clickAction === 'string' ? clickAction : clickAction.path;
                      const valueKey = (typeof clickAction === 'object' && clickAction.valueKey) ? clickAction.valueKey : 'product_id';
                      const targetVal = rowData[valueKey];
                      console.log('SKU clicked cell:', cellVal, 'setting path:', targetPath, 'to value:', targetVal);
                      this.executeAction({
                        type: 'set_data',
                        path: targetPath,
                        value: targetVal
                      });
                    } catch (err) {
                      console.error('Error handling SKU link click:', err);
                    }
                  });
                  td.appendChild(link);
                } else {
                  td.innerText = cellVal;
                }
                tr.appendChild(td);
              }
              tbody.appendChild(tr);
            }
          } else {
            // Empty table row
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = comp.columns ? comp.columns.length : 1;
            td.innerText = 'No records found.';
            td.style.textAlign = 'center';
            td.style.color = 'var(--text-muted)';
            tr.appendChild(td);
            tbody.appendChild(tr);
          }
        };

        renderTableBody();
        if (comp.dataBinding) {
          this.registerBinding(comp.dataBinding, renderTableBody);
        }
        
        table.appendChild(tbody);
        el.appendChild(table);
        break;

      case 'Alert':
        el = document.createElement('div');
        el.className = `a2ui-alert type-${comp.type || 'info'}`;
        
        const iconSpan = document.createElement('span');
        iconSpan.innerText = comp.type === 'success' ? '✅' :
                             comp.type === 'warning' ? '⚠️' :
                             comp.type === 'danger' ? '❌' : 'ℹ️';
        el.appendChild(iconSpan);

        const msgSpan = document.createElement('span');
        msgSpan.innerText = this.bindValue(comp.message || '', (val) => { msgSpan.innerText = val; });
        el.appendChild(msgSpan);
        break;

      default:
        // Render fallback warning
        el = document.createElement('div');
        el.className = 'error-banner';
        el.innerText = `Unknown A2UI primitive: ${comp.component}`;
    }

    return el;
  }

  // Executes A2UI dynamic local actions
  async handleApiCallAction(action) {
    const { url, method, bodyMap, onSuccess } = action;
    
    // Construct body using bindings map
    const body = {};
    if (bodyMap) {
      for (let key in bodyMap) {
        body[key] = this.getDataModelValue(bodyMap[key]);
      }
    }

    try {
      const response = await fetch(url, {
        method: method || 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Request failed');
      }

      // Action succeeded, process chain
      if (onSuccess) {
        this.executeAction(onSuccess);
      }
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  }

  executeAction(action) {
    if (!action) return;

    switch (action.type) {
      case 'set_data':
        this.setDataModelValue(action.path, action.value);
        break;

      case 'sequence':
        if (Array.isArray(action.actions)) {
          for (let subAction of action.actions) {
            this.executeAction(subAction);
          }
        }
        break;

      case 'api_call':
        this.handleApiCallAction(action);
        break;

      case 'toast':
        this.showToast(action.message, action.category || 'success');
        break;

      case 'refresh_data':
        if (Array.isArray(action.paths)) {
          for (let path of action.paths) {
            this.fetchDataPathFromBackend(path);
          }
        }
        break;

      case 'clear_data':
        if (Array.isArray(action.paths)) {
          for (let path of action.paths) {
            this.clearDataModelPath(path);
          }
        }
        break;
        
      default:
        this.onAction(action); // Delegate events back to the main app (e.g. real AI callbacks)
    }
  }

  // Dynamic backend sync for data paths
  async fetchDataPathFromBackend(path) {
    const routeMap = {
      '/products': '/api/products',
      '/parties': '/api/parties',
      '/stockList': '/api/stock',
      '/transactions': '/api/transactions',
      '/dashboardSummary': '/api/reports/dashboard'
    };

    const url = routeMap[path];
    if (url) {
      try {
        const response = await fetch(url);
        const data = await response.json();
        this.setDataModelValue(path, data);
      } catch (err) {
        console.error(`Failed to refresh data for path ${path}`, err);
      }
    }
  }

  // Resets path inside input states
  clearDataModelPath(path) {
    if (path === '/newProduct') {
      this.setDataModelValue(path, { sku: '', name: '', description: '', category: '', unit: '' });
    } else if (path === '/newParty') {
      this.setDataModelValue(path, { name: '', type: 'supplier', contact: '' });
    } else if (path === '/newTx') {
      this.setDataModelValue(path, { product_id: '', party_id: '', type: 'receipt', quantity: '', price: '' });
    }
  }

  // Renders a toast notification
  showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerText = message;
    
    container.appendChild(toast);
    
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.5s ease';
      setTimeout(() => toast.remove(), 500);
    }, 4000);
  }

  // Helper: parses simple markdown strings to HTML (headers, bold, lists)
  parseSimpleMarkdown(text) {
    if (!text) return '';
    let html = text;
    // Headers
    html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
    html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
    html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');
    
    // Bold
    html = html.replace(/\*\*(.*)\*\*/gim, '<strong>$1</strong>');
    
    // Line breaks
    html = html.replace(/\n/gim, '<br>');
    
    return html;
  }
}

window.A2UIRenderer = A2UIRenderer;
