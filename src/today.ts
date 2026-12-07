import {
  boot,
  load,
  planned,
  todayList,
  dueAmt,
  rowHtml,
  bindPay,
  db,
  cloudSync,
  userManager,
  getUserPermissions,
  shiftManager,
  captureBrowserLocation,
  esc,
  money,
  today,
  $,
  Row,
  FieldShift,
  Payment,
  UserAccount,
  toast,
} from './core';

interface CollectorReceiptItem {
  amount: number;
  payMode: string;
  payType: string;
  timeIso: string;
  customerName: string;
  area: string;
  loanLabel: string;
}

interface CollectorStopPoint {
  label: string;
  at: string;
  lat?: number;
  lng?: number;
  kind: 'start' | 'stop' | 'end';
}

interface CollectorSummary {
  id: string;
  name: string;
  staffCode: string;
  phone: string;
  assignedArea: string;
  role: string;
  isSelf: boolean;
  statusKind: 'live' | 'done' | 'idle';
  statusLabel: string;
  totalCollected: number;
  receiptCount: number;
  uniqueCustomerCount: number;
  cashCollected: number;
  upiCollected: number;
  bankCollected: number;
  travelledKm: number;
  currentLocation: string;
  currentCoords: { lat: number; lng: number } | null;
  lastSeenAt: string;
  startedAt: string;
  endedAt: string;
  waypoints: CollectorStopPoint[];
  receipts: CollectorReceiptItem[];
}

