// 1. Initialize Supabase
const SUPABASE_URL = 'https://rdfignbjrceuyiarvuuz.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_airSzEpavYssjD9omk2GDQ_iu-Lz0Z4';

const errorEl = document.getElementById('login-error');
function showLoginError(msg) {
  errorEl.textContent = msg;
  errorEl.classList.remove('hidden');
}

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let currentAdminUser = null;
let allOrders = [];
let activeFilter = 'all';
let soundEnabled = true;
let pendingMfaFactorId = null;

// 2. Login & Role Verification
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('login-btn');
  errorEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Checking...';

  try {
    if (pendingMfaFactorId) {
      const code = document.getElementById('admin-mfa').value.trim();
      const { data: challenge, error: chErr } = await sb.auth.mfa.challenge({ factorId: pendingMfaFactorId });
      if (chErr) throw chErr;
      const { error: verErr } = await sb.auth.mfa.verify({ factorId: pendingMfaFactorId, challengeId: challenge.id, code });
      if (verErr) throw verErr;
    } else {
      const email = document.getElementById('admin-email').value.trim();
      const password = document.getElementById('admin-password').value;
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;

      const { data: mfaData } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (mfaData?.nextLevel === 'aal2' && mfaData?.currentLevel !== 'aal2') {
        const { data: factors } = await sb.auth.mfa.listFactors();
        pendingMfaFactorId = factors.totp[0].id;
        document.getElementById('mfa-group').classList.remove('hidden');
        document.getElementById('admin-mfa').focus();
        btn.disabled = false;
        btn.textContent = 'Verify 2-Step Code';
        return;
      }
    }

    const { data: { user } } = await sb.auth.getUser();
    await verifyAdminRoleAndBoot(user);
  } catch (err) {
    showLoginError(err.message || 'Login failed.');
    btn.disabled = false;
    btn.textContent = 'Sign In';
  }
});

async function verifyAdminRoleAndBoot(user) {
  const { data: profile, error } = await sb
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (error || profile?.role !== 'admin') {
    await sb.auth.signOut();
    showLoginError(error ? `DB Error: ${error.message}` : 'Access denied: Admin role required.');
    const btn = document.getElementById('login-btn');
    btn.disabled = false;
    btn.textContent = 'Sign In';
    return;
  }

  currentAdminUser = user;
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('admin-app').classList.remove('hidden');
  document.getElementById('admin-welcome-email').textContent = `Signed in as ${user.email}`;

  startInactivityTimer(30);
  await loadOrders();
  subscribeToRealtimeOrders();
}

(async () => {
  const { data: { session } } = await sb.auth.getSession();
  if (session?.user) await verifyAdminRoleAndBoot(session.user);
})();

// 3. Load & Render Orders + KPIs
async function loadOrders() {
  const { data, error } = await sb
    .from('orders')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(150);

  if (error) {
    showToast(`Failed to load orders: ${error.message}`);
    return;
  }

  allOrders = data || [];
  updateKPIs();
  renderOrders();
  renderReceiptsTab();
}

