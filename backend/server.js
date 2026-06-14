const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID, createHash, randomBytes } = require('crypto');

const PORT = Number(process.env.PORT || 4182);
const DATA_FILE = path.join(__dirname, 'data', 'store.json');
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');

const ROLES = {
  ADMIN: 'admin',
  ORGANIZER: 'organizer',
  TICKET_SELLER: 'ticket_seller'
};

const ROLE_LABELS = {
  admin: '场地管理员',
  organizer: '演出主办方',
  ticket_seller: '现场售票员'
};

function sha256(str) {
  return createHash('sha256').update(str).digest('hex');
}

function makeToken() {
  return randomBytes(24).toString('hex');
}

const defaultStore = {
  venues: [
    { id: 'ven-blackbox', name: '黑盒剧场', type: '剧场', capacity: 120, baseRent: 1800, manager: '周启明' },
    { id: 'ven-livehall', name: '小厅 Livehouse', type: '演出厅', capacity: 220, baseRent: 2600, manager: '唐若琳' },
    { id: 'ven-gallery', name: '白墙展厅', type: '展览空间', capacity: 80, baseRent: 1200, manager: '梁知行' }
  ],
  performances: [],
  orders: [],
  settlements: [],
  users: [
    {
      id: 'usr-admin',
      username: 'admin',
      passwordHash: sha256('admin123'),
      role: ROLES.ADMIN,
      organizerName: null,
      displayName: '系统管理员',
      createdAt: new Date().toISOString()
    },
    {
      id: 'usr-organizer1',
      username: 'organizer',
      passwordHash: sha256('organizer123'),
      role: ROLES.ORGANIZER,
      organizerName: '河岸音乐社',
      displayName: '河岸音乐社',
      createdAt: new Date().toISOString()
    },
    {
      id: 'usr-seller1',
      username: 'seller',
      passwordHash: sha256('seller123'),
      role: ROLES.TICKET_SELLER,
      organizerName: null,
      displayName: '前台售票员',
      createdAt: new Date().toISOString()
    }
  ],
  sessions: {}
};

const statusLabels = {
  planned: '待开售',
  selling: '售票中',
  locked: '已锁场',
  finished: '已结束',
  cancelled: '已取消',
  settled: '已结算'
};

function ensureStore() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(defaultStore, null, 2));
    return;
  }
  const store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  let changed = false;
  if (!store.users) {
    store.users = defaultStore.users;
    changed = true;
  }
  if (!store.sessions) {
    store.sessions = {};
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
  }
}

function readStore() {
  ensureStore();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeStore(store) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('请求内容过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error('JSON 格式不正确'));
      }
    });
  });
}

function parseCookieHeader(header) {
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach(pair => {
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const key = pair.slice(0, eq).trim();
      const value = decodeURIComponent(pair.slice(eq + 1).trim());
      cookies[key] = value;
    }
  });
  return cookies;
}

function authenticate(store, req) {
  const cookies = parseCookieHeader(req.headers.cookie);
  const token = cookies.auth_token || '';
  if (!token || !store.sessions[token]) {
    return null;
  }
  const session = store.sessions[token];
  if (session.expiresAt && new Date(session.expiresAt) < new Date()) {
    delete store.sessions[token];
    writeStore(store);
    return null;
  }
  const user = store.users.find(u => u.id === session.userId);
  if (!user) {
    delete store.sessions[token];
    writeStore(store);
    return null;
  }
  return { token, user };
}

function requireAuth(res, store, req) {
  const auth = authenticate(store, req);
  if (!auth) {
    sendError(res, 401, '未登录或登录已过期，请重新登录');
    return null;
  }
  return auth;
}

function requireRoles(res, user, allowedRoles) {
  if (!allowedRoles.includes(user.role)) {
    const labels = allowedRoles.map(r => ROLE_LABELS[r]).join('、');
    sendError(res, 403, `权限不足：需要 ${labels} 角色才能执行此操作`);
    return false;
  }
  return true;
}

function setAuthCookie(res, token) {
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toUTCString();
  res.setHeader('Set-Cookie', `auth_token=${token}; Path=/; Expires=${expires}; HttpOnly; SameSite=Lax`);
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', 'auth_token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax');
}

