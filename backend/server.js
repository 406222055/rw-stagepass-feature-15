const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const PORT = Number(process.env.PORT || 4182);
const DATA_FILE = path.join(__dirname, 'data', 'store.json');
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');

const defaultStore = {
  venues: [
    { id: 'ven-blackbox', name: '黑盒剧场', type: '剧场', capacity: 120, baseRent: 1800, manager: '周启明' },
    { id: 'ven-livehall', name: '小厅 Livehouse', type: '演出厅', capacity: 220, baseRent: 2600, manager: '唐若琳' },
    { id: 'ven-gallery', name: '白墙展厅', type: '展览空间', capacity: 80, baseRent: 1200, manager: '梁知行' }
  ],
  performances: [],
  orders: [],
  settlements: []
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

function createPerformance(store, payload) {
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

  const now = new Date().toISOString();
  const performance = {
    id: `per-${randomUUID()}`,
    venueId: venue.id,
    title: payload.title.trim(),
    category: payload.category.trim(),
    organizer: payload.organizer.trim(),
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

function createOrder(store, payload) {
  requireFields(payload, ['performanceId', 'ticketTypeId', 'buyerName', 'buyerPhone', 'channel', 'quantity']);
  const performance = store.performances.find(item => item.id === payload.performanceId);
  if (!performance) {
    throw new Error('场次不存在');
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

function checkInOrder(store, orderId, payload) {
  const order = store.orders.find(item => item.id === orderId);
  if (!order) {
    throw new Error('订单不存在');
  }
  const performance = store.performances.find(item => item.id === order.performanceId);
  const ticketType = performance?.ticketTypes.find(item => item.id === order.ticketTypeId);
  if (!performance || !ticketType) {
    throw new Error('订单关联的场次或票种不存在');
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

function updatePerformanceStatus(store, performanceId, payload) {
  const performance = store.performances.find(item => item.id === performanceId);
  if (!performance) {
    throw new Error('场次不存在');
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
    if (req.method === 'GET' && url.pathname === '/api/dashboard') {
      sendJson(res, 200, getDashboard(store));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/performances') {
      const payload = await readBody(req);
      const performance = createPerformance(store, payload);
      writeStore(store);
      sendJson(res, 201, performance);
      return;
    }

    const statusMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/status$/);
    if (req.method === 'PATCH' && statusMatch) {
      const payload = await readBody(req);
      const performance = updatePerformanceStatus(store, statusMatch[1], payload);
      writeStore(store);
      sendJson(res, 200, performance);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/orders') {
      const payload = await readBody(req);
      const order = createOrder(store, payload);
      writeStore(store);
      sendJson(res, 201, order);
      return;
    }

    const checkinMatch = url.pathname.match(/^\/api\/orders\/([^/]+)\/checkin$/);
    if (req.method === 'POST' && checkinMatch) {
      const payload = await readBody(req);
      const order = checkInOrder(store, checkinMatch[1], payload);
      writeStore(store);
      sendJson(res, 200, order);
      return;
    }

    const settleMatch = url.pathname.match(/^\/api\/performances\/([^/]+)\/settle$/);
    if (req.method === 'POST' && settleMatch) {
      const payload = await readBody(req);
      const settlement = settlePerformance(store, settleMatch[1], payload);
      writeStore(store);
      sendJson(res, 201, settlement);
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
});
