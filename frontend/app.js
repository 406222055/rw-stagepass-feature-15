const state = {
  dashboard: null,
  statusFilter: 'all',
  pendingAction: null
};

const money = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const elements = {
  refreshBtn: document.querySelector('#refreshBtn'),
  venueSelect: document.querySelector('#venueSelect'),
  statusFilter: document.querySelector('#statusFilter'),
  performanceForm: document.querySelector('#performanceForm'),
  formMessage: document.querySelector('#formMessage'),
  performanceList: document.querySelector('#performanceList'),
  orderList: document.querySelector('#orderList'),
  totalPerformances: document.querySelector('#totalPerformances'),
  sellingCount: document.querySelector('#sellingCount'),
  revenue: document.querySelector('#revenue'),
  pendingCheckin: document.querySelector('#pendingCheckin'),
  actionDialog: document.querySelector('#actionDialog'),
  actionForm: document.querySelector('#actionForm'),
  dialogTitle: document.querySelector('#dialogTitle'),
  dialogBody: document.querySelector('#dialogBody'),
  dialogSubmit: document.querySelector('#dialogSubmit')
};

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || '请求失败');
  }
  return data;
}

function formatDateTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getBadgeClass(status) {
  if (status === 'settled' || status === 'finished') return 'done';
  if (status === 'planned' || status === 'locked') return 'warning';
  return '';
}

async function loadDashboard() {
  state.dashboard = await request('/api/dashboard');
  render();
}

function renderStats() {
  const stats = state.dashboard.stats;
  elements.totalPerformances.textContent = stats.totalPerformances;
  elements.sellingCount.textContent = stats.selling;
  elements.revenue.textContent = money.format(stats.revenue);
  elements.pendingCheckin.textContent = stats.pendingCheckin;
}

function renderVenueOptions() {
  elements.venueSelect.innerHTML = state.dashboard.venues
    .map(venue => `<option value="${venue.id}">${escapeHtml(venue.name)} · ${venue.capacity}人</option>`)
    .join('');
}

function renderStatusOptions() {
  const current = elements.statusFilter.value || 'all';
  elements.statusFilter.innerHTML = [
    '<option value="all">全部状态</option>',
    ...Object.entries(state.dashboard.statuses).map(([value, label]) => `<option value="${value}">${label}</option>`)
  ].join('');
  elements.statusFilter.value = current;
}

function renderPerformances() {
  const performances = state.dashboard.performances.filter(item => {
    return state.statusFilter === 'all' || item.status === state.statusFilter;
  });

  if (!performances.length) {
    elements.performanceList.innerHTML = '<div class="empty">暂无排期</div>';
    return;
  }

  elements.performanceList.innerHTML = performances.map(item => `
    <article class="performance-card">
      <div class="card-head">
        <div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="meta">
            ${escapeHtml(item.venue?.name || '')} · ${formatDateTime(item.startAt)} - ${formatDateTime(item.endAt)}<br />
            ${escapeHtml(item.organizer)} · ${escapeHtml(item.contactName)} ${escapeHtml(item.contactPhone)}
          </p>
        </div>
        <span class="badge ${getBadgeClass(item.status)}">${escapeHtml(item.statusLabel)}</span>
      </div>
      <div class="ticket-meter">
        <span>票量<strong>${item.ticketTotal}</strong></span>
        <span>已售<strong>${item.soldTotal}</strong></span>
        <span>已核销<strong>${item.checkedInTotal}</strong></span>
        <span>票房<strong>${money.format(item.revenue)}</strong></span>
      </div>
      <div class="ticket-list">
        ${item.ticketTypes.map(ticket => `
          <span class="ticket-pill">${escapeHtml(ticket.name)} ${money.format(ticket.price)} · ${ticket.sold}/${ticket.total}</span>
        `).join('')}
      </div>
      <div class="card-actions">
        <button class="primary-btn" data-action="sell" data-id="${item.id}">售票</button>
        <button class="secondary-btn" data-action="finish" data-id="${item.id}">结束</button>
        <button class="secondary-btn" data-action="settle" data-id="${item.id}">结算</button>
        <button class="danger-btn" data-action="cancel" data-id="${item.id}">取消</button>
      </div>
    </article>
  `).join('');
}

function renderOrders() {
  if (!state.dashboard.orders.length) {
    elements.orderList.innerHTML = '<div class="empty">暂无订单</div>';
    return;
  }

  elements.orderList.innerHTML = state.dashboard.orders.slice(0, 6).map(order => {
    const remaining = order.quantity - order.checkedIn;
    return `
      <article class="order-card">
        <div class="order-head">
          <div>
            <strong>${escapeHtml(order.buyerName)} · ${escapeHtml(order.checkCode)}</strong>
            <p class="order-meta">
              ${escapeHtml(order.performanceTitle)} · ${escapeHtml(order.ticketTypeName)} · ${order.quantity}张 · ${money.format(order.amount)}<br />
              已核销 ${order.checkedIn}/${order.quantity} · ${escapeHtml(order.channel)}
            </p>
          </div>
          <button class="secondary-btn" data-action="checkin" data-id="${order.id}" ${remaining <= 0 ? 'disabled' : ''}>核销</button>
        </div>
      </article>
    `;
  }).join('');
}