function requireFields(payload, fields) {
  const missing = fields.filter(field => !String(payload[field] || '').trim());
  if (missing.length) {
    throw new Error(`缺少必填字段：${missing.join(', ')}`);
  }
}

function asNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function overlaps(leftStart, leftEnd, rightStart, rightEnd) {
  return new Date(leftStart) < new Date(rightEnd) && new Date(rightStart) < new Date(leftEnd);
}

function getVenue(store, venueId) {
  return store.venues.find(item => item.id === venueId);
}

function assertValidWindow(startAt, endAt) {
  if (!startAt || !endAt || Number.isNaN(new Date(startAt).getTime()) || Number.isNaN(new Date(endAt).getTime())) {
    throw new Error('演出时间不正确');
  }
  if (new Date(endAt) <= new Date(startAt)) {
    throw new Error('结束时间必须晚于开始时间');
  }
}

function findScheduleConflict(store, venueId, startAt, endAt, excludeId) {
  return store.performances.find(item => {
    if (item.id === excludeId || item.venueId !== venueId || item.status === 'cancelled') {
      return false;
    }
    return overlaps(startAt, endAt, item.startAt, item.endAt);
  });
}

function isOrganizerOwner(user, performance) {
  return user.role === ROLES.ORGANIZER && user.organizerName && performance.organizer === user.organizerName;
}

function buildPerformanceView(store, performance) {
  const venue = getVenue(store, performance.venueId);
  const orders = store.orders.filter(item => item.performanceId === performance.id);
  const settlement = store.settlements.find(item => item.performanceId === performance.id);
  const ticketTotal = performance.ticketTypes.reduce((sum, item) => sum + item.total, 0);
  const soldTotal = performance.ticketTypes.reduce((sum, item) => sum + item.sold, 0);
  const checkedInTotal = performance.ticketTypes.reduce((sum, item) => sum + item.checkedIn, 0);
  const revenue = orders
    .filter(item => item.status === 'paid')
    .reduce((sum, item) => sum + item.amount, 0);

  return {
    ...performance,
    venue,
    statusLabel: statusLabels[performance.status] || performance.status,
    ticketTotal,
    soldTotal,
    checkedInTotal,
    revenue,
    remaining: Math.max(0, ticketTotal - soldTotal),
    orders,
    settlement
  };
}

function filterDashboardByRole(store, user, dashboard) {
  if (user.role === ROLES.ADMIN || user.role === ROLES.TICKET_SELLER) {
    return dashboard;
  }
  if (user.role === ROLES.ORGANIZER) {
    const orgName = user.organizerName;
    const allowedPerformances = dashboard.performances.filter(p => p.organizer === orgName);
    const allowedIds = new Set(allowedPerformances.map(p => p.id));
    const allowedOrders = dashboard.orders.filter(o => allowedIds.has(o.performanceId));
    const allowedSettlements = dashboard.settlements.filter(s => allowedIds.has(s.performanceId));

    const active = allowedPerformances.filter(item => !['cancelled', 'settled'].includes(item.status));
    const revenue = allowedPerformances.reduce((sum, item) => sum + item.revenue, 0);
    const pendingCheckin = allowedPerformances.reduce((sum, item) => sum + Math.max(0, item.soldTotal - item.checkedInTotal), 0);
    const selling = allowedPerformances.filter(item => item.status === 'selling').length;

    return {
      stats: {
        totalPerformances: allowedPerformances.length,
        selling,
        revenue,
        pendingCheckin
      },
      venues: dashboard.venues,
      statuses: dashboard.statuses,
      performances: allowedPerformances,
      activePerformances: active,
      orders: allowedOrders,
      settlements: allowedSettlements
    };
  }
  return dashboard;
}

