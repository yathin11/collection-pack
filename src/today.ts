import {
  boot,
  load,
  planned,
  todayList,
  dueAmt,
  rowHtml,
  bindPay,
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
  toast,
} from './core';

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
  const shiftCardHtml = `
    <div class="card" id="shift-tracker-card" style="border-left: 4px solid ${activeShift ? 'var(--success)' : 'var(--primary)'};">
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
      if (!document.getElementById('cm-pay-modal') && !document.getElementById('cm-end-shift-modal')) {
        void render();
      }
    });
  } catch (err: any) {
    console.error('Today render error:', err);
    toast('Error loading today collections: ' + (err.message || 'Error'), 'error');
  }
})();