function formatClock(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

function getInitials(name: string): string {
  const parts = (name || 'CO').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'CO';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function buildCollectorSummaries(
  dayPays: Payment[],
  todayShifts: FieldShift[],
  allRows: Row[],
  curUser: UserAccount | null
): CollectorSummary[] {
  const wsId = db.getCurrentWorkspace()?.id || curUser?.workspace_id || '';
  const staffUsers = wsId ? userManager.getWorkspaceStaff(wsId) : [];
  const rowByLoan = new Map<string, Row>(allRows.map(r => [r.l.id, r]));

  const seedMap = new Map<string, {
    id: string;
    name: string;
    staffCode: string;
    phone: string;
    assignedArea: string;
    role: string;
  }>();

  staffUsers.forEach(u => {
    seedMap.set(u.id, {
      id: u.id,
      name: u.name || u.email,
      staffCode: u.staff_code || '',
      phone: u.phone || '',
      assignedArea: u.permissions?.assigned_area || '',
      role: u.role,
    });
  });

  todayShifts.forEach(sh => {
    if (!seedMap.has(sh.officer_id)) {
      seedMap.set(sh.officer_id, {
        id: sh.officer_id,
        name: sh.officer_name || 'Field Officer',
        staffCode: sh.officer_code || '',
        phone: '',
        assignedArea: '',
        role: curUser?.id === sh.officer_id ? curUser.role : 'collector',
      });
    }
  });

  dayPays.forEach(p => {
    const uidKey = p.by_user || `name:${(p.collected_by_name || 'Operator').toLowerCase()}`;
    if (!seedMap.has(uidKey)) {
      seedMap.set(uidKey, {
        id: uidKey,
        name: p.collected_by_name || 'Operator',
        staffCode: '',
        phone: '',
        assignedArea: '',
        role: curUser?.id === uidKey ? curUser.role : 'collector',
      });
    }
  });

  if (curUser && !seedMap.has(curUser.id)) {
    seedMap.set(curUser.id, {
      id: curUser.id,
      name: curUser.name || curUser.email,
      staffCode: curUser.staff_code || '',
      phone: curUser.phone || '',
      assignedArea: curUser.permissions?.assigned_area || '',
      role: curUser.role,
    });
  }

  const summaries: CollectorSummary[] = [];

  seedMap.forEach(meta => {
    const colShifts = todayShifts
      .filter(s => s.officer_id === meta.id)
      .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());

    const colPays = dayPays.filter(p => {
      if (p.by_user) return p.by_user === meta.id;
      return `name:${(p.collected_by_name || 'Operator').toLowerCase()}` === meta.id;
    });

    const receipts: CollectorReceiptItem[] = colPays
      .slice()
      .sort((a, b) => new Date(b.created_at || b.paid_on).getTime() - new Date(a.created_at || a.paid_on).getTime())
      .map(p => {
        const matchedRow = rowByLoan.get(p.loan_id);
        return {
          amount: Number(p.amount || 0),
          payMode: p.pay_mode || 'cash',
          payType: p.pay_type || 'installment',
          timeIso: p.created_at || '',
          customerName: matchedRow?.c.name || 'Customer',
          area: matchedRow?.c.area || matchedRow?.c.village || '',
          loanLabel: matchedRow?.l.loan_label || 'Loan',
        };
      });

    const totalCollected = receipts.reduce((s, r) => s + r.amount, 0);
    const cashCollected = receipts.filter(r => r.payMode === 'cash').reduce((s, r) => s + r.amount, 0);
    const upiCollected = receipts.filter(r => r.payMode === 'upi').reduce((s, r) => s + r.amount, 0);
    const bankCollected = receipts.filter(r => r.payMode === 'bank').reduce((s, r) => s + r.amount, 0);
    const uniqueCustomerCount = new Set(colPays.map(p => rowByLoan.get(p.loan_id)?.c.id || p.loan_id)).size;

    const activeSh = colShifts.find(s => s.status === 'active');
    const latestSh = activeSh || colShifts[0];
    const travelledKm = Math.round(colShifts.reduce((s, sh) => s + Number(sh.travelled_km || 0), 0) * 100) / 100;

    const stops: CollectorStopPoint[] = [];
    colShifts
      .slice()
      .reverse()
      .forEach(sh => {
        stops.push({
          label: `Started · ${sh.start_place || 'Start Point'}`,
          at: sh.started_at,
          lat: sh.start_lat,
          lng: sh.start_lng,
          kind: 'start',
        });
        (sh.waypoints || []).forEach((wp, idx) => {
          if (idx === 0 && wp.label === sh.start_place) return;
          stops.push({
            label: wp.label || 'Field Checkpoint',
            at: wp.at,
            lat: wp.lat,
            lng: wp.lng,
            kind: 'stop',
          });
        });
        if (sh.status === 'ended') {
          stops.push({
            label: `Ended · ${sh.end_place || 'End Point'}`,
            at: sh.ended_at || sh.started_at,
            lat: sh.end_lat,
            lng: sh.end_lng,
            kind: 'end',
          });
        }
      });

    let currentLocation = 'Not started yet';
    let currentCoords: { lat: number; lng: number } | null = null;
    let lastSeenAt = '';

    if (latestSh) {
      const wps = latestSh.waypoints || [];
      const lastWp = wps[wps.length - 1];
      if (latestSh.status === 'ended') {
        currentLocation = latestSh.end_place || lastWp?.label || latestSh.start_place || 'Shift Ended';
        if (latestSh.end_lat != null && latestSh.end_lng != null) {
          currentCoords = { lat: latestSh.end_lat, lng: latestSh.end_lng };
        } else if (lastWp) {
          currentCoords = { lat: lastWp.lat, lng: lastWp.lng };
        }
        lastSeenAt = latestSh.ended_at || lastWp?.at || latestSh.started_at;
      } else if (lastWp) {
        currentLocation = lastWp.label || `${lastWp.lat}, ${lastWp.lng}`;
        currentCoords = { lat: lastWp.lat, lng: lastWp.lng };
        lastSeenAt = lastWp.at;
      } else {
        currentLocation = latestSh.start_place || 'On Field';
        if (latestSh.start_lat != null && latestSh.start_lng != null) {
          currentCoords = { lat: latestSh.start_lat, lng: latestSh.start_lng };
        }
        lastSeenAt = latestSh.started_at;
      }
    } else if (receipts.length > 0) {
      const newestR = receipts[0];
      currentLocation = newestR.area ? `${newestR.customerName} (${newestR.area})` : newestR.customerName;
      lastSeenAt = newestR.timeIso;
    }

    const statusKind: CollectorSummary['statusKind'] = activeSh
      ? 'live'
      : colShifts.length > 0 || receipts.length > 0
        ? 'done'
        : 'idle';
    const statusLabel = activeSh
      ? 'On Field'
      : colShifts.length > 0
        ? 'Shift Ended'
        : receipts.length > 0
          ? 'Collected'
          : 'Standby';

    summaries.push({
      id: meta.id,
      name: meta.name,
      staffCode: meta.staffCode,
      phone: meta.phone,
      assignedArea: meta.assignedArea,
      role: meta.role,
      isSelf: curUser?.id === meta.id,
      statusKind,
      statusLabel,
      totalCollected,
      receiptCount: receipts.length,
      uniqueCustomerCount,
      cashCollected,
      upiCollected,
      bankCollected,
      travelledKm,
      currentLocation,
      currentCoords,
      lastSeenAt,
      startedAt: latestSh?.started_at || '',
      endedAt: latestSh?.ended_at || '',
      waypoints: stops,
      receipts,
    });
  });

  return summaries.sort((a, b) => {
    if (a.statusKind === 'live' && b.statusKind !== 'live') return -1;
    if (b.statusKind === 'live' && a.statusKind !== 'live') return 1;
    return b.totalCollected - a.totalCollected || b.receiptCount - a.receiptCount || a.name.localeCompare(b.name);
  });
}

let on = today();
let rows: Row[] = [];
let activeFilter = 'all'; // 'all', 'pending', 'paid'
let searchQuery = '';

async function render() {
  const curUser = userManager.getCurrentUser();
  const perms = getUserPermissions(curUser);
  const areaFilter = perms.assigned_area ? perms.assigned_area.toLowerCase() : '';
  const d = await load(on);
  const pl = await planned(on);
  rows = areaFilter
    ? d.rows.filter(r => [r.c.area, r.c.village].some(v => (v || '').toLowerCase().includes(areaFilter)))
    : d.rows;

  const rawList = todayList(rows, pl);
  const targetTotal = rawList.reduce((a, r) => a + dueAmt(r), 0);
  const collectedTotal = rows.reduce((a, r) => a + r.paidOn, 0);
  const dayPays = d.payments.filter(p => p.paid_on === on);
  const cashOn = dayPays.filter(p => (p.pay_mode || 'cash') === 'cash').reduce((s, p) => s + Number(p.amount), 0);
  const upiOn = dayPays.filter(p => p.pay_mode === 'upi').reduce((s, p) => s + Number(p.amount), 0);
  const bankOn = dayPays.filter(p => p.pay_mode === 'bank').reduce((s, p) => s + Number(p.amount), 0);
  const modeSub = collectedTotal > 0
    ? [cashOn ? `Cash ${money(cashOn)}` : '', upiOn ? `UPI ${money(upiOn)}` : '', bankOn ? `Bank ${money(bankOn)}` : ''].filter(Boolean).join(' · ')
    : `${rows.filter(r => r.paidOn > 0).length} received today`;
  const progressPercent = targetTotal > 0 ? Math.min(100, Math.round((collectedTotal / targetTotal) * 100)) : (collectedTotal > 0 ? 100 : 0);

  // Filter list
  let filtered = rawList.filter(r => {
    if (activeFilter === 'pending') return r.paidOn === 0;
    if (activeFilter === 'paid') return r.paidOn > 0;
    return true;
  });

  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase().trim();
    filtered = filtered.filter(r =>
      (r.c.name + ' ' + r.c.phone + ' ' + (r.c.village || '') + ' ' + (r.c.area || '')).toLowerCase().includes(q)
    );
  }

  const app = $('#app');
  if (!app) return;

  const activeShift = curUser ? shiftManager.getActiveShift(curUser.id, on) : null;
  const endedShifts = curUser
    ? shiftManager.getTodayShifts(on).filter(s => s.officer_id === curUser.id && s.status === 'ended')
    : [];
  const allTodayShifts = shiftManager.getTodayShifts(on);
  const collectorSummaries = buildCollectorSummaries(dayPays, allTodayShifts, d.rows, curUser);
  const liveCollectorsCount = collectorSummaries.filter(c => c.statusKind === 'live').length;
  const shiftCardHtml = `
    <div class="card ${activeShift ? 'card-tint-success' : 'card-tint-primary'}" id="shift-tracker-card">
      ${activeShift ? (() => {
        const startT = new Date(activeShift.started_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
        return `
          <div class="card-title-row">
            <div>
              <span class="badge badge-cloud">● Shift Active · Started ${startT}</span>
              <h3 class="card-title" style="margin-top: 4px;">🚚 Active Field Collection</h3>
              <div style="font-size: 12.5px; color: var(--mu); margin-top: 2px;">
                Start Place: <b>${esc(activeShift.start_place)}</b> · Stops logged: <b>${activeShift.waypoints.length}</b>
              </div>
            </div>
            <button class="btn btn-danger" id="btn-shift-end" type="button" style="font-size: 13px;">
              🏁 End Day Collection
            </button>
          </div>

          <div class="shift-stats-strip" style="margin-top: 10px;">
            <div>
              <span class="sub-label">Total Collected</span>
              <b style="color: var(--success); font-size: 16px;">${money(activeShift.total_collected)}</b>
            </div>
            <div>
              <span class="sub-label">Receipts</span>
              <b>${activeShift.receipt_count}</b>
            </div>
            <div>
              <span class="sub-label">Travelled KM</span>
              <b style="color: var(--accent); font-size: 16px;">${Number(activeShift.travelled_km || 0).toFixed(2)} km</b>
            </div>
          </div>

          <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; align-items:center;">
            <button class="btn btn-secondary" id="btn-shift-gps" type="button" style="font-size: 12px; padding: 6px 12px;">
              📍 Update Travelled KM (GPS Ping)
            </button>
            <span style="font-size: 11.5px; color: var(--mu);">
              Cash ${money(activeShift.cash_collected)} · UPI ${money(activeShift.upi_collected)} · Bank ${money(activeShift.bank_collected)}
            </span>
          </div>
        `;
      })() : `
        <div class="card-title-row">
          <div>
            <h3 class="card-title">📍 Start Day Collection Shift</h3>
            <p style="font-size: 12.5px; color: var(--mu); margin-top: 2px;">
              Enter or detect your starting location to track total collected amount & travelled KM.
            </p>
          </div>
          ${curUser?.staff_code ? `<span class="tag tag-plan">${esc(curUser.staff_code)}</span>` : ''}
        </div>
        <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
          <input id="ss-place" placeholder="Start place (e.g. Main Office / Market Road)" value="${esc(perms.assigned_area || '')}" style="flex:1 1 200px; margin:0;">
          <button class="btn btn-secondary" id="ss-gps-btn" type="button" title="Capture current GPS coordinates" style="flex-shrink:0;">
            📡 Auto GPS
          </button>
          <button class="btn btn-primary" id="btn-shift-start" type="button" style="flex:1 1 180px;">
            ▶ Start Collection Shift
          </button>
        </div>
      `}

      ${endedShifts.length > 0 ? `
        <div style="margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--card-border);">
          <div style="font-size: 12px; font-weight: 700; color: var(--tx-secondary); margin-bottom: 6px;">
            ✅ Completed Collection Shifts (${endedShifts.length})
          </div>
          ${endedShifts.map(sh => {
            const st = new Date(sh.started_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
            const en = sh.ended_at ? new Date(sh.ended_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
            return `
              <div class="shift-card" style="margin-bottom:6px;">
                <div class="shift-route-line" style="margin-top:0;">
                  <span>🟢 Start: <b>${esc(sh.start_place)}</b> (${st})</span>
                  <span>🏁 End: <b>${esc(sh.end_place || '-')}</b> (${en})</span>
                </div>
                <div class="shift-stats-strip">
                  <div><span class="sub-label">Total Collected</span><b style="color:var(--success);">${money(sh.total_collected)}</b></div>
                  <div><span class="sub-label">Receipts</span><b>${sh.receipt_count}</b></div>
                  <div><span class="sub-label">Travelled KM</span><b style="color:var(--accent);">${Number(sh.travelled_km || 0).toFixed(2)} km</b></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    </div>
  `;

  app.innerHTML = `
    ${shiftCardHtml}

    <!-- Top Date Bar & Quick Switcher -->
    <div class="card noprint">
      <div style="display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap;">
        <div style="display: flex; gap: 6px; align-items: center; flex: 1 1 200px;">
          <input type="date" id="date-input" value="${on}" style="font-weight: 700; width: auto; flex: 1;">
          <button class="btn btn-secondary" id="btn-today" type="button" style="padding: 8px 12px; flex-shrink: 0;">Today</button>
        </div>
        <div style="display: flex; gap: 6px; flex: 1 1 auto; justify-content: flex-end;">
          <a class="btn btn-outline" href="plan.html" style="font-size: 13px; flex: 1 1 auto; text-align: center;">📅 Plan Day</a>
          <a class="btn btn-secondary" href="route.html" style="font-size: 13px; flex: 1 1 auto; text-align: center;">🧭 Route Map</a>
        </div>
      </div>
    </div>

    <!-- Summary Metrics -->
    <div class="stats-grid">
      <div class="stat-box">
        <span class="stat-label">Scheduled Target</span>
        <span class="stat-val">${money(targetTotal)}</span>
        <span class="stat-sub">${rawList.length} customers scheduled</span>
      </div>

      <div class="stat-box stat-success">
        <span class="stat-label">Collected</span>
        <span class="stat-val c-success">${money(collectedTotal)}</span>
        <span class="stat-sub">${modeSub}</span>
      </div>

      <div class="stat-box stat-warning">
        <span class="stat-label">Remaining Due</span>
        <span class="stat-val c-warning">${money(Math.max(0, targetTotal - collectedTotal))}</span>
        <span class="stat-sub">${rawList.filter(r => r.paidOn === 0).length} stops left</span>
      </div>

      <div class="stat-box">
        <span class="stat-label">Collection Rate</span>
        <span class="stat-val">${progressPercent}%</span>
        <span class="stat-sub">of target collected</span>
      </div>
    </div>

    <!-- Collectors Collection Overview Cards -->
    <section class="card" id="collectors-collection-section">
      <div class="collectors-section-head">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <h2 class="card-title">👥 Collectors Collection</h2>
            <span class="badge ${liveCollectorsCount > 0 ? 'badge-cloud' : 'badge-local'}">
              ${liveCollectorsCount > 0 ? `${liveCollectorsCount} Live on Field` : `${collectorSummaries.length} Collector${collectorSummaries.length === 1 ? '' : 's'}`}
            </span>
          </div>
          <p style="font-size:12px; color:var(--mu); margin-top:2px;">
            Tap any collector card to inspect receipts done, current location, route checkpoints & travelled KM.
          </p>
        </div>
        <button class="btn btn-secondary noprint" id="btn-sync-collectors" type="button" style="font-size:12px; padding:7px 12px; min-height:36px;">
          🔄 Refresh Live
        </button>
      </div>

      ${collectorSummaries.length > 0 ? `
        <div class="collectors-grid">
          ${collectorSummaries.map((col, idx) => {
            const seenClock = formatClock(col.lastSeenAt);
            const modesText = [
              col.cashCollected > 0 ? `Cash ${money(col.cashCollected)}` : '',
              col.upiCollected > 0 ? `UPI ${money(col.upiCollected)}` : '',
              col.bankCollected > 0 ? `Bank ${money(col.bankCollected)}` : '',
            ].filter(Boolean).join(' · ') || 'No mode split yet';
            return `
              <button class="collector-card ${col.statusKind === 'live' ? 'is-live' : ''}" type="button" data-collector-id="${esc(col.id)}" style="animation-delay:${Math.min(idx * 0.04, 0.24)}s;">
                <div class="collector-card-top">
                  <div class="collector-ident">
                    <div class="collector-avatar">${esc(getInitials(col.name))}</div>
                    <div style="min-width:0;">
                      <div class="collector-name">${esc(col.name)}${col.isSelf ? ' (You)' : ''}</div>
                      <div class="collector-meta">
                        ${col.staffCode ? `<span class="tag tag-plan" style="padding:1px 7px; font-size:10.5px;">${esc(col.staffCode)}</span>` : `<span>${col.role === 'owner' ? 'Admin' : 'Officer'}</span>`}
                        ${col.assignedArea ? `<span>· ${esc(col.assignedArea)}</span>` : ''}
                      </div>
                    </div>
                  </div>
                  <span class="collector-status-pill ${col.statusKind === 'live' ? 'live' : (col.statusKind === 'done' ? 'done' : '')}">
                    ${col.statusKind === 'live' ? '<span class="collector-live-dot"></span>' : ''}
                    ${esc(col.statusLabel)}
                  </span>
                </div>

                <div class="collector-metrics-row">
                  <div>
                    <div class="sub-label">Collected on ${esc(on === today() ? 'Today' : on)}</div>
                    <div class="collector-amount">${money(col.totalCollected)}</div>
                  </div>
                  <div class="collector-count-badge">
                    ${col.receiptCount} Collection${col.receiptCount === 1 ? '' : 's'}
                  </div>
                </div>

                <div class="collector-telemetry">
                  <div class="collector-loc-line" title="${esc(col.currentLocation)}">
                    📍 <b>${esc(col.currentLocation)}</b>${seenClock ? ` <span style="color:var(--mu);">· ${seenClock}</span>` : ''}
                  </div>
                  <div class="collector-km-pill">🛣️ ${col.travelledKm.toFixed(2)} km</div>
                </div>

                <div class="collector-card-foot">
                  <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(modesText)}</span>
                  <span style="color:var(--primary); font-weight:700; flex-shrink:0;">View Details ›</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      ` : `
        <div style="text-align:center; padding:18px 12px; color:var(--mu); font-size:13px;">
          No field collectors added yet. Add officers in <a href="settings.html" style="color:var(--primary); font-weight:700;">Settings → Collection Officers</a>.
        </div>
      `}
    </section>

    <!-- Filter & Search Toolbar -->
    <div class="card" style="padding: 12px 16px;">
      <div class="search-box-wrap" style="margin-bottom: 8px;">
        <span class="search-icon">🔍</span>
        <input type="text" id="search-input" placeholder="Search customer, phone, village..." value="${searchQuery}">
      </div>

      <div class="chips-wrap" style="margin: 4px 0 0;">
        <span class="filter-chip ${activeFilter === 'all' ? 'active' : ''}" data-filter="all">
          All (${rawList.length})
        </span>
        <span class="filter-chip ${activeFilter === 'pending' ? 'active' : ''}" data-filter="pending">
          ⏳ Pending (${rawList.filter(r => r.paidOn === 0).length})
        </span>
        <span class="filter-chip ${activeFilter === 'paid' ? 'active' : ''}" data-filter="paid">
          ✓ Paid (${rawList.filter(r => r.paidOn > 0).length})
        </span>
      </div>
    </div>

    <!-- Customer Collection Cards List -->
    <div id="collect-list">
      ${filtered.length > 0
        ? filtered.map(r => rowHtml(r, pl.has(r.l.id))).join('')
        : (rows.length === 0
          ? `<div class="card" style="text-align: center; padding: 36px 16px; color: var(--mu);">
              <div style="font-size: 32px; margin-bottom: 8px;">💼</div>
              <h3 style="color: var(--tx);">No Borrowers or Loans Yet</h3>
              <p style="margin: 6px auto 16px; max-width: 380px;">Register your first customer and issue a loan to start daily or weekly collections.</p>
              <a class="btn btn-primary" href="customers.html">＋ Register Customer & Loan</a>
            </div>`
          : `<div class="card" style="text-align: center; padding: 36px 16px; color: var(--mu);">
              <div style="font-size: 32px; margin-bottom: 8px;">✨</div>
              <h3 style="color: var(--tx);">No customers found for this filter</h3>
              <p style="margin: 6px 0 16px;">Schedule collections using the Plan Day tool or pick another date.</p>
              <a class="btn btn-primary" href="plan.html">📅 Open Day Planner</a>
            </div>`
        )
      }
    </div>
  `;

  // Bind change on date
  (document.getElementById('date-input') as HTMLInputElement).onchange = e => {
    on = (e.target as HTMLInputElement).value || today();
    render();
  };

  document.getElementById('btn-today')?.addEventListener('click', () => {
    on = today();
    render();
  });

  // Filter chips
  document.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      activeFilter = (chip as HTMLElement).dataset.filter || 'all';
      render();
    });
  });

  // Search input
  const searchInput = document.getElementById('search-input') as HTMLInputElement;
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      const filteredCards = rawList.filter(r => {
        if (activeFilter === 'pending') return r.paidOn === 0;
        if (activeFilter === 'paid') return r.paidOn > 0;
        return true;
      }).filter(r =>
        (r.c.name + ' ' + r.c.phone + ' ' + (r.c.village || '') + ' ' + (r.c.area || '')).toLowerCase().includes(searchQuery.toLowerCase().trim())
      );

      const listContainer = document.getElementById('collect-list');
      if (listContainer) {
        listContainer.innerHTML = filteredCards.length > 0
          ? filteredCards.map(r => rowHtml(r, pl.has(r.l.id))).join('')
          : `<div class="card" style="text-align: center; padding: 32px; color: var(--mu);">No matching customers.</div>`;
      }
    });
  }

  // Shift Tracker Events (Start / GPS Waypoint / End Collection Modal)
  let detectedStartCoords: { lat: number; lng: number } | null = null;
  document.getElementById('ss-gps-btn')?.addEventListener('click', async () => {
    toast('Detecting starting GPS coordinates...', 'info');
    const pos = await captureBrowserLocation();
    if (!pos) {
      toast('Could not read GPS location. Enter place name manually.', 'error');
      return;
    }
    detectedStartCoords = pos;
    const inp = document.getElementById('ss-place') as HTMLInputElement | null;
    if (inp && !inp.value.trim()) inp.value = `${pos.lat}, ${pos.lng}`;
    toast(`GPS captured (${pos.lat}, ${pos.lng})`, 'success');
  });

  document.getElementById('btn-shift-start')?.addEventListener('click', async () => {
    if (!curUser) return;
    const btn = document.getElementById('btn-shift-start') as HTMLButtonElement | null;
    const placeInp = (document.getElementById('ss-place') as HTMLInputElement | null)?.value.trim() || '';
    if (btn) { btn.disabled = true; btn.textContent = 'Starting...'; }
    const coords = detectedStartCoords || (await captureBrowserLocation());
    const finalPlace = placeInp || (coords ? `${coords.lat}, ${coords.lng}` : 'Field Start Point');
    shiftManager.startShift(curUser, finalPlace, coords, on);
    toast(`Collection shift started at ${finalPlace}!`, 'success');
    render();
  });

  document.getElementById('btn-shift-gps')?.addEventListener('click', async () => {
    if (!activeShift) return;
    const pos = await captureBrowserLocation();
    if (!pos) {
      toast('Location permission needed to log GPS checkpoint.', 'error');
      return;
    }
    shiftManager.addWaypoint(activeShift.id, pos.lat, pos.lng, 'Route Checkpoint');
    toast('GPS checkpoint logged & travelled KM updated!', 'success');
    render();
  });

  document.getElementById('btn-shift-end')?.addEventListener('click', () => {
    if (!activeShift) return;
    openEndShiftModal(activeShift, () => render());
  });

  document.getElementById('btn-sync-collectors')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-sync-collectors') as HTMLButtonElement | null;
    if (btn) { btn.disabled = true; btn.textContent = 'Syncing...'; }
    await cloudSync.syncNow();
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Refresh Live'; }
    toast('Live collector activity synced!', 'success');
    render();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-collector-id]').forEach(card => {
    card.addEventListener('click', () => {
      const id = card.dataset.collectorId;
      const col = collectorSummaries.find(c => c.id === id);
      if (col) openCollectorDetailModal(col, on);
    });
  });
}

function openCollectorDetailModal(col: CollectorSummary, dateStr: string) {
  document.getElementById('cm-collector-detail-modal')?.remove();

  const mapHref = col.currentCoords
    ? `https://www.google.com/maps?q=${col.currentCoords.lat},${col.currentCoords.lng}`
    : '';
  const startClock = formatClock(col.startedAt);
  const endClock = formatClock(col.endedAt);
  const seenClock = formatClock(col.lastSeenAt);

  const modal = document.createElement('div');
  modal.id = 'cm-collector-detail-modal';
  modal.className = 'cm-modal-overlay';
  modal.innerHTML = `
    <div class="cm-modal-card cm-modal-wide" role="dialog" aria-modal="true">
      <div class="cm-modal-header">
        <div style="display:flex; align-items:center; gap:11px; min-width:0;">
          <div class="collector-avatar" style="width:44px; height:44px;">${esc(getInitials(col.name))}</div>
          <div style="min-width:0;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <h3 style="margin:0;">${esc(col.name)}</h3>
              ${col.staffCode ? `<span class="tag tag-plan">${esc(col.staffCode)}</span>` : ''}
              <span class="collector-status-pill ${col.statusKind === 'live' ? 'live' : (col.statusKind === 'done' ? 'done' : '')}">
                ${col.statusKind === 'live' ? '<span class="collector-live-dot"></span>' : ''}
                ${esc(col.statusLabel)}
              </span>
            </div>
            <div style="font-size:12px; color:var(--mu); margin-top:3px;">
              ${dateStr}${col.assignedArea ? ` · Area: ${esc(col.assignedArea)}` : ''}${startClock ? ` · Shift ${startClock}${endClock ? `–${endClock}` : ' onwards'}` : ''}
            </div>
          </div>
        </div>
        <button class="cm-modal-close" id="cd-close" type="button">✕</button>
      </div>

      <div class="collector-kpi-grid">
        <div class="collector-kpi-tile">
          <span>Collected</span>
          <strong style="color:var(--primary-text);">${money(col.totalCollected)}</strong>
        </div>
        <div class="collector-kpi-tile">
          <span>Collections Done</span>
          <strong>${col.receiptCount} <span style="font-size:11.5px; font-weight:600; color:var(--mu);">(${col.uniqueCustomerCount} cust)</span></strong>
        </div>
        <div class="collector-kpi-tile">
          <span>KM Travelled</span>
          <strong style="color:var(--accent);">${col.travelledKm.toFixed(2)} km</strong>
        </div>
        <div class="collector-kpi-tile">
          <span>Where Now</span>
          <strong style="font-size:12.5px; line-height:1.3;">${esc(col.currentLocation)}${seenClock ? ` (${seenClock})` : ''}</strong>
        </div>
      </div>

      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; justify-content:space-between; padding:10px 12px; border-radius:var(--radius-sm); background:var(--in); border:1px solid var(--card-border); margin-bottom:14px;">
        <div style="font-size:12px; color:var(--tx-secondary); display:flex; gap:10px; flex-wrap:wrap;">
          <span>💵 Cash: <b>${money(col.cashCollected)}</b></span>
          <span>📱 UPI: <b>${money(col.upiCollected)}</b></span>
          <span>🏦 Bank: <b>${money(col.bankCollected)}</b></span>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          ${col.phone ? `<a class="btn btn-secondary" href="tel:${esc(col.phone)}" style="font-size:12px; padding:6px 10px; min-height:32px; text-decoration:none;">📞 Call</a>` : ''}
          ${mapHref ? `<a class="btn btn-primary" href="${mapHref}" target="_blank" rel="noopener" style="font-size:12px; padding:6px 10px; min-height:32px; text-decoration:none;">📍 Open Map</a>` : ''}
        </div>
      </div>

      <div style="margin-bottom:14px;">
        <div class="sub-label" style="margin-bottom:6px;">GPS Route & Checkpoints (${col.waypoints.length})</div>
        ${col.waypoints.length > 0 ? `
          <div class="collector-timeline">
            ${col.waypoints.map(wp => `
              <div class="collector-stop-item">
                <div>
                  <div style="font-weight:600; color:var(--tx);">
                    ${wp.kind === 'start' ? '🟢' : (wp.kind === 'end' ? '🏁' : '📍')} ${esc(wp.label)}
                  </div>
                  ${wp.lat != null && wp.lng != null ? `<div style="font-size:11px; color:var(--mu); margin-top:2px;">GPS: ${wp.lat}, ${wp.lng}</div>` : ''}
                </div>
                <span style="font-size:11.5px; font-weight:600; color:var(--mu); white-space:nowrap;">${formatClock(wp.at) || '-'}</span>
              </div>
            `).join('')}
          </div>
        ` : `<div style="font-size:12px; color:var(--mu); padding:8px 0;">No GPS checkpoints logged for this date yet.</div>`}
      </div>

      <div>
        <div class="sub-label" style="margin-bottom:6px;">Collections Recorded (${col.receipts.length})</div>
        ${col.receipts.length > 0 ? `
          <div class="collector-receipts-list">
            ${col.receipts.map(r => `
              <div class="collector-stop-item">
                <div style="min-width:0;">
                  <div style="font-weight:700; color:var(--tx);">${esc(r.customerName)}</div>
                  <div style="font-size:11.5px; color:var(--mu);">
                    ${esc(r.loanLabel)}${r.area ? ` · ${esc(r.area)}` : ''} · <span style="text-transform:uppercase;">${esc(r.payMode)}</span>${formatClock(r.timeIso) ? ` · ${formatClock(r.timeIso)}` : ''}
                  </div>
                </div>
                <strong style="color:var(--primary-text); font-size:13.5px; white-space:nowrap;">+${money(r.amount)}</strong>
              </div>
            `).join('')}
          </div>
        ` : `<div style="font-size:12px; color:var(--mu); padding:8px 0;">No payment receipts recorded on ${esc(dateStr)}.</div>`}
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  const close = () => modal.remove();
  document.getElementById('cd-close')?.addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
}

function openEndShiftModal(shift: FieldShift, onSaved: () => void) {
  document.getElementById('cm-end-shift-modal')?.remove();
  let endCoords: { lat: number; lng: number } | null = null;

  const modal = document.createElement('div');
  modal.id = 'cm-end-shift-modal';
  modal.className = 'cm-modal-overlay';
  modal.innerHTML = `
    <div class="cm-modal-card" role="dialog" aria-modal="true">
      <div class="cm-modal-header">
        <div>
          <span class="sub-label">Complete Collection Shift</span>
          <h3>🏁 End Day Collection</h3>
        </div>
        <button class="cm-modal-close" id="es-close" type="button">✕</button>
      </div>

      <div class="cm-modal-summary">
        <div>
          <span>Start Place</span>
          <strong style="font-size:12px;">${esc(shift.start_place)}</strong>
        </div>
        <div>
          <span>Collected</span>
          <strong style="color:var(--success);">${money(shift.total_collected)}</strong>
        </div>
        <div>
          <span>GPS KM</span>
          <strong id="es-gps-km">${Number(shift.travelled_km || 0).toFixed(2)} km</strong>
        </div>
      </div>

      <div class="cm-modal-field">
        <label for="es-place">Ending Place / Location *</label>
        <div style="display:flex; gap:6px;">
          <input id="es-place" placeholder="e.g. Branch Office / Home Stop" style="flex:1; margin:0;">
          <button class="btn btn-secondary" id="es-gps-btn" type="button" style="flex-shrink:0;">📡 GPS</button>
        </div>
      </div>

      <div class="cm-modal-field">
        <label for="es-km">Total Travelled KM (Optional odometer override)</label>
        <input id="es-km" type="number" step="0.1" min="0" placeholder="Leave blank to use GPS KM (${Number(shift.travelled_km || 0).toFixed(2)})">
      </div>

      <div class="cm-modal-actions">
        <button class="btn btn-secondary" id="es-cancel" type="button">Cancel</button>
        <button class="btn btn-primary" id="es-confirm" type="button">✓ End Shift & Save Summary</button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  // Silently fetch end GPS coordinates on open
  captureBrowserLocation().then(pos => {
    if (!pos) return;
    endCoords = pos;
    const placeInp = document.getElementById('es-place') as HTMLInputElement | null;
    if (placeInp && !placeInp.value.trim()) placeInp.value = `${pos.lat}, ${pos.lng}`;
  });

  document.getElementById('es-gps-btn')?.addEventListener('click', async () => {
    const pos = await captureBrowserLocation();
    if (!pos) { toast('GPS unavailable — enter place manually.', 'error'); return; }
    endCoords = pos;
    const placeInp = document.getElementById('es-place') as HTMLInputElement | null;
    if (placeInp) placeInp.value = `${pos.lat}, ${pos.lng}`;
    toast('Ending GPS captured!', 'success');
  });

  const close = () => modal.remove();
  document.getElementById('es-close')?.addEventListener('click', close);
  document.getElementById('es-cancel')?.addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });

  document.getElementById('es-confirm')?.addEventListener('click', async () => {
    const placeVal = (document.getElementById('es-place') as HTMLInputElement).value.trim();
    const kmRaw = (document.getElementById('es-km') as HTMLInputElement).value.trim();
    const manualKm = kmRaw ? Number(kmRaw) : undefined;
    const coords = endCoords || (await captureBrowserLocation());
    const finalEnd = placeVal || (coords ? `${coords.lat}, ${coords.lng}` : 'End Point');
    const saved = shiftManager.endShift(shift.id, finalEnd, coords, manualKm);
    close();
    if (saved) {
      toast(`Shift ended! Collected ${money(saved.total_collected)} · Travelled ${saved.travelled_km.toFixed(2)} km.`, 'success');
    }
    onSaved();
  });
}

(async () => {
  try {
    await boot();
    bindPay(render, () => rows, () => on);
    await render();
    window.addEventListener('cm:data-updated', () => {
      if (!document.getElementById('cm-pay-modal') && !document.getElementById('cm-end-shift-modal') && !document.getElementById('cm-collector-detail-modal')) {
        void render();
      }
    });
  } catch (err: any) {
    console.error('Today render error:', err);
    toast('Error loading today collections: ' + (err.message || 'Error'), 'error');
  }
})();