function getDashboard(store) {
  const performances = store.performances
    .map(item => buildPerformanceView(store, item))
    .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
  const active = performances.filter(item => !['cancelled', 'settled'].includes(item.status));
  const revenue = performances.reduce((sum, item) => sum + item.revenue, 0);
  const pendingCheckin = performances.reduce((sum, item) => sum + Math.max(0, item.soldTotal - item.checkedInTotal), 0);

  return {
    stats: {
      totalPerformances: performances.length,
      selling: performances.filter(item => item.status === 'selling').length,
      revenue,
      pendingCheckin
    },
    venues: store.venues,
    statuses: statusLabels,
    performances,
    activePerformances: active,
    orders: store.orders
      .slice()
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(order => {
        const performance = store.performances.find(item => item.id === order.performanceId);
        const ticketType = performance?.ticketTypes.find(item => item.id === order.ticketTypeId);
        return { ...order, performanceTitle: performance?.title || '', ticketTypeName: ticketType?.name || '' };
      }),
    settlements: store.settlements
  };
}

function normalizeTicketTypes(payload, venue) {
  const rows = Array.isArray(payload.ticketTypes) ? payload.ticketTypes : [];
  const ticketTypes = rows
    .map(item => ({
      id: `tic-${randomUUID()}`,
      name: String(item.name || '').trim(),
      price: asNumber(item.price),
      total: Math.max(0, Math.floor(asNumber(item.total))),
      sold: 0,
      checkedIn: 0
    }))
    .filter(item => item.name && item.total > 0);

  if (!ticketTypes.length) {
    throw new Error('至少需要配置一个可售票种');
  }

  const total = ticketTypes.reduce((sum, item) => sum + item.total, 0);
  if (total > venue.capacity) {
    throw new Error(`票量不能超过场地容量 ${venue.capacity}`);
  }

  return ticketTypes;
}

function createPerformance(store, payload, user) {
  requireFields(payload, ['title', 'category', 'organizer', 'contactName', 'contactPhone', 'venueId', 'startAt', 'endAt']);
  assertValidWindow(payload.startAt, payload.endAt);

  const venue = getVenue(store, payload.venueId);
  if (!venue) {
    throw new Error('场地不存在');
  }

  const conflict = findScheduleConflict(store, venue.id, payload.startAt, payload.endAt);
  if (conflict) {
    throw new Error(`档期冲突：${conflict.title}`);
  }

  let organizerName = payload.organizer.trim();
  if (user.role === ROLES.ORGANIZER) {
    organizerName = user.organizerName;
  }

  const now = new Date().toISOString();
  const performance = {
    id: `per-${randomUUID()}`,
    venueId: venue.id,
    title: payload.title.trim(),
    category: payload.category.trim(),
    organizer: organizerName,
    contactName: payload.contactName.trim(),
    contactPhone: payload.contactPhone.trim(),
    startAt: payload.startAt,
    endAt: payload.endAt,
    status: payload.status === 'planned' ? 'planned' : 'selling',
    settlementStatus: 'open',
    notes: String(payload.notes || '').trim(),
    createdAt: now,
    updatedAt: now,
    ticketTypes: normalizeTicketTypes(payload, venue)
  };

  store.performances.push(performance);
  return buildPerformanceView(store, performance);
}

function createOrder(store, payload, user) {
  requireFields(payload, ['performanceId', 'ticketTypeId', 'buyerName', 'buyerPhone', 'channel', 'quantity']);
  const performance = store.performances.find(item => item.id === payload.performanceId);
  if (!performance) {
    throw new Error('场次不存在');
  }
  if (user.role === ROLES.ORGANIZER && !isOrganizerOwner(user, performance)) {
    throw new Error('权限不足：只能为自己的场次售票');
  }
  if (!['planned', 'selling', 'locked'].includes(performance.status)) {
    throw new Error('当前场次不能售票');
  }
  const ticketType = performance.ticketTypes.find(item => item.id === payload.ticketTypeId);
  if (!ticketType) {
    throw new Error('票种不存在');
  }
  const quantity = Math.max(1, Math.floor(asNumber(payload.quantity, 1)));
  const available = ticketType.total - ticketType.sold;
  if (quantity > available) {
    throw new Error(`余票不足，当前剩余 ${available} 张`);
  }

  ticketType.sold += quantity;
  if (performance.status === 'planned') {
    performance.status = 'selling';
  }
  performance.updatedAt = new Date().toISOString();

  const order = {
    id: `ord-${randomUUID()}`,
    performanceId: performance.id,
    ticketTypeId: ticketType.id,
    buyerName: payload.buyerName.trim(),
    buyerPhone: payload.buyerPhone.trim(),
    channel: payload.channel.trim(),
    quantity,
    checkedIn: 0,
    amount: ticketType.price * quantity,
    status: 'paid',
    checkCode: `SP-${String(store.orders.length + 2401).padStart(4, '0')}`,
    createdAt: new Date().toISOString()
  };
  store.orders.push(order);
  return order;
}