function formatPeso(num) {
  return '₱' + Number(num || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function updateKPIs() {
  const todayStr = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local
  let todaySales = 0;
  let todayCount = 0;
  let pendingCount = 0;
  let activeCount = 0;
  let completedCount = 0;
  let totalRev = 0;

  allOrders.forEach(o => {
    const status = (o.status || 'pending').toLowerCase();
    const payStatus = (o.payment_status || 'pending').toLowerCase();
    const orderDate = new Date(o.created_at).toLocaleDateString('en-CA');
    const amount = Number(o.total || 0);

    if (orderDate === todayStr && status !== 'cancelled') {
      todaySales += amount;
      todayCount++;
    }
    if (status === 'pending' || (o.payment_method?.toLowerCase() === 'gcash' && payStatus !== 'paid' && status !== 'cancelled')) {
      pendingCount++;
    }
    if (['preparing', 'out_for_delivery', 'ready'].includes(status)) {
      activeCount++;
    }
    if (status === 'delivered' || status === 'completed') {
      completedCount++;
      totalRev += amount;
    }
  });

  document.getElementById('kpi-today-sales').textContent = formatPeso(todaySales);
  document.getElementById('kpi-today-count').textContent = `${todayCount} order${todayCount === 1 ? '' : 's'} today`;
  document.getElementById('kpi-pending').textContent = pendingCount;
  document.getElementById('kpi-active').textContent = activeCount;
  document.getElementById('kpi-completed').textContent = completedCount;
  document.getElementById('kpi-total-rev').textContent = `${formatPeso(totalRev)} completed revenue`;

  const badge = document.getElementById('nav-pending-badge');
  if (pendingCount > 0) {
    badge.textContent = pendingCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function buildOrderCardHTML(o) {
  const status = (o.status || 'pending').toLowerCase();
  const payStatus = (o.payment_status || 'pending').toLowerCase();
  const items = Array.isArray(o.items) ? o.items : [];
  const itemSummary = items.map(i => `${i.quantity || i.qty || 1}x ${i.name || i.title || 'Item'}`).join(', ') || 'No items listed';
  const timeStr = new Date(o.created_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const location = [o.barangay, o.city_municipality].filter(Boolean).join(', ') || o.fulfillment_type || 'Pickup';

  return `
    <div class="order-card" onclick="openOrderModal('${o.id}')">
      <div class="order-top">
        <div>
          <span class="order-num">${o.order_number || '#' + o.id.slice(0, 8)}</span>
          ${o.is_first_order ? '<span class="tag tag-preparing">1st Order</span>' : ''}
        </div>
        <span class="tag tag-${status}">${status.replace(/_/g, ' ')}</span>
      </div>
      <div class="order-meta">
        <b>${o.customer_name || 'Guest'}</b> • ${o.phone || 'No phone'}<br/>
        📍 ${location} • 🕒 ${timeStr}<br/>
        🍡 ${itemSummary}
      </div>
      <div class="order-bottom">
        <span>${(o.payment_method || 'COD').toUpperCase()} • <span class="tag tag-${payStatus === 'paid' ? 'paid' : 'unpaid'}">${payStatus}</span></span>
        <span class="order-total">${formatPeso(o.total)}</span>
      </div>
    </div>
  `;
}

function renderOrders() {
  const query = (document.getElementById('order-search').value || '').toLowerCase().trim();

  // Priority Orders on Home
  const priority = allOrders.filter(o => ['pending', 'preparing', 'out_for_delivery'].includes((o.status || 'pending').toLowerCase())).slice(0, 6);
  document.getElementById('home-priority-orders').innerHTML = priority.length
    ? priority.map(buildOrderCardHTML).join('')
    : '<p class="empty-state">All caught up! No active orders right now. 🍡</p>';

  // Filtered Orders on Orders Tab
  const filtered = allOrders.filter(o => {
    const status = (o.status || 'pending').toLowerCase();
    if (activeFilter !== 'all' && status !== activeFilter) return false;
    if (!query) return true;
    const hay = `${o.order_number} ${o.customer_name} ${o.phone} ${o.barangay} ${o.city_municipality} ${o.gcash_reference}`.toLowerCase();
    return hay.includes(query);
  });

  document.getElementById('orders-count-label').textContent = `${filtered.length} order${filtered.length === 1 ? '' : 's'}`;
  document.getElementById('orders-list').innerHTML = filtered.length
    ? filtered.map(buildOrderCardHTML).join('')
    : '<p class="empty-state">No orders match this filter.</p>';
}

function renderReceiptsTab() {
  const gcashOrders = allOrders.filter(o => (o.payment_method || '').toLowerCase() === 'gcash' || o.payment_screenshot_url);
  document.getElementById('receipts-list').innerHTML = gcashOrders.length
    ? gcashOrders.map(buildOrderCardHTML).join('')
    : '<p class="empty-state">No GCash receipts uploaded yet.</p>';
}

// 4. Order Detail Drawer & Quick Actions
window.openOrderModal = function(orderId) {
  const o = allOrders.find(x => x.id === orderId);
  if (!o) return;

  document.getElementById('modal-order-number').textContent = o.order_number || '#' + o.id.slice(0, 8);
  document.getElementById('modal-order-date').textContent = new Date(o.created_at).toLocaleString('en-PH');

  const items = Array.isArray(o.items) ? o.items : [];
  const itemsHTML = items.map(i => `
    <div class="item-row">
      <span>${i.quantity || i.qty || 1}× ${i.name || i.title || 'Mochi Item'} ${i.variant ? `(${i.variant})` : ''}</span>
      <b>${formatPeso((i.price || 0) * (i.quantity || i.qty || 1))}</b>
    </div>
  `).join('') || '<p class="muted">No item breakdown saved.</p>';

  const receiptHTML = o.payment_screenshot_url
    ? `<a href="${o.payment_screenshot_url}" target="_blank" rel="noopener"><img src="${o.payment_screenshot_url}" alt="GCash Receipt" class="receipt-preview" /></a>`
    : '<p class="muted">No receipt image attached.</p>';

  document.getElementById('modal-order-body').innerHTML = `
    <div class="detail-block">
      <h4>Customer & Delivery</h4>
      <b>${o.customer_name || 'Guest'}</b> (${o.phone || 'N/A'})<br/>
      Type: <b>${(o.fulfillment_type || 'delivery').toUpperCase()}</b><br/>
      Address: ${o.delivery_address || 'N/A'}<br/>
      Zone: ${[o.barangay, o.city_municipality].filter(Boolean).join(', ') || 'N/A'}
    </div>

    <div class="detail-block">
      <h4>Order Items</h4>
      ${itemsHTML}
      <div class="item-row" style="margin-top:8px;"><span>Subtotal</span><span>${formatPeso(o.subtotal)}</span></div>
      <div class="item-row"><span>Shipping Fee</span><span>${formatPeso(o.shipping_fee)}</span></div>
      <div class="item-row"><b>Total</b><b style="color:var(--primary);">${formatPeso(o.total)}</b></div>
    </div>

    <div class="detail-block">
      <h4>Payment (${(o.payment_method || 'COD').toUpperCase()} — ${(o.payment_status || 'pending').toUpperCase()})</h4>
      GCash Ref #: <b>${o.gcash_reference || 'None'}</b>
      ${receiptHTML}
      <div class="action-grid">
        <button class="btn-success" onclick="updateOrderField('${o.id}', { payment_status: 'paid' }, 'Marked payment as PAID')">✓ Verify Payment</button>
        <button class="btn-secondary" onclick="updateOrderField('${o.id}', { payment_status: 'unpaid' }, 'Marked payment as UNPAID')">↺ Mark Unpaid</button>
      </div>
    </div>

    <div class="detail-block">
      <h4>Order Fulfillment Status (Current: ${(o.status || 'pending').toUpperCase()})</h4>
      <div class="action-grid">
        <button class="btn-secondary" onclick="updateOrderField('${o.id}', { status: 'preparing' }, 'Status → Preparing')">👩‍🍳 Preparing</button>
        <button class="btn-secondary" onclick="updateOrderField('${o.id}', { status: 'out_for_delivery' }, 'Status → Out for Delivery')">🛵 Out for Delivery</button>
        <button class="btn-success" onclick="updateOrderField('${o.id}', { status: 'delivered' }, 'Status → Delivered')">✅ Delivered</button>
        <button class="btn-danger" onclick="cancelOrderPrompt('${o.id}')">✕ Cancel Order</button>
      </div>
    </div>
  `;

  document.getElementById('order-modal').classList.remove('hidden');
};

document.getElementById('close-order-modal').addEventListener('click', () => {
  document.getElementById('order-modal').classList.add('hidden');
});

window.updateOrderField = async function(orderId, patch, logAction) {
  const { error } = await sb.from('orders').update(patch).eq('id', orderId);
  if (error) {
    alert('Update failed: ' + error.message);
    return;
  }

  // Log admin audit trail
  await sb.from('activity_logs').insert({
    admin_id: currentAdminUser.id,
    action: logAction,
    target_table: 'orders',
    target_id: orderId,
    details: patch
  });

  showToast(`✓ ${logAction}`);
  await loadOrders();
  openOrderModal(orderId);
};

window.cancelOrderPrompt = async function(orderId) {
  const reason = prompt('Enter cancellation reason (e.g., Out of stock, Invalid GCash receipt, Customer requested):');
  if (!reason) return;
  await updateOrderField(orderId, { status: 'cancelled', cancellation_reason: reason }, `Cancelled: ${reason}`);
};

// 5. Realtime New Order Listener + Web Audio Chime
function playOrderChime() {
  if (!soundEnabled) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.15, ctx.currentTime + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.12 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.12);
      osc.stop(ctx.currentTime + idx * 0.12 + 0.35);
    });
  } catch (_) {}
}

function subscribeToRealtimeOrders() {
  sb.channel('mochi-admin-orders')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, (payload) => {
      playOrderChime();
      showToast(`🍡 New Order ${payload.new.order_number || ''}! ${formatPeso(payload.new.total)}`);
      loadOrders();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders' }, () => {
      loadOrders();
    })
    .subscribe();
}

