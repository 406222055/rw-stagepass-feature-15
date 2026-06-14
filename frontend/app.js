const ROLES = {
  ADMIN: 'admin',
  ORGANIZER: 'organizer',
  TICKET_SELLER: 'ticket_seller'
};

const state = {
  dashboard: null,
  statusFilter: 'all',
  pendingAction: null,
  currentUser: null,
  userList: [],
  roleList: {},
  activeTab: 'dashboard'
};

const money = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const elements = {
  loginPage: document.querySelector('#loginPage'),
  appShell: document.querySelector('#appShell'),
  loginForm: document.querySelector('#loginForm'),
  loginMessage: document.querySelector('#loginMessage'),

  navTabs: document.querySelector('#navTabs'),
  refreshBtn: document.querySelector('#refreshBtn'),
  logoutBtn: document.querySelector('#logoutBtn'),
  userDisplayName: document.querySelector('#userDisplayName'),
  userRoleBadge: document.querySelector('#userRoleBadge'),

  venueSelect: document.querySelector('#venueSelect'),
  statusFilter: document.querySelector('#statusFilter'),
  performanceForm: document.querySelector('#performanceForm'),
  organizerField: document.querySelector('#organizerField'),
  formMessage: document.querySelector('#formMessage'),
  performanceList: document.querySelector('#performanceList'),
  orderList: document.querySelector('#orderList'),
  totalPerformances: document.querySelector('#totalPerformances'),
  sellingCount: document.querySelector('#sellingCount'),
  revenue: document.querySelector('#revenue'),
  pendingCheckin: document.querySelector('#pendingCheckin'),

  tabDashboard: document.querySelector('#tab-dashboard'),
  tabUsers: document.querySelector('#tab-users'),
  addUserBtn: document.querySelector('#addUserBtn'),
  userList: document.querySelector('#userList'),

  actionDialog: document.querySelector('#actionDialog'),
  actionForm: document.querySelector('#actionForm'),
  dialogTitle: document.querySelector('#dialogTitle'),
  dialogBody: document.querySelector('#dialogBody'),
  dialogSubmit: document.querySelector('#dialogSubmit')
};

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options
  });
  const data = await response.json();
  if (response.status === 401) {
    showLogin();
    throw new Error(data.error || '登录已过期，请重新登录');
  }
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

function getRoleBadgeClass(role) {
  if (role === ROLES.ADMIN) return 'role-admin';
  if (role === ROLES.ORGANIZER) return 'role-organizer';
  return 'role-seller';
}

function showLogin() {
  state.currentUser = null;
  elements.loginPage.classList.remove('hidden');
  elements.appShell.classList.add('hidden');
  elements.loginForm.reset();
}

function showApp(user) {
  state.currentUser = user;
  elements.loginPage.classList.add('hidden');
  elements.appShell.classList.remove('hidden');
  elements.userDisplayName.textContent = user.displayName;
  elements.userRoleBadge.textContent = user.roleLabel;
  elements.userRoleBadge.className = 'user-role-badge ' + getRoleBadgeClass(user.role);
  applyRoleVisibility();
}

function applyRoleVisibility() {
  const role = state.currentUser?.role;
  if (!role) return;

  document.querySelectorAll('.admin-only').forEach(el => {
    el.style.display = role === ROLES.ADMIN ? '' : 'none';
  });

  document.querySelectorAll('.admin-organizer-only').forEach(el => {
    el.style.display = (role === ROLES.ADMIN || role === ROLES.ORGANIZER) ? '' : 'none';
  });

  if (role === ROLES.ORGANIZER && state.currentUser.organizerName) {
    elements.organizerField.value = state.currentUser.organizerName;
    elements.organizerField.readOnly = true;
  } else {
    elements.organizerField.readOnly = false;
  }
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  elements.tabDashboard.classList.toggle('hidden', tab !== 'dashboard');
  elements.tabUsers.classList.toggle('hidden', tab !== 'users');
  if (tab === 'users' && state.currentUser?.role === ROLES.ADMIN) {
    loadUsers();
  }
}