function checkInOrder(store, orderId, payload, user) {
  const order = store.orders.find(item => item.id === orderId);
  if (!order) {
    throw new Error('订单不存在');
  }
  const performance = store.performances.find(item => item.id === order.performanceId);
  const ticketType = performance?.ticketTypes.find(item => item.id === order.ticketTypeId);
  if (!performance || !ticketType) {
    throw new Error('订单关联的场次或票种不存在');
  }
  if (user.role === ROLES.ORGANIZER && !isOrganizerOwner(user, performance)) {
    throw new Error('权限不足：只能核销自己场次的订单');
  }

  const remaining = order.quantity - order.checkedIn;
  const quantity = Math.max(1, Math.floor(asNumber(payload.quantity, remaining || 1)));
  if (remaining <= 0) {
    throw new Error('该订单已全部核销');
  }
  if (quantity > remaining) {
    throw new Error(`最多还能核销 ${remaining} 张`);
  }

  order.checkedIn += quantity;
  ticketType.checkedIn += quantity;
  performance.updatedAt = new Date().toISOString();

  if (payload.operator) {
    order.lastOperator = String(payload.operator).trim();
  }
  return order;
}

function updatePerformanceStatus(store, performanceId, payload, user) {
  const performance = store.performances.find(item => item.id === performanceId);
  if (!performance) {
    throw new Error('场次不存在');
  }
  if (user.role === ROLES.ORGANIZER && !isOrganizerOwner(user, performance)) {
    throw new Error('权限不足：只能修改自己场次的状态');
  }
  const nextStatus = String(payload.status || '').trim();
  if (!statusLabels[nextStatus]) {
    throw new Error('状态不正确');
  }
  performance.status = nextStatus;
  performance.updatedAt = new Date().toISOString();
  return buildPerformanceView(store, performance);
}

function settlePerformance(store, performanceId, payload) {
  const performance = store.performances.find(item => item.id === performanceId);
  if (!performance) {
    throw new Error('场次不存在');
  }
  const existing = store.settlements.find(item => item.performanceId === performance.id);
  if (existing) {
    throw new Error('该场次已结算');
  }

  const venue = getVenue(store, performance.venueId);
  const grossRevenue = store.orders
    .filter(item => item.performanceId === performance.id && item.status === 'paid')
    .reduce((sum, item) => sum + item.amount, 0);
  const venueFee = asNumber(payload.venueFee, venue?.baseRent || 0);
  const serviceFee = Math.round(grossRevenue * 0.06);
  const payoutAmount = Math.max(0, grossRevenue - venueFee - serviceFee);

  const settlement = {
    id: `set-${randomUUID()}`,
    performanceId: performance.id,
    grossRevenue,
    venueFee,
    serviceFee,
    payoutAmount,
    status: 'settled',
    note: String(payload.note || '').trim(),
    settledAt: new Date().toISOString()
  };

  store.settlements.push(settlement);
  performance.status = 'settled';
  performance.settlementStatus = 'settled';
  performance.updatedAt = new Date().toISOString();
  return settlement;
}

function loginUser(store, payload, res) {
  requireFields(payload, ['username', 'password']);
  const username = String(payload.username).trim();
  const password = String(payload.password);
  const user = store.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user || user.passwordHash !== sha256(password)) {
    throw new Error('用户名或密码不正确');
  }
  const token = makeToken();
  store.sessions[token] = {
    userId: user.id,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  };
  setAuthCookie(res, token);
  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      roleLabel: ROLE_LABELS[user.role],
      displayName: user.displayName,
      organizerName: user.organizerName
    }
  };
}

