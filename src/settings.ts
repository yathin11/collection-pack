import {
  boot,
  db,
  userManager,
  inviteManager,
  auditLog,
  authSession,
  biometricAuth,
  pwaManager,
  cloudSync,
  getUserPermissions,
  showAppLockOverlay,
  $,
  toast,
  getStoredCloudConfig,
  setStoredCloudConfig,
  getSupabase,
  generateExcelWorkbook,
  downloadExcelFile,
  backupWorkspaceToCloud,
  restoreWorkspaceFromCloud,
  load,
  esc,
  formatDate,
  clearAllBrowserData,
  PaymentMode,
} from './core';

const stamp = () => new Date().toISOString().split('T')[0];

const saveCsv = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const saveJson = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const csv = (r: any[]) => {
  if (!r.length) return '';
  const h = Object.keys(r[0]);
  return [h, ...r.map(x => h.map(k => x[k]))]
    .map(a => a.map((v: any) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(','))
    .join('\n');
};

(async () => {
  try {
    const ws = await boot();
    const curUser = userManager.getCurrentUser();
    const perms = getUserPermissions(curUser);
    const isCollector = curUser?.role === 'collector';
    const cloudCfg = getStoredCloudConfig();
    const { customers, loans, payments, rows } = await load();
    const staffList = !isCollector ? userManager.getWorkspaceStaff(ws.id) : [];
    const bioSupported = await biometricAuth.isSupported();
    const hasBioEnrolled = curUser ? biometricAuth.hasEnrolledForEmail(curUser.email) : false;
    const hasPinEnrolled = curUser ? biometricAuth.hasPin(curUser.id) : false;

    const app = $('#app');
    if (!app) return;

    app.innerHTML = `
      ${!isCollector ? `
      <!-- Workspace Information Card (Admin Only) -->
      <div class="card">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">🏢 Workspace Profile</h2>
            <p style="font-size: 13px; color: var(--mu); margin-top: 2px;">
              Manage active workspace settings & collection frequencies.
            </p>
          </div>
          <span class="badge ${ws.cloud_sync ? 'badge-cloud' : 'badge-local'}">
            ${ws.cloud_sync ? '☁️ Cloud Connected' : '⚡ Local-First'}
          </span>
        </div>

        <label for="ws-name-input">Workspace Business Name</label>
        <div style="display: flex; gap: 8px;">
          <input id="ws-name-input" value="${esc(ws.name)}">
          <button class="btn btn-secondary" id="btn-save-name" type="button">Update</button>
        </div>

        <div style="margin-top: 14px; font-size: 12px; color: var(--mu);">
          Owner: <b>${esc(ws.owner_email)}</b> · Workspace ID: <code>${esc(ws.id)}</code>
        </div>

        <div style="margin-top: 16px;">
          <label style="font-size: 13px; font-weight: 700; color: var(--tx);">Enabled Collection Frequencies</label>
          <label style="display: flex; align-items: center; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--card-border); cursor: pointer; margin: 0;">
            <span>Daily Collection (Daily installments)</span>
            <input type="checkbox" id="daily-toggle" style="width: 22px; height: 22px; accent-color: var(--primary);" ${ws.daily_on ? 'checked' : ''}>
          </label>
          <label style="display: flex; align-items: center; justify-content: space-between; padding: 10px 0; cursor: pointer; margin: 0;">
            <span>Weekly Collection (7-day installments)</span>
            <input type="checkbox" id="weekly-toggle" style="width: 22px; height: 22px; accent-color: var(--primary);" ${ws.weekly_on ? 'checked' : ''}>
          </label>
        </div>

        <div style="margin-top: 16px; padding-top: 14px; border-top: 1px dashed var(--card-border);">
          <label style="font-size: 13px; font-weight: 700; color: var(--tx); margin-bottom: 8px; display: block;">⚙️ Collection & Loan Defaults</label>
          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px;">
            <div class="form-field">
              <label for="def-pay-mode">Default Payment Mode</label>
              <select id="def-pay-mode">
                <option value="cash" ${(ws.default_pay_mode || 'cash') === 'cash' ? 'selected' : ''}>💵 Cash</option>
                <option value="upi" ${ws.default_pay_mode === 'upi' ? 'selected' : ''}>📱 UPI</option>
                <option value="bank" ${ws.default_pay_mode === 'bank' ? 'selected' : ''}>🏦 Bank</option>
              </select>
            </div>
            <div class="form-field">
              <label for="def-risk-thresh">High-Risk After Missed Inst.</label>
              <input id="def-risk-thresh" type="number" min="1" max="30" value="${ws.risk_threshold || 3}">
            </div>
            <div class="form-field">
              <label for="def-loan-mode">Default Loan Frequency</label>
              <select id="def-loan-mode">
                <option value="daily" ${(ws.default_loan_mode || 'daily') === 'daily' ? 'selected' : ''}>Daily</option>
                <option value="weekly" ${ws.default_loan_mode === 'weekly' ? 'selected' : ''}>Weekly</option>
              </select>
            </div>
            <div class="form-field">
              <label for="def-int-type">Default Interest Type</label>
              <select id="def-int-type">
                <option value="pct" ${(ws.default_int_type || 'pct') === 'pct' ? 'selected' : ''}>Percentage (%)</option>
                <option value="amt" ${ws.default_int_type === 'amt' ? 'selected' : ''}>Flat Rupees (₹)</option>
              </select>
            </div>
            <div class="form-field">
              <label for="def-int-val">Default Interest Value</label>
              <input id="def-int-val" type="number" step="0.5" min="0" value="${ws.default_int_val ?? 10}">
            </div>
            <div class="form-field">
              <label for="def-inst-n">Default Installments (N)</label>
              <input id="def-inst-n" type="number" min="1" value="${ws.default_installments ?? 50}">
            </div>
          </div>
          <label style="display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 13px; cursor: pointer;">
            <input type="checkbox" id="def-round-inst" style="width: 18px; height: 18px; accent-color: var(--primary);" ${ws.round_installment ? 'checked' : ''}>
            <span>Round per-installment amount to nearest whole ₹ (prevents decimal pennies)</span>
          </label>
          <button class="btn btn-primary" id="btn-save-defaults" type="button" style="margin-top: 10px; font-size: 13px;">
            💾 Save Collection & Loan Defaults
          </button>
        </div>
      </div>

      <!-- TEAM & FIELD COLLECTOR AUTHORIZATION SECTION (Admin Only) -->
      <div class="card" style="border-left: 4px solid var(--success);">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">👥 Team & Collector Authorization</h2>
            <p style="font-size: 13px; color: var(--mu); margin-top: 2px;">
              Authorize field collection agents with role permissions and route/area scoping.
            </p>
          </div>
          <span class="role-badge owner">${staffList.length} Collector${staffList.length === 1 ? '' : 's'}</span>
        </div>

        <div id="staff-list-box" style="margin: 12px 0;">
          ${staffList.length > 0 ? staffList.map(st => {
            const p = getUserPermissions(st);
            const active = st.status === 'approved';
            return `
              <div class="staff-card">
                <div style="flex:1 1 230px;">
                  <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <strong style="font-size:14px;">${esc(st.name)}</strong>
                    ${st.staff_code ? `<span class="tag tag-plan" style="font-weight:800;">ID: ${esc(st.staff_code)}</span>` : ''}
                    <span class="role-badge collector">🧑‍💼 Officer</span>
                    <span class="badge ${active ? 'badge-cloud' : 'badge-local'}" style="${!active ? 'background:rgba(220,38,38,0.1); color:var(--risk);' : ''}">
                      ${active ? '● Active' : '⛔ Suspended'}
                    </span>
                  </div>
                  <div class="staff-card-meta">
                    📧 ${esc(st.email)} · 📞 ${esc(st.phone || 'N/A')}
                    ${p.assigned_area ? `<br>📍 Assigned Area: <b>${esc(p.assigned_area)}</b>` : '<br>📍 Area: All Routes'}
                  </div>
                  <div class="staff-perm-tags">
                    <span class="tag tag-success">✓ Collect Payments</span>
                    <span class="tag ${p.can_add_customer ? 'tag-mode' : 'tag-plan'}">${p.can_add_customer ? '✓ Add Loans' : '✕ Add Loans'}</span>
                    <span class="tag ${p.can_view_ledger ? 'tag-mode' : 'tag-plan'}">${p.can_view_ledger ? '✓ View Ledger' : '✕ View Ledger'}</span>
                  </div>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button class="btn btn-primary" data-share-officer="${esc(st.id)}" type="button" style="font-size:12px; padding:6px 10px;">
                    📲 Copy Officer Link
                  </button>
                  <button class="btn btn-secondary" data-wa-officer="${esc(st.id)}" type="button" style="font-size:12px; padding:6px 10px;">
                    💬 WhatsApp
                  </button>
                  <button class="btn btn-secondary" data-toggle-staff="${esc(st.id)}" type="button" style="font-size:12px; padding:6px 10px;">
                    ${active ? '⏸ Suspend' : '▶ Activate'}
                  </button>
                  <button class="btn btn-danger" data-del-staff="${esc(st.id)}" type="button" style="font-size:12px; padding:6px 10px;">
                    🗑 Remove
                  </button>
                </div>
              </div>
            `;
          }).join('') : '<p style="font-size:12.5px; color:var(--mu); padding:8px 0;">No collection officers added yet. Create an Officer ID below to generate their personal field link.</p>'}
        </div>

        <details style="margin-top: 8px; padding-top: 10px; border-top: 1px dashed var(--card-border);">
          <summary style="font-size: 13.5px; font-weight: 700; color: var(--success); cursor: pointer;">
            🔐 Create Encrypted Officer Invite Link (Recommended — Officer sets own password)
          </summary>
          <div style="margin-top: 12px; display: grid; gap: 10px;">
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px;">
              <div class="form-field">
                <label for="inv-c-name">Officer Name *</label>
                <input id="inv-c-name" placeholder="e.g. Suresh Field">
              </div>
              <div class="form-field">
                <label for="inv-c-code">Officer ID *</label>
                <input id="inv-c-code" placeholder="e.g. OFF-01" value="OFF-${String(staffList.length + 1).padStart(2, '0')}">
              </div>
              <div class="form-field">
                <label for="inv-c-passcode">Invite Passcode (4+ chars) *</label>
                <input id="inv-c-passcode" placeholder="e.g. 4829" value="${Math.floor(1000 + Math.random() * 9000)}">
              </div>
            </div>
            <div class="form-field">
              <label for="inv-c-area">Assigned Area (Optional)</label>
              <input id="inv-c-area" placeholder="e.g. North Zone">
            </div>
            <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:13px;">
              <label style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
                <input type="checkbox" id="inv-c-add" style="width:18px; height:18px;"> Allow Adding Loans
              </label>
              <label style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
                <input type="checkbox" id="inv-c-ledger" checked style="width:18px; height:18px;"> Allow Viewing Full Ledger
              </label>
            </div>
            <button class="btn btn-primary" id="btn-create-invite" type="button" style="background:var(--success); border-color:var(--success);">
              🔐 Generate Encrypted Invite Link
            </button>
            <div id="invite-result-box" style="display:none; padding:10px 12px; background:var(--in); border:1px solid var(--success); border-radius:var(--radius-sm); font-size:12px;"></div>
          </div>
        </details>

        <details style="margin-top: 8px; padding-top: 10px; border-top: 1px dashed var(--card-border);">
          <summary style="font-size: 13px; font-weight: 600; color: var(--accent); cursor: pointer;">
            ＋ Add Collector Directly (With Initial Password)
          </summary>
          <div style="margin-top: 12px; display: grid; gap: 10px;">
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 8px;">
              <div class="form-field">
                <label for="st-name">Officer Full Name *</label>
                <input id="st-name" placeholder="e.g. Suresh Field">
              </div>
              <div class="form-field">
                <label for="st-code">Officer ID (Auto if blank)</label>
                <input id="st-code" placeholder="e.g. OFF-01">
              </div>
              <div class="form-field">
                <label for="st-phone">Mobile Phone *</label>
                <input id="st-phone" type="tel" placeholder="10-digit number">
              </div>
            </div>
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px;">
              <div class="form-field">
                <label for="st-email">Login Email *</label>
                <input id="st-email" type="email" placeholder="agent@business.com">
              </div>
              <div class="form-field">
                <label for="st-pass">Initial Password (min 8 chars) *</label>
                <input id="st-pass" type="password" placeholder="Min 8 characters">
              </div>
            </div>
            <div class="form-field">
              <label for="st-area">Assigned Area / Village (Optional — leave blank for all areas)</label>
              <input id="st-area" placeholder="e.g. MG Road or North Zone">
            </div>
            <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:13px;">
              <label style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
                <input type="checkbox" id="st-perm-add" style="width:18px; height:18px;"> Allow Adding Loans
              </label>
              <label style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
                <input type="checkbox" id="st-perm-ledger" checked style="width:18px; height:18px;"> Allow Viewing Full Ledger
              </label>
            </div>
            <button class="btn btn-primary" id="btn-add-staff" type="button">
              ✓ Create & Authorize Collector Account
            </button>
          </div>
        </details>
      </div>

      <!-- MOBILE DEVICE SYNC BRIDGE (Fixes Laptop <-> Phone login without waiting on external DB) -->
      <div class="card" style="border-left: 4px solid var(--accent);">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">📲 Link Phone / Mobile Device</h2>
            <p style="font-size: 13px; color: var(--mu); margin-top: 2px;">
              Open your account or field collector credentials on a mobile phone in one tap.
            </p>
          </div>
          <span class="badge badge-cloud">Cross-Device</span>
        </div>
        <p style="font-size: 12.5px; color: var(--mu); margin-bottom: 10px;">
          Includes your active workspace profile, Business Admin login, and all active Collector accounts so the same email & password opens on mobile immediately.
        </p>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <button class="btn btn-primary" id="btn-copy-mobile-sync" type="button" style="flex: 1 1 200px;">
            📋 Copy Mobile Device Sync Link
          </button>
          <button class="btn btn-secondary" id="btn-share-mobile-sync" type="button">
            📤 Share to Phone
          </button>
        </div>
        <input id="mobile-sync-url-preview" readonly style="margin-top: 8px; font-size: 11px; color: var(--mu); display:none;">
      </div>
      ` : ''}

      <!-- BIOMETRIC FACE ID & QUICK PIN SECURITY (Both Owner & Collector) -->
      <div class="card" style="border-left: 4px solid var(--accent);">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">🪪 Face ID, Biometric & PIN Lock</h2>
            <p style="font-size: 13px; color: var(--mu); margin-top: 2px;">
              Unlock with your phone's Face ID / Fingerprint or a 4-digit app PIN.
            </p>
          </div>
          <span class="role-badge ${hasBioEnrolled || hasPinEnrolled ? 'collector' : ''}">
            ${hasBioEnrolled ? '✓ Biometric Active' : (hasPinEnrolled ? '🔒 PIN Active' : 'Not Configured')}
          </span>
        </div>

        <div style="display:grid; gap:10px; margin-top:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding:10px 12px; background:var(--card-subtle); border:1px solid var(--card-border); border-radius:var(--radius-sm);">
            <div>
              <strong style="font-size:13.5px;">Device Biometrics (Face ID / Touch ID / Fingerprint)</strong>
              <div style="font-size:12px; color:var(--mu);">
                ${bioSupported
                  ? (hasBioEnrolled ? 'Enrolled on this device — tap Sign In with Face ID or unlock instantly.' : 'Supported on this browser/device. Enroll for 1-tap login & unlock.')
                  : 'Hardware platform authenticator unavailable in this browser; use Quick 4-Digit PIN below.'}
              </div>
            </div>
            <div style="display:flex; gap:8px;">
              ${hasBioEnrolled
                ? `<button class="btn btn-danger" id="btn-bio-remove" type="button" style="font-size:12.5px;">Disable Biometric</button>`
                : `<button class="btn btn-primary" id="btn-bio-enroll" type="button" style="font-size:12.5px;" ${bioSupported ? '' : 'disabled'}>🪪 Enable Face ID / Fingerprint</button>`
              }
            </div>
          </div>

          <div style="padding:10px 12px; background:var(--card-subtle); border:1px solid var(--card-border); border-radius:var(--radius-sm);">
            <strong style="font-size:13.5px;">Quick 4–6 Digit App Lock PIN</strong>
            <div style="font-size:12px; color:var(--mu); margin-bottom:8px;">
              Works on every laptop and phone like a mobile screen lock.
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              <input id="sec-pin-input" type="password" inputmode="numeric" maxlength="6" placeholder="${hasPinEnrolled ? 'Enter new PIN to update' : 'Set 4-6 digit PIN'}" style="max-width:190px; margin:0;">
              <button class="btn btn-secondary" id="btn-save-pin" type="button" style="font-size:12.5px;">
                ${hasPinEnrolled ? 'Update PIN' : 'Set App PIN'}
              </button>
              ${hasPinEnrolled ? `<button class="btn btn-outline" id="btn-lock-now" type="button" style="font-size:12.5px;">🔒 Lock Screen Now</button>` : ''}
              ${hasPinEnrolled ? `<button class="btn btn-danger" id="btn-remove-pin" type="button" style="font-size:12.5px;">Remove PIN</button>` : ''}
            </div>
          </div>

          <label style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; background:var(--card-subtle); border:1px solid var(--card-border); border-radius:var(--radius-sm); cursor:pointer; margin:0;">
            <div>
              <strong style="font-size:13.5px;">Require Screen Lock When Re-Opening Web App</strong>
              <div style="font-size:12px; color:var(--mu);">Automatically asks for Face ID, Fingerprint, or PIN every time the installed app opens.</div>
            </div>
            <input type="checkbox" id="auto-lock-toggle" style="width:22px; height:22px; accent-color:var(--primary); flex-shrink:0;" ${ws.auto_lock_app !== false ? 'checked' : ''}>
          </label>

          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding:10px 12px; background:var(--card-subtle); border:1px solid var(--card-border); border-radius:var(--radius-sm);">
            <div>
              <strong style="font-size:13.5px;">Install as Phone Web App (PWA)</strong>
              <div style="font-size:12px; color:var(--mu);">
                ${pwaManager.isStandalone() ? 'Running in Standalone Installed Web App mode.' : 'Install to Home Screen for full-screen mobile launch & screen lock.'}
              </div>
            </div>
            ${!pwaManager.isStandalone() ? `
              <button class="btn btn-secondary" id="btn-settings-install" type="button" style="font-size:12.5px;">
                📲 Install Web App
              </button>
            ` : `<span class="badge badge-cloud">✓ Installed</span>`}
          </div>
        </div>
      </div>

      ${!isCollector ? `
      <!-- EXCEL SPREADSHEET BACKUPS SECTION -->
      <div class="card" style="border-left: 4px solid var(--success);">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">📊 Excel & Spreadsheet Backups</h2>
            <p style="font-size: 13px; color: var(--mu); margin-top: 2px;">
              Export full customer directories, loan schedules, collections & passbook ledger.
            </p>
          </div>
          <span class="badge badge-cloud">Multi-sheet .XLS</span>
        </div>

        <div style="margin-top: 12px; display: flex; flex-direction: column; gap: 10px;">
          <button class="btn btn-primary" id="btn-dl-excel" type="button" style="font-size: 15px; padding: 12px;">
            📥 Download Complete Multi-Sheet Excel Workbook (.xls)
          </button>
          <p style="font-size: 12px; color: var(--mu); margin-top: -4px;">
            Includes 4 separate formatted sheets: <b>Customers</b>, <b>Loans</b>, <b>Payment Collections</b>, and <b>Ledger Summary</b>.
          </p>

          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 6px;">
            <button class="btn btn-secondary" id="btn-dl-csv-cust" type="button" style="font-size: 13px;">
              📄 Customers CSV
            </button>
            <button class="btn btn-secondary" id="btn-dl-csv-loans" type="button" style="font-size: 13px;">
              📄 Loans CSV
            </button>
            <button class="btn btn-secondary" id="btn-dl-csv-payments" type="button" style="font-size: 13px;">
              📄 Payments CSV
            </button>
            <button class="btn btn-secondary" id="btn-dl-json" type="button" style="font-size: 13px;">
              📦 Full JSON Backup
            </button>
          </div>
        </div>
      </div>

      <!-- CLOUD BACKUP & SUPABASE SYNC SECTION -->
      <div class="card" style="border-left: 4px solid var(--primary);">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">☁️ Cloud Backup & Supabase Sync</h2>
            <p style="font-size: 13px; color: var(--mu); margin-top: 2px;">
              Safeguard your records with instant cloud backups and multi-device access.
            </p>
          </div>
          <span class="badge ${ws.last_cloud_backup ? 'badge-cloud' : 'badge-local'}">
            ${ws.last_cloud_backup ? 'Cloud Saved: ' + formatDate(ws.last_cloud_backup) : 'No Cloud Backup Yet'}
          </span>
        </div>

        <div style="display: flex; gap: 10px; margin-top: 12px; flex-wrap: wrap;">
          <button class="btn btn-primary" id="btn-cloud-backup-now" type="button" style="flex: 1;">
            ☁️ Backup Workspace to Cloud Now
          </button>
          <button class="btn btn-secondary" id="btn-cloud-restore-now" type="button" style="flex: 1;">
            📥 Restore Workspace from Cloud
          </button>
        </div>

        <div style="margin-top: 16px; padding-top: 14px; border-top: 1px dashed var(--card-border);">
          <details>
            <summary style="font-size: 13px; font-weight: 600; color: var(--mu); cursor: pointer;">
              ⚙️ Supabase Credentials & Connection Settings
            </summary>
            <div style="margin-top: 12px; display: flex; flex-direction: column; gap: 12px;">
              <div class="form-field">
                <label for="cfg-sb-url">Supabase Project URL</label>
                <input id="cfg-sb-url" placeholder="https://yourproject.supabase.co" value="${esc(cloudCfg.url)}">
              </div>

              <div class="form-field">
                <label for="cfg-sb-key">Supabase Public Anon Key</label>
                <input id="cfg-sb-key" type="password" placeholder="sb_publishable_..." value="${esc(cloudCfg.key)}">
              </div>

              <button class="btn btn-secondary" id="btn-save-cloud-keys" type="button" style="margin-top: 10px;">
                Save Cloud Configuration
              </button>
            </div>
          </details>
        </div>
      </div>
      ` : ''}

      <!-- Account & License -->
      <div class="card">
        <div class="card-title-row">
          <div>
            <h2 class="card-title">👤 Account & Session</h2>
          </div>
          <span class="role-badge ${isCollector ? 'collector' : 'owner'}">
            ${isCollector ? '🧑‍💼 Field Collector' : '👔 Business Admin'}
          </span>
        </div>

        <p style="font-size: 13px; color: var(--tx);">
          Logged in as: <b>${esc(curUser?.name || '')}</b> (${esc(curUser?.email)})
        </p>
        ${isCollector ? `
          <div style="margin-top:8px; font-size:12px; color:var(--mu);">
            Workspace: <b>${esc(ws.name)}</b> · Area Scope: <b>${esc(perms.assigned_area || 'All Routes')}</b>
          </div>
        ` : ''}

        <div style="display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap;">
          <button class="btn btn-secondary" id="btn-logout" type="button" style="flex: 1 1 150px;">
            🚪 Sign Out
          </button>
          ${!isCollector ? `
            <button class="btn btn-danger" id="btn-clear-cache" type="button" style="flex: 1 1 150px;">
              🧹 Clear Cache & Reset App
            </button>
          ` : ''}
        </div>
      </div>

      ${!isCollector ? (() => {
        const wsLogs = auditLog.getLogs(ws.id).slice(0, 12);
        return `
          <div class="card">
            <div class="card-title-row">
              <h2 class="card-title">🛡️ Workspace Security & Audit Trail</h2>
              <span class="badge badge-local">Immutable</span>
            </div>
            ${wsLogs.length > 0 ? `
              <div class="ledger-table-wrap">
                <table class="ledger-table">
                  <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead>
                  <tbody>
                    ${wsLogs.map(l => `
                      <tr>
                        <td>${new Date(l.created_at).toLocaleString('en-IN', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}</td>
                        <td>${esc(l.actor_email || l.actor_id)}</td>
                        <td><b>${esc(l.action)}</b></td>
                        <td><code>${esc(l.target_id || '-')}</code></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            ` : '<p style="font-size:12.5px; color:var(--mu);">Security events (logins, invites, payments, undos) appear here automatically.</p>'}
          </div>
        `;
      })() : ''}
    `;

    // Encrypted Officer Invite Generator
    document.getElementById('btn-create-invite')?.addEventListener('click', async () => {
      if (!curUser) return;
      const officerName = (document.getElementById('inv-c-name') as HTMLInputElement).value.trim();
      const staffCode = (document.getElementById('inv-c-code') as HTMLInputElement).value.trim();
      const passcode = (document.getElementById('inv-c-passcode') as HTMLInputElement).value.trim();
      const assigned_area = (document.getElementById('inv-c-area') as HTMLInputElement).value.trim();
      const can_add_customer = (document.getElementById('inv-c-add') as HTMLInputElement).checked;
      const can_view_ledger = (document.getElementById('inv-c-ledger') as HTMLInputElement).checked;

      const res = await inviteManager.createInvite(curUser, ws, officerName, staffCode, passcode, {
        can_collect: true,
        can_add_customer,
        can_view_ledger,
        can_delete: false,
        assigned_area: assigned_area || undefined,
      });

      if (!res.success || !res.shareUrl) {
        toast(res.error || 'Could not generate invite link', 'error');
        return;
      }

      const box = document.getElementById('invite-result-box');
      if (box) {
        box.style.display = 'block';
        box.innerHTML = `
          <div><b>✓ Encrypted Invite Created for ${esc(officerName)} (${esc(res.invite?.staff_code || staffCode)})</b></div>
          <div style="margin:4px 0;">Invite Passcode (share separately): <code>${esc(passcode)}</code></div>
          <input readonly value="${esc(res.shareUrl)}" style="font-size:11px; margin:6px 0;" onclick="this.select()">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-primary" id="btn-copy-inv-url" type="button" style="font-size:12px;">📋 Copy Link</button>
            <button class="btn btn-secondary" id="btn-wa-inv-url" type="button" style="font-size:12px;">💬 Send on WhatsApp</button>
          </div>
        `;
        document.getElementById('btn-copy-inv-url')?.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(res.shareUrl!); toast('Invite Link copied!', 'success'); } catch {}
        });
        document.getElementById('btn-wa-inv-url')?.addEventListener('click', () => {
          const msg = `Activate your Collection Officer account for ${ws.name}.\nOfficer ID: ${res.invite?.staff_code}\nInvite Passcode: ${passcode}\nOpen Link:\n${res.shareUrl}`;
          window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
        });
      }
      toast('Encrypted Officer Invite Link ready!', 'success');
    });

    // Staff Management Events (Business Admin)
    document.getElementById('btn-add-staff')?.addEventListener('click', async () => {
      if (!curUser) return;
      const name = (document.getElementById('st-name') as HTMLInputElement).value.trim();
      const customCode = (document.getElementById('st-code') as HTMLInputElement)?.value.trim();
      const phone = (document.getElementById('st-phone') as HTMLInputElement).value.trim();
      const email = (document.getElementById('st-email') as HTMLInputElement).value.trim();
      const pass = (document.getElementById('st-pass') as HTMLInputElement).value;
      const assigned_area = (document.getElementById('st-area') as HTMLInputElement).value.trim();
      const can_add_customer = (document.getElementById('st-perm-add') as HTMLInputElement).checked;
      const can_view_ledger = (document.getElementById('st-perm-ledger') as HTMLInputElement).checked;

      const res = await userManager.createStaffCollector(curUser, ws, name, email, phone, pass, {
        can_collect: true,
        can_add_customer,
        can_view_ledger,
        can_delete: false,
        assigned_area: assigned_area || undefined,
      }, customCode || undefined);

      if (!res.success) {
        toast(res.error || 'Could not create officer', 'error');
        return;
      }
      toast(`Collection Officer ${name} (${res.user?.staff_code}) created!`, 'success');
      setTimeout(() => location.reload(), 400);
    });

    const buildOfficerShareUrl = (uid: string) => {
      const st = userManager.getUsers().find(u => u.id === uid && u.workspace_id === ws.id);
      const base = location.origin + location.pathname.replace(/[^/]*$/, 'officer.html');
      const idParam = encodeURIComponent(st?.staff_code || st?.email || '');
      const bizParam = encodeURIComponent(ws.name);
      // Avoid putting workspace customer/loan data into URLs when live Supabase is active
      if (getSupabase()) {
        return { st, url: `${base}?id=${idParam}&biz=${bizParam}` };
      }
      const token = cloudSync.exportSyncBundle(ws.id);
      return { st, url: `${base}?id=${idParam}&biz=${bizParam}&sync=${encodeURIComponent(token)}` };
    };

    document.querySelectorAll<HTMLButtonElement>('[data-share-officer]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.shareOfficer;
        if (!uid) return;
        const { st, url } = buildOfficerShareUrl(uid);
        try {
          await navigator.clipboard.writeText(url);
          toast(`Officer Link copied for ${st?.name || 'Officer'} (ID: ${st?.staff_code || st?.email})!`, 'success');
        } catch {
          prompt('Copy & share this Officer Portal link:', url);
        }
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-wa-officer]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.waOfficer;
        if (!uid) return;
        const { st, url } = buildOfficerShareUrl(uid);
        const msg = `Hello ${st?.name || 'Officer'}, open your Field Collection Officer Portal for ${ws.name}.\nOfficer ID: ${st?.staff_code || st?.email}\nPortal Link:\n${url}`;
        const phoneDigits = (st?.phone || '').replace(/\D/g, '').slice(-10);
        const waBase = phoneDigits.length >= 10 ? `https://wa.me/91${phoneDigits}?text=` : 'https://wa.me/?text=';
        window.open(waBase + encodeURIComponent(msg), '_blank', 'noopener');
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-toggle-staff]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.toggleStaff;
        const st = userManager.getUsers().find(u => u.id === uid && u.workspace_id === ws.id);
        if (!st) return;
        if (st.status === 'approved') userManager.rejectUser(st.id);
        else userManager.approveUser(st.id, curUser?.id);
        toast(`Collector ${st.name} updated.`, 'info');
        setTimeout(() => location.reload(), 300);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-del-staff]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.delStaff;
        if (!uid || !confirm('Remove this field collector account permanently?')) return;
        userManager.deleteUser(uid);
        toast('Collector removed.', 'info');
        setTimeout(() => location.reload(), 300);
      });
    });

    // Mobile Sync Link Builder
    const buildSyncUrl = () => {
      const token = cloudSync.exportSyncBundle(ws.id);
      const base = location.origin + location.pathname.replace(/[^/]*$/, 'index.html');
      return `${base}?sync=${encodeURIComponent(token)}`;
    };

    document.getElementById('btn-copy-mobile-sync')?.addEventListener('click', async () => {
      const url = buildSyncUrl();
      const preview = document.getElementById('mobile-sync-url-preview') as HTMLInputElement | null;
      if (preview) {
        preview.style.display = 'block';
        preview.value = url;
      }
      try {
        await navigator.clipboard.writeText(url);
        toast('Mobile Sync Link copied! Open it on your phone to sign in.', 'success');
      } catch {
        toast('Sync link generated below — copy and open on your phone.', 'info');
      }
    });

    document.getElementById('btn-share-mobile-sync')?.addEventListener('click', async () => {
      const url = buildSyncUrl();
      if (navigator.share) {
        try {
          await navigator.share({ title: `${ws.name} — Mobile Login Sync`, text: 'Open this link on your phone to sync your workspace login.', url });
        } catch { /* cancelled */ }
      } else {
        window.open(`https://wa.me/?text=${encodeURIComponent(`Open ${ws.name} on mobile:\n${url}`)}`, '_blank', 'noopener');
      }
    });

    // Biometric & PIN Security Events
    document.getElementById('btn-bio-enroll')?.addEventListener('click', async () => {
      if (!curUser) return;
      const res = await biometricAuth.enroll(curUser);
      if (res.success) {
        toast('Face ID / Fingerprint enrolled on this device!', 'success');
        setTimeout(() => location.reload(), 400);
      } else {
        toast(res.error || 'Biometric enrollment failed.', 'error');
      }
    });

    document.getElementById('btn-bio-remove')?.addEventListener('click', () => {
      if (!curUser) return;
      biometricAuth.removeEnrollment(curUser.email);
      toast('Biometric unlock disabled on this device.', 'info');
      setTimeout(() => location.reload(), 300);
    });

    document.getElementById('btn-save-pin')?.addEventListener('click', async () => {
      if (!curUser) return;
      const pin = (document.getElementById('sec-pin-input') as HTMLInputElement).value.trim();
      if (!/^\d{4,6}$/.test(pin)) {
        toast('Please enter a 4 to 6 digit numeric PIN.', 'error');
        return;
      }
      const ok = await biometricAuth.setPin(curUser.id, pin);
      if (!ok) {
        toast('Could not save PIN. Use 4 to 6 numeric digits.', 'error');
        return;
      }
      toast('Quick App PIN saved!', 'success');
      setTimeout(() => location.reload(), 400);
    });

    document.getElementById('auto-lock-toggle')?.addEventListener('change', e => {
      ws.auto_lock_app = (e.target as HTMLInputElement).checked;
      db.saveWorkspace(ws);
      db.setCurrentWorkspace(ws);
      toast(ws.auto_lock_app ? 'Auto Screen Lock enabled on app launch' : 'Auto Screen Lock paused', 'info');
    });

    document.getElementById('btn-settings-install')?.addEventListener('click', async () => {
      const out = await pwaManager.promptInstall();
      if (out === 'accepted') toast('Installing Web App to home screen...', 'success');
      else toast('Tap browser menu (⋮ or Share) → Add to Home Screen to install.', 'info');
    });

    document.getElementById('btn-lock-now')?.addEventListener('click', () => {
      biometricAuth.lockApp();
      if (curUser) showAppLockOverlay(curUser);
    });

    document.getElementById('btn-remove-pin')?.addEventListener('click', () => {
      if (!curUser) return;
      biometricAuth.removePin(curUser.id);
      toast('App PIN removed.', 'info');
      setTimeout(() => location.reload(), 300);
    });

    // Save workspace name
    document.getElementById('btn-save-name')?.addEventListener('click', () => {
      const val = (document.getElementById('ws-name-input') as HTMLInputElement).value.trim();
      if (!val) { toast('Please enter a business name', 'error'); return; }
      ws.name = val;
      db.saveWorkspace(ws);
      db.setCurrentWorkspace(ws);
      toast('Workspace name updated!', 'success');
      setTimeout(() => location.reload(), 400);
    });

    // Toggle daily / weekly (require at least one active)
    document.getElementById('daily-toggle')?.addEventListener('change', e => {
      const el = e.target as HTMLInputElement;
      if (!el.checked && !ws.weekly_on) {
        el.checked = true;
        toast('At least one collection frequency (Daily or Weekly) must stay enabled.', 'error');
        return;
      }
      ws.daily_on = el.checked;
      db.saveWorkspace(ws);
      db.setCurrentWorkspace(ws);
      toast('Daily collection mode updated', 'success');
    });

    document.getElementById('weekly-toggle')?.addEventListener('change', e => {
      const el = e.target as HTMLInputElement;
      if (!el.checked && !ws.daily_on) {
        el.checked = true;
        toast('At least one collection frequency (Daily or Weekly) must stay enabled.', 'error');
        return;
      }
      ws.weekly_on = el.checked;
      db.saveWorkspace(ws);
      db.setCurrentWorkspace(ws);
      toast('Weekly collection mode updated', 'success');
    });

    // Save Collection & Loan Defaults
    document.getElementById('btn-save-defaults')?.addEventListener('click', () => {
      ws.default_pay_mode = ((document.getElementById('def-pay-mode') as HTMLSelectElement)?.value as PaymentMode) || 'cash';
      ws.risk_threshold = Math.max(1, Number((document.getElementById('def-risk-thresh') as HTMLInputElement)?.value || 3));
      ws.default_loan_mode = ((document.getElementById('def-loan-mode') as HTMLSelectElement)?.value as 'daily' | 'weekly') || 'daily';
      ws.default_int_type = ((document.getElementById('def-int-type') as HTMLSelectElement)?.value as 'pct' | 'amt') || 'pct';
      ws.default_int_val = Math.max(0, Number((document.getElementById('def-int-val') as HTMLInputElement)?.value ?? 10));
      ws.default_installments = Math.max(1, Number((document.getElementById('def-inst-n') as HTMLInputElement)?.value || 50));
      ws.round_installment = !!(document.getElementById('def-round-inst') as HTMLInputElement)?.checked;
      db.saveWorkspace(ws);
      db.setCurrentWorkspace(ws);
      toast('Collection & Loan defaults saved!', 'success');
    });

    // Download Multi-Sheet Excel (.xls)
    document.getElementById('btn-dl-excel')?.addEventListener('click', () => {
      toast('Generating Excel Workbook with all sheets...', 'info');
      const xml = generateExcelWorkbook(ws.name, customers, loans, payments, rows);
      downloadExcelFile(`${ws.name.replace(/\s+/g, '_')}_Backup_${stamp()}.xls`, xml);
      toast('Excel Workbook downloaded successfully!', 'success');
    });

    // Download CSVs
    document.getElementById('btn-dl-csv-cust')?.addEventListener('click', () => {
      if (!customers.length) { toast('No customers to export yet', 'info'); return; }
      saveCsv(`customers_${stamp()}.csv`, csv(customers));
      toast('Customers CSV exported', 'success');
    });

    document.getElementById('btn-dl-csv-loans')?.addEventListener('click', () => {
      if (!loans.length) { toast('No loans to export yet', 'info'); return; }
      saveCsv(`loans_${stamp()}.csv`, csv(loans));
      toast('Loans CSV exported', 'success');
    });

    document.getElementById('btn-dl-csv-payments')?.addEventListener('click', () => {
      if (!payments.length) { toast('No payment records to export yet', 'info'); return; }
      saveCsv(`payments_${stamp()}.csv`, csv(payments));
      toast('Payments CSV exported', 'success');
    });

    // Download JSON
    document.getElementById('btn-dl-json')?.addEventListener('click', () => {
      const dump = {
        workspace: ws,
        customers,
        loans,
        payments,
        plan_days: db.getPlanDays(ws.id),
      };
      saveJson(`${ws.name.replace(/\s+/g, '_')}_backup_${stamp()}.json`, JSON.stringify(dump, null, 2));
      toast('Full JSON backup downloaded', 'success');
    });

    // Cloud Backup Now
    document.getElementById('btn-cloud-backup-now')?.addEventListener('click', async () => {
      toast('Starting cloud backup to Supabase...', 'info');
      const res = await backupWorkspaceToCloud();
      if (res.success) {
        toast(res.message, 'success');
        setTimeout(() => location.reload(), 600);
      } else {
        toast(res.message, 'error');
      }
    });

    // Cloud Restore Now
    document.getElementById('btn-cloud-restore-now')?.addEventListener('click', async () => {
      if (confirm('Restore workspace records from Supabase Cloud? This will sync cloud data into your workspace.')) {
        toast('Restoring from cloud...', 'info');
        const res = await restoreWorkspaceFromCloud();
        if (res.success) {
          toast(res.message, 'success');
          setTimeout(() => location.reload(), 600);
        } else {
          toast(res.message, 'error');
        }
      }
    });

    // Save Cloud Keys
    document.getElementById('btn-save-cloud-keys')?.addEventListener('click', () => {
      const url = (document.getElementById('cfg-sb-url') as HTMLInputElement).value.trim();
      const key = (document.getElementById('cfg-sb-key') as HTMLInputElement).value.trim();
      setStoredCloudConfig(url, key);
      toast('Cloud configuration saved!', 'success');
    });

    // Sign Out
    document.getElementById('btn-logout')?.addEventListener('click', async () => {
      authSession.endSession();
      const client = getSupabase();
      if (client) { try { await client.auth.signOut(); } catch {} }
      toast('Signed out successfully', 'info');
      setTimeout(() => location.href = 'index.html', 300);
    });

    // Clear Browser Cache & Reset App
    document.getElementById('btn-clear-cache')?.addEventListener('click', () => {
      if (confirm('Clear all cached local sessions, tenants, and offline data from this browser?')) {
        clearAllBrowserData(true);
      }
    });
  } catch (err: any) {
    console.error('Settings render error:', err);
    toast('Error loading settings: ' + (err.message || 'Error'), 'error');
  }
})();