async function checkAuth() {
  try {
    const result = await request('/api/auth/me');
    if (result.user) {
      showApp(result.user);
      if (result.roles) state.roleList = result.roles;
      await loadDashboard();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

async function handleLogin(event) {
  event.preventDefault();
  elements.loginMessage.textContent = '';
  const formData = new FormData(elements.loginForm);
  const payload = Object.fromEntries(formData.entries());
  try {
    const result = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    showApp(result.user);
    await loadDashboard();
  } catch (error) {
    elements.loginMessage.textContent = error.message;
  }
}

async function handleLogout() {
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } finally {
    showLogin();
  }
}

async function loadDashboard() {
  state.dashboard = await request('/api/dashboard');
  if (state.dashboard.currentUser) {
    state.currentUser = state.dashboard.currentUser;
    elements.userDisplayName.textContent = state.currentUser.displayName;
    elements.userRoleBadge.textContent = state.currentUser.roleLabel;
    elements.userRoleBadge.className = 'user-role-badge ' + getRoleBadgeClass(state.currentUser.role);
    applyRoleVisibility();
  }
  renderDashboard();
}

async function loadUsers() {
  try {
    const result = await request('/api/users');
    state.userList = result.users;
    state.roleList = result.roles;
    renderUsers();
  } catch (error) {
    elements.userList.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  }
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
  const role = state.currentUser?.role;
  const canEdit = role === ROLES.ADMIN || role === ROLES.ORGANIZER;
  const canSettle = role === ROLES.ADMIN;

  const performances = state.dashboard.performances.filter(item => {
    return state.statusFilter === 'all' || item.status === state.statusFilter;
  });

  if (!performances.length) {
    elements.performanceList.innerHTML = '<div class="empty">暂无排期</div>';
    return;
  }

  elements.performanceList.innerHTML = performances.map(item => {
    const isOwner = role === ROLES.ORGANIZER && state.currentUser.organizerName === item.organizer;
    const showStatusBtns = canEdit && (role === ROLES.ADMIN || isOwner);
    const showSettle = canSettle;

    return `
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
        ${showStatusBtns ? `<button class="secondary-btn" data-action="finish" data-id="${item.id}" ${['finished', 'cancelled', 'settled'].includes(item.status) ? 'disabled' : ''}>结束</button>` : ''}
        ${showSettle ? `<button class="secondary-btn" data-action="settle" data-id="${item.id}" ${item.status === 'settled' ? 'disabled' : ''}>结算</button>` : ''}
        ${showStatusBtns ? `<button class="danger-btn" data-action="cancel" data-id="${item.id}" ${['finished', 'cancelled', 'settled'].includes(item.status) ? 'disabled' : ''}>取消</button>` : ''}
      </div>
    </article>
  `}).join('');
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

function renderDashboard() {
  if (!state.dashboard) return;
  renderStats();
  renderVenueOptions();
  renderStatusOptions();
  renderPerformances();
  renderOrders();
}

function renderUsers() {
  if (!state.userList.length) {
    elements.userList.innerHTML = '<div class="empty">暂无用户</div>';
    return;
  }
  elements.userList.innerHTML = state.userList.map(user => `
    <article class="user-card">
      <div class="user-card-info">
        <div>
          <strong>${escapeHtml(user.displayName)}</strong>
          <span class="user-role-inline ${getRoleBadgeClass(user.role)}">${escapeHtml(user.roleLabel)}</span>
        </div>
        <p class="user-meta">
          @${escapeHtml(user.username)}
          ${user.organizerName ? ` · 主办方：${escapeHtml(user.organizerName)}` : ''}
          · 创建于 ${formatDateTime(user.createdAt)}
        </p>
      </div>
      <div class="card-actions">
        <button class="secondary-btn" data-action="edit-user" data-id="${user.id}" ${user.username === 'admin' ? '' : ''}>编辑</button>
        ${user.username !== 'admin' ? `<button class="danger-btn" data-action="delete-user" data-id="${user.id}">删除</button>` : ''}
      </div>
    </article>
  `).join('');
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
    if (state.currentUser?.role === ROLES.ORGANIZER) {
      elements.organizerField.value = state.currentUser.organizerName;
    }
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
        <input name="operator" value="${escapeHtml(state.currentUser?.displayName || '前台')}" required />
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

function openUserDialog(existingUser = null) {
  const roles = Object.entries(state.roleList || { admin: '场地管理员', organizer: '演出主办方', ticket_seller: '现场售票员' });
  const isEdit = !!existingUser;

  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    const payload = Object.fromEntries(formData.entries());
    if (isEdit) {
      await request(`/api/users/${existingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      });
    } else {
      await request('/api/users', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    }
  };

  elements.dialogTitle.textContent = isEdit ? '编辑用户' : '新增用户';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <label>
        用户名
        <input name="username" required value="${escapeHtml(existingUser?.username || '')}" ${existingUser?.username === 'admin' ? 'disabled' : ''} />
      </label>
      <label>
        显示名称
        <input name="displayName" required value="${escapeHtml(existingUser?.displayName || '')}" />
      </label>
      <label>
        ${isEdit ? '密码（不修改留空）' : '密码'}
        <input name="password" type="password" ${isEdit ? '' : 'required'} placeholder="${isEdit ? '不改密码请留空' : '设置登录密码'}" />
      </label>
      <label>
        角色
        <select name="role" id="dialogRoleSelect" required>
          ${roles.map(([value, label]) => `
            <option value="${value}" ${existingUser?.role === value ? 'selected' : ''} ${existingUser?.username === 'admin' && value !== 'admin' ? 'disabled' : ''}>${label}</option>
          `).join('')}
        </select>
      </label>
      <label id="dialogOrganizerLabel" class="${existingUser?.role === 'organizer' || (!isEdit) ? '' : 'hidden'}">
        主办方名称
        <input name="organizerName" value="${escapeHtml(existingUser?.organizerName || '')}" placeholder="主办方角色必填，用于数据隔离" />
      </label>
    </div>
  `;

  setTimeout(() => {
    const roleSelect = elements.dialogBody.querySelector('#dialogRoleSelect');
    const orgLabel = elements.dialogBody.querySelector('#dialogOrganizerLabel');
    if (roleSelect && orgLabel) {
      roleSelect.addEventListener('change', () => {
        orgLabel.classList.toggle('hidden', roleSelect.value !== 'organizer');
      });
    }
  }, 0);

  elements.actionDialog.showModal();
}

async function handleDeleteUser(userId) {
  if (!confirm('确定要删除该用户吗？该用户的所有登录会话将立即失效。')) return;
  try {
    await request(`/api/users/${userId}`, { method: 'DELETE' });
    await loadUsers();
  } catch (error) {
    alert(error.message);
  }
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
  if (action === 'edit-user') {
    const user = state.userList.find(u => u.id === id);
    if (user) openUserDialog(user);
  }
  if (action === 'delete-user') {
    await handleDeleteUser(id);
  }
}

async function handleDialogSubmit(event) {
  event.preventDefault();
  if (!state.pendingAction) return;
  try {
    await state.pendingAction();
    state.pendingAction = null;
    elements.actionDialog.close();
    if (state.activeTab === 'users') {
      await loadUsers();
    } else {
      await loadDashboard();
    }
  } catch (error) {
    const oldTitle = elements.dialogTitle.textContent;
    elements.dialogTitle.textContent = error.message;
    setTimeout(() => { elements.dialogTitle.textContent = oldTitle; }, 2500);
  }
}

elements.loginForm.addEventListener('submit', handleLogin);
elements.logoutBtn.addEventListener('click', handleLogout);
elements.refreshBtn.addEventListener('click', loadDashboard);
elements.performanceForm.addEventListener('submit', handlePerformanceSubmit);
elements.statusFilter.addEventListener('change', event => {
  state.statusFilter = event.target.value;
  renderPerformances();
});
elements.performanceList.addEventListener('click', handleListClick);
elements.orderList.addEventListener('click', handleListClick);
elements.userList.addEventListener('click', handleListClick);
elements.actionForm.addEventListener('submit', handleDialogSubmit);

elements.navTabs.addEventListener('click', event => {
  const tab = event.target.closest('.nav-tab');
  if (tab) switchTab(tab.dataset.tab);
});

elements.addUserBtn.addEventListener('click', () => openUserDialog(null));

checkAuth().catch(error => {
  elements.loginMessage.textContent = error.message;
  showLogin();
});