function logoutUser(store, req, res) {
  const cookies = parseCookieHeader(req.headers.cookie);
  const token = cookies.auth_token;
  if (token && store.sessions[token]) {
    delete store.sessions[token];
  }
  clearAuthCookie(res);
  return { success: true };
}

function listUsers(store) {
  return store.users.map(u => ({
    id: u.id,
    username: u.username,
    role: u.role,
    roleLabel: ROLE_LABELS[u.role],
    displayName: u.displayName,
    organizerName: u.organizerName,
    createdAt: u.createdAt
  }));
}

function createUser(store, payload) {
  requireFields(payload, ['username', 'password', 'role', 'displayName']);
  const username = String(payload.username).trim();
  if (store.users.find(u => u.username.toLowerCase() === username.toLowerCase())) {
    throw new Error('用户名已存在');
  }
  const role = String(payload.role).trim();
  if (!Object.values(ROLES).includes(role)) {
    throw new Error('角色不正确');
  }
  if (role === ROLES.ORGANIZER && !String(payload.organizerName || '').trim()) {
    throw new Error('主办方角色需要填写主办方名称');
  }
  const user = {
    id: `usr-${randomUUID()}`,
    username,
    passwordHash: sha256(String(payload.password)),
    role,
    organizerName: role === ROLES.ORGANIZER ? String(payload.organizerName).trim() : null,
    displayName: String(payload.displayName).trim(),
    createdAt: new Date().toISOString()
  };
  store.users.push(user);
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    displayName: user.displayName,
    organizerName: user.organizerName,
    createdAt: user.createdAt
  };
}

function updateUser(store, userId, payload) {
  const user = store.users.find(u => u.id === userId);
  if (!user) {
    throw new Error('用户不存在');
  }
  if (user.username === 'admin' && payload.role && payload.role !== ROLES.ADMIN) {
    throw new Error('默认管理员账号不能修改角色');
  }
  if (payload.username && String(payload.username).trim() !== user.username) {
    const newUsername = String(payload.username).trim();
    if (store.users.find(u => u.id !== userId && u.username.toLowerCase() === newUsername.toLowerCase())) {
      throw new Error('用户名已存在');
    }
    user.username = newUsername;
  }
  if (payload.password && String(payload.password).trim()) {
    user.passwordHash = sha256(String(payload.password));
  }
  if (payload.role) {
    const newRole = String(payload.role).trim();
    if (!Object.values(ROLES).includes(newRole)) {
      throw new Error('角色不正确');
    }
    if (newRole === ROLES.ORGANIZER && !String(payload.organizerName || user.organizerName || '').trim()) {
      throw new Error('主办方角色需要填写主办方名称');
    }
    user.role = newRole;
    user.organizerName = newRole === ROLES.ORGANIZER
      ? String(payload.organizerName || user.organizerName || '').trim()
      : null;
  } else if (user.role === ROLES.ORGANIZER && payload.organizerName !== undefined) {
    user.organizerName = String(payload.organizerName).trim();
  }
  if (payload.displayName) {
    user.displayName = String(payload.displayName).trim();
  }
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    displayName: user.displayName,
    organizerName: user.organizerName,
    createdAt: user.createdAt
  };
}