function showToast(msg) {
  const t = document.getElementById('live-toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 4500);
}

// 6. Filters, Search, Navigation, Theme & Logout
document.querySelectorAll('#order-status-filters .pill').forEach(pill => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('#order-status-filters .pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    activeFilter = pill.dataset.filter;
    renderOrders();
  });
});

document.getElementById('order-search').addEventListener('input', renderOrders);
document.getElementById('refresh-all-btn').addEventListener('click', () => {
  loadOrders();
  showToast('↻ Synced latest orders');
});

document.getElementById('sound-toggle-btn').addEventListener('click', (e) => {
  soundEnabled = !soundEnabled;
  e.target.textContent = soundEnabled ? '🔔' : '🔕';
  if (soundEnabled) playOrderChime();
});

document.querySelectorAll('[data-section]').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.section;
    document.querySelectorAll('[data-section]').forEach(b => b.classList.remove('active'));
    document.querySelectorAll(`[data-section="${target}"]`).forEach(b => b.classList.add('active'));
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.add('hidden'));
    document.getElementById(`section-${target}`).classList.remove('hidden');
  });
});

document.getElementById('sidebar-collapse-btn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('collapsed');
});

function toggleTheme() {
  const html = document.documentElement;
  const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
  html.dataset.theme = next;
  localStorage.setItem('mochi_admin_theme', next);
}
document.getElementById('theme-toggle-desktop').addEventListener('click', toggleTheme);
document.getElementById('theme-toggle-mobile').addEventListener('click', toggleTheme);
if (localStorage.getItem('mochi_admin_theme')) {
  document.documentElement.dataset.theme = localStorage.getItem('mochi_admin_theme');
}

async function signOutAdmin() {
  await sb.auth.signOut();
  location.reload();
}
document.getElementById('logout-btn').addEventListener('click', signOutAdmin);
document.getElementById('mobile-logout-btn').addEventListener('click', signOutAdmin);

function startInactivityTimer(minutes) {
  let timer;
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      alert('Logged out due to inactivity.');
      signOutAdmin();
    }, minutes * 60 * 1000);
  };
  ['mousemove', 'keydown', 'touchstart', 'click'].forEach(evt =>
    document.addEventListener(evt, reset, { passive: true })
  );
  reset();
}