function render() {
  if (!state.dashboard) return;
  renderStats();
  renderVenueOptions();
  renderStatusOptions();
  renderPerformances();
  renderOrders();
}

function getTicketTypes(formData) {
  const names = formData.getAll('ticketName');
  const prices = formData.getAll('ticketPrice');
  const totals = formData.getAll('ticketTotal');
  return names.map((name, index) => ({
    name,
    price: Number(prices[index] || 0),
    total: Number(totals[index] || 0)
  })).filter(item => item.name && item.total > 0);
}

async function handlePerformanceSubmit(event) {
  event.preventDefault();
  elements.formMessage.textContent = '';
  const formData = new FormData(elements.performanceForm);
  const payload = Object.fromEntries(formData.entries());
  payload.ticketTypes = getTicketTypes(formData);

  try {
    await request('/api/performances', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    elements.performanceForm.reset();
    elements.performanceForm.ticketName[0].value = '普通票';
    elements.performanceForm.ticketPrice[0].value = '128';
    elements.performanceForm.ticketTotal[0].value = '80';
    elements.performanceForm.ticketName[1].value = '学生票';
    elements.performanceForm.ticketPrice[1].value = '88';
    elements.performanceForm.ticketTotal[1].value = '20';
    elements.formMessage.textContent = '已保存排期';
    await loadDashboard();
  } catch (error) {
    elements.formMessage.textContent = error.message;
  }
}

function findPerformance(id) {
  return state.dashboard.performances.find(item => item.id === id);
}

function findOrder(id) {
  return state.dashboard.orders.find(item => item.id === id);
}

function openSellDialog(performance) {
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request('/api/orders', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  elements.dialogTitle.textContent = '登记售票';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <input type="hidden" name="performanceId" value="${performance.id}" />
      <label>
        票种
        <select name="ticketTypeId">
          ${performance.ticketTypes.map(ticket => {
            const remain = ticket.total - ticket.sold;
            return `<option value="${ticket.id}" ${remain <= 0 ? 'disabled' : ''}>${escapeHtml(ticket.name)} · ${money.format(ticket.price)} · 余 ${remain}</option>`;
          }).join('')}
        </select>
      </label>
      <label>
        购票人
        <input name="buyerName" required placeholder="姓名" />
      </label>
      <label>
        联系电话
        <input name="buyerPhone" required placeholder="手机号" />
      </label>
      <label>
        数量
        <input name="quantity" type="number" min="1" step="1" value="1" required />
      </label>
      <label>
        渠道
        <select name="channel">
          <option>现场</option>
          <option>小程序</option>
          <option>合作方</option>
          <option>电话预留</option>
        </select>
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

function openCheckinDialog(order) {
  const remaining = order.quantity - order.checkedIn;
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request(`/api/orders/${order.id}/checkin`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  elements.dialogTitle.textContent = '入场核销';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <label>
        核销数量
        <input name="quantity" type="number" min="1" max="${remaining}" step="1" value="${remaining}" required />
      </label>
      <label>
        操作人
        <input name="operator" value="前台" required />
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

function openSettleDialog(performance) {
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request(`/api/performances/${performance.id}/settle`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  const venueFee = performance.venue?.baseRent || 0;
  elements.dialogTitle.textContent = '结算场次';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <label>
        场租
        <input name="venueFee" type="number" min="0" step="1" value="${venueFee}" required />
      </label>
      <label>
        结算备注
        <textarea name="note" rows="3" placeholder="扣费、补贴或线下约定"></textarea>
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

async function setPerformanceStatus(performanceId, status) {
  await request(`/api/performances/${performanceId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
  await loadDashboard();
}

async function handleListClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  const id = button.dataset.id;

  if (action === 'sell') {
    openSellDialog(findPerformance(id));
  }
  if (action === 'checkin') {
    openCheckinDialog(findOrder(id));
  }
  if (action === 'settle') {
    openSettleDialog(findPerformance(id));
  }
  if (action === 'finish') {
    await setPerformanceStatus(id, 'finished');
  }
  if (action === 'cancel') {
    await setPerformanceStatus(id, 'cancelled');
  }
}

async function handleDialogSubmit(event) {
  event.preventDefault();
  if (!state.pendingAction) return;
  try {
    await state.pendingAction();
    state.pendingAction = null;
    elements.actionDialog.close();
    await loadDashboard();
  } catch (error) {
    elements.dialogTitle.textContent = error.message;
  }
}

elements.refreshBtn.addEventListener('click', loadDashboard);
elements.performanceForm.addEventListener('submit', handlePerformanceSubmit);
elements.statusFilter.addEventListener('change', event => {
  state.statusFilter = event.target.value;
  renderPerformances();
});
elements.performanceList.addEventListener('click', handleListClick);
elements.orderList.addEventListener('click', handleListClick);
elements.actionForm.addEventListener('submit', handleDialogSubmit);

loadDashboard().catch(error => {
  elements.performanceList.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
});