function deleteUser(store, userId) {
  const idx = store.users.findIndex(u => u.id === userId);
  if (idx < 0) {
    throw new Error('用户不存在');
  }
  if (store.users[idx].username === 'admin') {
    throw new Error('默认管理员账号不能删除');
  }
  store.users.splice(idx, 1);
  Object.keys(store.sessions).forEach(token => {
    if (store.sessions[token].userId === userId) {
      delete store.sessions[token];
    }
  });
  return { success: true };
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requestedPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const filePath = path.normalize(path.join(FRONTEND_DIR, requestedPath));

  if (!filePath.startsWith(FRONTEND_DIR)) {
    sendError(res, 403, '禁止访问');
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendError(res, 404, '文件不存在');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentTypes = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8'
    };
    res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const store = readStore();

  try {
    if (req.method === 'POST' && url.pathname === '/api/auth/login') {
      const payload = await readBody(req);
      const result = loginUser(store, payload, res);
      writeStore(store);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
      const result = logoutUser(store, req, res);
      writeStore(store);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/auth/me') {
      const auth = authenticate(store, req);
      if (!auth) {
        sendJson(res, 200, { user: null });
        return;
      }
      const { user } = auth;
      sendJson(res, 200, {
        user: {
          id: user.id,
          username: user.username,
          role: user.role,
          roleLabel: ROLE_LABELS[user.role],
          displayName: user.displayName,
          organizerName: user.organizerName
        },
        roles: ROLE_LABELS
      });
      return;
    }

    const auth = requireAuth(res, store, req);
    if (!auth) return;
    const { user } = auth;

    if (req.method === 'GET' && url.pathname === '/api/dashboard') {
      const raw = getDashboard(store);
      const filtered = filterDashboardByRole(store, user, raw);
      sendJson(res, 200, {
        ...filtered,
        currentUser: {
          id: user.id,
          username: user.username,
          role: user.role,
          roleLabel: ROLE_LABELS[user.role],
          displayName: user.displayName,
          organizerName: user.organizerName
        }
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/performances') {
      if (!requireRoles(res, user, [ROLES.ADMIN, ROLES.ORGANIZER])) return;
      const payload = await readBody(req);
      const performance = createPerformance(store, payload, user);
      writeStore(store);
      sendJson(res, 201, performance);
      return;
    }

    const statusMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/status$/);
    if (req.method === 'PATCH' && statusMatch) {
      if (!requireRoles(res, user, [ROLES.ADMIN, ROLES.ORGANIZER])) return;
      const payload = await readBody(req);
      const performance = updatePerformanceStatus(store, statusMatch[1], payload, user);
      writeStore(store);
      sendJson(res, 200, performance);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders') {
      if (!requireRoles(res, user, [ROLES.ADMIN, ROLES.ORGANIZER, ROLES.TICKET_SELLER])) return;
      const payload = await readBody(req);
      const order = createOrder(store, payload, user);
      writeStore(store);
      sendJson(res, 201, order);
      return;
    }

    const checkinMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/checkin$/);
    if (req.method === 'POST' && checkinMatch) {
      if (!requireRoles(res, user, [ROLES.ADMIN, ROLES.ORGANIZER, ROLES.TICKET_SELLER])) return;
      const payload = await readBody(req);
      const order = checkInOrder(store, checkinMatch[1], payload, user);
      writeStore(store);
      sendJson(res, 200, order);
      return;
    }

    const settleMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/settle$/);
    if (req.method === 'POST' && settleMatch) {
      if (!requireRoles(res, user, [ROLES.ADMIN])) return;
      const payload = await readBody(req);
      const settlement = settlePerformance(store, settleMatch[1], payload);
      writeStore(store);
      sendJson(res, 201, settlement);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/users') {
      if (!requireRoles(res, user, [ROLES.ADMIN])) return;
      sendJson(res, 200, { users: listUsers(store), roles: ROLE_LABELS });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/users') {
      if (!requireRoles(res, user, [ROLES.ADMIN])) return;
      const payload = await readBody(req);
      const newUser = createUser(store, payload);
      writeStore(store);
      sendJson(res, 201, newUser);
      return;
    }

    const userMatch = url.pathname.match(/^\/api\/users\/([^/]+)$/);
    if (req.method === 'PATCH' && userMatch) {
      if (!requireRoles(res, user, [ROLES.ADMIN])) return;
      const payload = await readBody(req);
      const updated = updateUser(store, userMatch[1], payload);
      writeStore(store);
      sendJson(res, 200, updated);
      return;
    }
    if (req.method === 'DELETE' && userMatch) {
      if (!requireRoles(res, user, [ROLES.ADMIN])) return;
      const result = deleteUser(store, userMatch[1]);
      writeStore(store);
      sendJson(res, 200, result);
      return;
    }

    sendError(res, 404, '接口不存在');
  } catch (error) {
    sendError(res, 400, error.message);
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    handleApi(req, res);
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`rw-stagepass running at http://localhost:${PORT}`);
  console.log('默认账号：admin / admin123（管理员）');
  console.log('默认账号：organizer / organizer123（主办方）');
  console.log('默认账号：seller / seller123（售票员）');
});
