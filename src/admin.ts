import {
  initTheme,
  toggleTheme,
  userManager,
  adminSession,
  auditLog,
  localAdminVault,
  cloudSync,
  getStoredCloudConfig,
  setStoredCloudConfig,
  isCloudEnabled,
  getSupabase,
  db,
  toast,
  esc,
  formatDate,
  money,
  clearAllBrowserData,
  generateExcelWorkbook,
  downloadExcelFile,
} from './core';

initTheme();

let inspectedWsId: string | null = null;
let cloudHealthState: { checked: boolean; configured: boolean; reachable: boolean; url: string; reason?: string } = {
  checked: false,
  configured: isCloudEnabled(),
  reachable: false,
  url: getStoredCloudConfig().url,
};

const buildStatusBanner = () => {
  if (!cloudHealthState.checked) return '';
  if (!cloudHealthState.configured) {
    return `<div style="margin-bottom:14px; padding:9px 12px; border-radius:var(--radius-sm); background:var(--primary-light); border:1px solid var(--primary-border); color:var(--primary-text); font-size:12px;">Local PBKDF2 Admin Mode · Connect Supabase below for multi-device cloud sync.</div>`;
  }
  return cloudHealthState.reachable
    ? `<div style="margin-bottom:14px; padding:9px 12px; border-radius:var(--radius-sm); background:var(--success-light); border:1px solid var(--success-border); color:var(--success-text); font-size:12px;">✓ Live Cloud Auth Connected (${esc(cloudHealthState.url)})</div>`
    : `<div style="margin-bottom:14px; padding:10px 12px; border-radius:var(--radius-sm); background:var(--warning-light); border:1px solid var(--warning-border); color:var(--warning-text); font-size:12px;"><b>Cloud Host Unreachable:</b> ${esc(cloudHealthState.url)} (${esc(cloudHealthState.reason || 'DNS/Network failure')}). Using Local PBKDF2 Admin Vault mode until a live Supabase URL is connected.</div>`;
};

const renderAdminPortal = () => {
  const app = document.getElementById('app');
  if (!app) return;

  const admSess = adminSession.getAdminSession();
  const isSuperAdmin = !!(admSess && admSess.role === 'admin');
  const cloudOfflineOrDisabled = !isCloudEnabled() || (cloudHealthState.checked && !cloudHealthState.reachable);
  const needsLocalSetup = cloudOfflineOrDisabled && !localAdminVault.get();

  // 1. Strictly Private Platform Administration Gate (Server JWT or Local PBKDF2 Vault — zero hardcoded secrets)
  if (!isSuperAdmin) {
    const statusBanner = buildStatusBanner();

    app.innerHTML = `
      <div style="max-width: 440px; margin: 40px auto 0; padding: 0 4px;">
        <div class="saas-auth-card card-tint-primary">
          <div class="saas-auth-header">
            <div style="width: 48px; height: 48px; border-radius: 14px; background: var(--primary); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 22px; margin: 0 auto 12px;">
              🛡️
            </div>
            <h2 class="saas-auth-title" id="adm-gate-title">${needsLocalSetup ? 'Initialize Platform Admin' : 'Platform Administration'}</h2>
            <p class="saas-auth-subtitle" id="adm-gate-sub">
              ${needsLocalSetup
                ? 'First-run security setup: create your local Administrator credentials (salted PBKDF2) or connect a live Supabase project below.'
                : 'Authorized console for tenant rental licensing, provisioning, and security oversight.'}
            </p>
          </div>

          <div id="adm-cloud-status">${statusBanner}</div>

          <form id="admin-login-form" onsubmit="return false;">
            <div class="form-field">
              <label for="adm-email">Administrator Email</label>
              <input id="adm-email" type="email" placeholder="admin@platform.com" required autofocus autocomplete="username">
            </div>

            <div class="form-field">
              <label for="adm-pass" id="adm-pass-label">${needsLocalSetup ? 'Create Master Password (min 6 chars)' : 'Master Password'}</label>
              <input id="adm-pass" type="password" placeholder="••••••••" required autocomplete="${needsLocalSetup ? 'new-password' : 'current-password'}">
            </div>

            <button class="btn btn-primary btn-block" id="btn-admin-login" type="submit" style="margin-top: 8px; padding: 12px;">
              ${needsLocalSetup ? 'Create Admin & Enter Console' : 'Sign In to Admin Console'}
            </button>
          </form>

          <details style="margin-top: 16px; padding-top: 12px; border-top: 1px dashed var(--card-border);">
            <summary style="font-size: 12px; font-weight: 600; color: var(--mu); cursor: pointer;">
              Cloud Connection & ID Reset Options
            </summary>
            <div style="margin-top: 10px; display: grid; gap: 8px;">
              <input id="gate-sb-url" placeholder="https://yourproject.supabase.co" value="${esc(getStoredCloudConfig().url)}">
              <input id="gate-sb-key" type="password" placeholder="Supabase Public Anon Key" value="${esc(getStoredCloudConfig().key)}">
              <button class="btn btn-secondary" id="btn-gate-save-sb" type="button" style="font-size: 12px;">Save & Test Supabase Connection</button>
              <button class="btn btn-danger" id="btn-gate-wipe-all" type="button" style="font-size: 12px;">Erase All Local Browser IDs & Re-Initialize</button>
            </div>
          </details>
        </div>
      </div>
    `;

    document.getElementById('btn-gate-save-sb')?.addEventListener('click', async () => {
      const url = (document.getElementById('gate-sb-url') as HTMLInputElement).value.trim();
      const key = (document.getElementById('gate-sb-key') as HTMLInputElement).value.trim();
      setStoredCloudConfig(url, key);
      const h = await cloudSync.checkHealth();
      cloudHealthState = { checked: true, ...h };
      toast(h.reachable ? 'Connected to live Supabase!' : `Saved, but host unreachable (${h.reason || 'check URL'})`, h.reachable ? 'success' : 'error');
      renderAdminPortal();
    });

    document.getElementById('btn-gate-wipe-all')?.addEventListener('click', () => {
      if (confirm('Erase ALL local client IDs, workspaces, lockouts, and saved admin vault in this browser?')) {
        clearAllBrowserData(false);
        toast('All local browser IDs erased. Set your fresh Admin credentials now.', 'info');
        renderAdminPortal();
      }
    });

    const handleAdminLogin = async () => {
      const email = (document.getElementById('adm-email') as HTMLInputElement).value.trim().toLowerCase();
      const pass = (document.getElementById('adm-pass') as HTMLInputElement).value;

      if (!email || !pass) {
        toast('Please enter administrator email and password', 'error');
        return;
      }

      const isOfflineFallback = !isCloudEnabled() || (cloudHealthState.checked && !cloudHealthState.reachable);
      const localSetupActive = isOfflineFallback && !localAdminVault.get();
      if (localSetupActive) {
        if (pass.length < 6) {
          toast('Administrator password must be at least 6 characters.', 'error');
          return;
        }
        await localAdminVault.setup(email, pass);
        adminSession.startAdminSession(email, 'user_local_admin');
        toast('Platform Admin vault initialized with salted PBKDF2!', 'success');
        renderAdminPortal();
        return;
      }

      const res = await userManager.authenticateSuperAdmin(email, pass);
      if (res.ok) {
        toast('Authenticated to Platform Administration', 'success');
        renderAdminPortal();
      } else {
        toast(res.error || 'Invalid administrator credentials.', 'error');
      }
    };

    document.getElementById('admin-login-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleAdminLogin();
    });
    return;
  }

  // 2. Authenticated Platform Administration Console
  const users = userManager.getUsers();
  const clientUsers = users.filter(u => u.role !== 'admin');
  const workspaces = db.getWorkspaces();
  const pendingClients = clientUsers.filter(u => u.status === 'pending');
  const activeTenants = clientUsers.filter(u => u.status === 'approved');

  // Aggregate platform KPIs across all tenant workspaces
  let totalPlatformCustomers = 0;
  let totalPlatformLoans = 0;
  let totalPlatformPortfolio = 0;
  let totalPlatformCollections = 0;

  workspaces.forEach(ws => {
    const custs = db.getCustomers(ws.id);
    const loans = db.getLoans(ws.id);
    const payments = db.getPayments(ws.id);
    totalPlatformCustomers += custs.length;
    totalPlatformLoans += loans.length;
    totalPlatformPortfolio += loans.reduce((s, l) => s + Number(l.total), 0);
    totalPlatformCollections += payments.reduce((s, p) => s + Number(p.amount), 0);
  });

  // Optional In-Page Tenant Inspector view (keeps Admin strictly isolated from client dashboard!)
  const inspectedWs = inspectedWsId ? workspaces.find(w => w.id === inspectedWsId) : null;
  let inspectorHtml = '';
  if (inspectedWs) {
    const tCusts = db.getCustomers(inspectedWs.id);
    const tLoans = db.getLoans(inspectedWs.id);
    const tPayments = db.getPayments(inspectedWs.id);
    const tPort = tLoans.reduce((s, l) => s + Number(l.total), 0);
    const tColl = tPayments.reduce((s, p) => s + Number(p.amount), 0);
    const custMap = new Map(tCusts.map(c => [c.id, c]));

    inspectorHtml = `
      <div class="card" style="border: 2px solid var(--primary); margin-bottom: 18px;">
        <div class="card-title-row">
          <div>
            <span class="sub-label" style="color: var(--primary);">Read-Only Tenant Audit</span>
            <h2 class="card-title">🏢 ${esc(inspectedWs.name)}</h2>
            <p style="font-size: 12px; color: var(--mu); margin-top: 2px;">
              Owner: <b>${esc(inspectedWs.owner_email)}</b> · Created ${formatDate(inspectedWs.created_at)}
            </p>
          </div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap;">
            <button class="btn btn-secondary" id="btn-export-tenant-xls" type="button" style="font-size: 12px; padding: 7px 12px;">
              📊 Export Tenant Excel
            </button>
            <button class="btn btn-outline" id="btn-close-inspector" type="button" style="font-size: 12px; padding: 7px 12px;">
              ✕ Close Audit
            </button>
          </div>
        </div>

        <div class="stats-grid" style="margin-top: 12px;">
          <div class="stat-box">
            <span class="stat-label">Borrowers</span>
            <span class="stat-val">${tCusts.length}</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Loans Issued</span>
            <span class="stat-val">${tLoans.length}</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Total Portfolio</span>
            <span class="stat-val">${money(tPort)}</span>
          </div>
          <div class="stat-box stat-success">
            <span class="stat-label">Collected</span>
            <span class="stat-val c-success">${money(tColl)}</span>
          </div>
        </div>

        ${tLoans.length > 0 ? `
          <div class="ledger-table-wrap">
            <table class="ledger-table">
              <thead>
                <tr>
                  <th>Borrower</th>
                  <th>Phone</th>
                  <th>Mode</th>
                  <th class="text-right">Principal</th>
                  <th class="text-right">Total Due</th>
                  <th>Start Date</th>
                </tr>
              </thead>
              <tbody>
                ${tLoans.slice(0, 20).map(l => {
                  const c = custMap.get(l.customer_id);
                  return `
                    <tr>
                      <td><b>${esc(c?.name || 'Customer')}</b></td>
                      <td>${esc(c?.phone || '-')}</td>
                      <td><span class="tag tag-mode">${l.mode}</span></td>
                      <td class="text-right">${money(l.principal)}</td>
                      <td class="text-right"><b>${money(l.total)}</b></td>
                      <td>${formatDate(l.start_date)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <div style="text-align: center; padding: 20px; color: var(--mu); font-size: 13px;">
            Clean slate workspace — zero borrowers or loans created yet.
          </div>
        `}
      </div>
    `;
  }

  app.innerHTML = `
    <!-- Top Admin Header -->
    <header class="enterprise-navbar">
      <div class="enterprise-logo-wrap">
        <div class="enterprise-logo-icon">🛡️</div>
        <div>
          <div class="enterprise-brand-title">Platform Administration</div>
          <div class="enterprise-brand-subtitle">${esc(admSess?.email || 'Administrator')}</div>
        </div>
      </div>
      <div class="enterprise-nav-actions">
        <button class="theme-btn" id="btn-admin-theme" title="Toggle Theme" type="button">
          ${document.documentElement.getAttribute('data-theme') === 'light' ? '🌙' : '☀️'}
        </button>
        <button class="btn btn-secondary" id="btn-admin-signout" type="button" style="font-size: 12.5px; padding: 7px 14px;">
          Sign Out
        </button>
      </div>
    </header>

    <!-- Platform KPI Stats -->
    <div class="stats-grid">
      <div class="stat-box stat-warning">
        <span class="stat-label">Pending Approvals</span>
        <span class="stat-val c-warning">${pendingClients.length}</span>
        <span class="stat-sub">awaiting license review</span>
      </div>

      <div class="stat-box stat-success">
        <span class="stat-label">Rented Workspaces</span>
        <span class="stat-val c-success">${workspaces.length}</span>
        <span class="stat-sub">${activeTenants.length} active owners</span>
      </div>

      <div class="stat-box">
        <span class="stat-label">Platform Borrowers</span>
        <span class="stat-val">${totalPlatformCustomers}</span>
        <span class="stat-sub">${totalPlatformLoans} total loans</span>
      </div>

      <div class="stat-box stat-success">
        <span class="stat-label">Managed Portfolio</span>
        <span class="stat-val c-success">${money(totalPlatformPortfolio)}</span>
        <span class="stat-sub">${money(totalPlatformCollections)} collected</span>
      </div>
    </div>

    ${inspectorHtml}

    <!-- 1. PENDING RENTAL APPROVALS SECTION -->
    <div class="card ${pendingClients.length > 0 ? 'card-tint-warning' : ''}">
      <div class="card-title-row">
        <div>
          <h2 class="card-title">
            <span>Pending Access Requests</span>
            <span class="badge ${pendingClients.length > 0 ? 'badge-local' : 'badge-cloud'}">${pendingClients.length} Pending</span>
          </h2>
          <p style="font-size: 12.5px; color: var(--mu); margin-top: 2px;">
            New registrations cannot access or launch a workspace until approved.
          </p>
        </div>
      </div>

      <div id="pending-clients-list">
        ${pendingClients.length > 0 ? pendingClients.map(u => `
          <div class="collect-card card-tint-warning">
            <div style="display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px;">
              <div style="min-width: 220px; flex: 1;">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <b style="font-size: 15px; color: var(--tx);">${esc(u.name || 'Client')}</b>
                  <span class="badge badge-local">Pending</span>
                </div>
                <div style="font-size: 13px; color: var(--tx-secondary); margin-top: 4px;">
                  Business: <b style="color:var(--primary);">${esc(u.business_name || 'Micro Finance')}</b>
                </div>
                <div style="font-size: 12px; color: var(--mu); margin-top: 3px;">
                  ${esc(u.email)} ${u.phone ? `· ${esc(u.phone)}` : ''} · ${formatDate(u.created_at)}
                </div>
              </div>
              <div style="display: flex; gap: 8px; flex-wrap: wrap; flex: 1 1 220px; justify-content: flex-end;">
                <button class="btn btn-primary" data-approve="${u.id}" type="button" style="flex: 1 1 150px; font-size: 12.5px;">
                  ✓ Approve & Provision
                </button>
                <button class="btn btn-danger" data-reject="${u.id}" type="button" style="flex: 0 1 90px; font-size: 12.5px;">
                  ✕ Reject
                </button>
              </div>
            </div>
          </div>
        `).join('') : `
          <div style="text-align: center; padding: 24px; color: var(--mu); font-size: 13px;">
            No pending requests. All registered business requests have been processed.
          </div>
        `}
      </div>
    </div>

    <!-- 2. ACTIVE TENANT WORKSPACES -->
    <div class="card">
      <div class="card-title-row">
        <div>
          <h2 class="card-title">Tenant Workspaces (${workspaces.length})</h2>
          <p style="font-size: 12.5px; color: var(--mu); margin-top: 2px;">
            Manage active businesses, audit portfolio health, or suspend overdue rentals.
          </p>
        </div>
      </div>

      ${workspaces.length > 0 ? workspaces.map(ws => {
        const custs = db.getCustomers(ws.id);
        const loans = db.getLoans(ws.id);
        const totalPort = loans.reduce((s, l) => s + Number(l.total), 0);
        const ownerUser = clientUsers.find(u => u.id === ws.owner_id || u.email.toLowerCase() === ws.owner_email.toLowerCase());
        const isSuspended = ownerUser?.status === 'rejected';

        return `
          <div class="collect-card ${isSuspended ? 'card-tint-risk' : 'card-tint-success'}">
            <div style="display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px;">
              <div style="min-width: 220px; flex: 1;">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <h3 style="font-size: 16px; font-weight: 700; color: var(--tx);">${esc(ws.name)}</h3>
                  ${isSuspended ? '<span class="badge tag-risk">Suspended</span>' : '<span class="badge badge-cloud">Active</span>'}
                </div>
                <div style="font-size: 12px; color: var(--mu); margin-top: 3px;">
                  Owner: <b>${esc(ws.owner_email)}</b> · ${formatDate(ws.created_at)}
                </div>
                <div style="font-size: 12.5px; color: var(--tx-secondary); margin-top: 6px;">
                  <b>${custs.length}</b> Borrowers · <b>${loans.length}</b> Loans · Portfolio: <b>${money(totalPort)}</b>
                </div>
              </div>

              <div style="display: flex; gap: 8px; flex-wrap: wrap; flex: 1 1 280px; justify-content: flex-end;">
                <button class="btn btn-secondary" data-sync-ws="${ws.id}" type="button" style="flex: 1 1 120px; font-size: 12.5px;">
                  📲 Mobile Sync Link
                </button>
                <button class="btn btn-secondary" data-inspect-ws="${ws.id}" type="button" style="flex: 1 1 110px; font-size: 12.5px;">
                  🔍 Audit Tenant
                </button>
                ${ownerUser ? `
                  ${isSuspended ? `
                    <button class="btn btn-primary" data-reactivate="${ownerUser.id}" type="button" style="flex: 1 1 120px; font-size: 12.5px;">
                      Reactivate
                    </button>
                  ` : `
                    <button class="btn btn-outline" data-suspend="${ownerUser.id}" type="button" style="flex: 1 1 110px; font-size: 12.5px;">
                      Suspend
                    </button>
                  `}
                ` : ''}
              </div>
            </div>
          </div>
        `;
      }).join('') : `
        <div style="text-align: center; padding: 24px; color: var(--mu); font-size: 13px;">
          No tenant workspaces provisioned yet.
        </div>
      `}
    </div>

    <!-- 3. CLIENT DIRECTORY -->
    <div class="card">
      <div class="card-title-row">
        <div>
          <h2 class="card-title">Registered Business Accounts (${clientUsers.length})</h2>
        </div>
        ${clientUsers.length > 0 ? `
          <button class="btn btn-danger" id="btn-purge-all-clients" type="button" style="font-size: 12px; padding: 6px 12px; min-height: 34px;">
            Delete All Client & Staff IDs
          </button>
        ` : ''}
      </div>

      ${clientUsers.length > 0 ? `
        <div class="ledger-table-wrap">
          <table class="ledger-table">
            <thead>
              <tr>
                <th>Operator</th>
                <th>Business</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Status</th>
                <th>Registered</th>
                <th class="text-right">Controls</th>
              </tr>
            </thead>
            <tbody>
              ${clientUsers.map(u => `
                <tr>
                  <td><b>${esc(u.name || 'Client')}</b></td>
                  <td>${esc(u.business_name || '-')}</td>
                  <td>${esc(u.email)}</td>
                  <td>${esc(u.phone || '-')}</td>
                  <td>
                    <span class="badge ${u.status === 'approved' ? 'badge-cloud' : (u.status === 'pending' ? 'badge-local' : 'tag-risk')}">
                      ${u.status === 'approved' ? 'Active' : (u.status === 'pending' ? 'Pending' : 'Suspended')}
                    </span>
                  </td>
                  <td>${formatDate(u.created_at)}</td>
                  <td class="text-right">
                    <div style="display: inline-flex; gap: 6px;">
                      ${u.status === 'approved' ? `
                        <button class="action-chip action-chip-undo" data-suspend="${u.id}">Suspend</button>
                      ` : `
                        <button class="action-chip action-chip-success" data-approve="${u.id}">Approve</button>
                      `}
                      <button class="action-chip btn-danger" data-delete-user="${u.id}">Delete</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `
        <div style="text-align: center; padding: 20px; color: var(--mu); font-size: 13px;">
          No business clients registered yet.
        </div>
      `}
    </div>

    <!-- 4. CROSS-DEVICE CLOUD SYNC CONFIGURATION -->
    <div class="card card-tint-primary">
      <div class="card-title-row">
        <div>
          <h2 class="card-title">Platform Cross-Device Cloud Sync</h2>
          <p style="font-size: 12.5px; color: var(--mu); margin-top: 2px;">
            Connect a live Supabase project for automatic Laptop ↔ Phone account & workspace sync, or use per-tenant Mobile Sync Links above.
          </p>
        </div>
        <span class="badge ${cloudHealthState.reachable ? 'badge-cloud' : 'badge-local'}">
          ${cloudHealthState.checked
            ? (cloudHealthState.reachable ? 'Live Cloud Connected' : (cloudHealthState.configured ? `Host Unreachable (${cloudHealthState.reason || 'Error'})` : 'Local Mode'))
            : (isCloudEnabled() ? 'Checking Cloud...' : 'Local Mode')}
        </span>
      </div>

      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap:10px; margin-top:10px;">
        <div class="form-field">
          <label for="adm-sb-url">Supabase Project URL</label>
          <input id="adm-sb-url" placeholder="https://yourproject.supabase.co" value="${esc(getStoredCloudConfig().url)}">
        </div>
        <div class="form-field">
          <label for="adm-sb-key">Supabase Public Anon Key</label>
          <input id="adm-sb-key" type="password" placeholder="eyJ... / sb_publishable_..." value="${esc(getStoredCloudConfig().key)}">
        </div>
      </div>

      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
        <button class="btn btn-primary" id="btn-adm-save-cloud" type="button" style="font-size:12.5px;">
          Save & Connect Supabase
        </button>
        <button class="btn btn-secondary" id="btn-adm-test-cloud" type="button" style="font-size:12.5px;">
          Test Live Fetch Now
        </button>
        <button class="btn btn-secondary" id="btn-adm-push-directory" type="button" style="font-size:12.5px;">
          Sync Accounts to Cloud
        </button>
        <button class="btn btn-outline" id="btn-adm-copy-all-sync" type="button" style="font-size:12.5px;">
          Copy Master Device Sync Link
        </button>
      </div>
    </div>

    <!-- 5. IMMUTABLE SECURITY & AUDIT LOG -->
    <div class="card">
      <div class="card-title-row">
        <h2 class="card-title">🛡️ Security & Audit Log</h2>
        <span class="badge badge-local">Tamper-Proof</span>
      </div>
      ${(() => {
        const logs = auditLog.getLogs().slice(0, 15);
        if (!logs.length) return '<p style="font-size:12.5px; color:var(--mu);">No security or audit events recorded yet.</p>';
        return `
          <div class="ledger-table-wrap">
            <table class="ledger-table">
              <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
              <tbody>
                ${logs.map(l => `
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
        `;
      })()}
    </div>

    <!-- Platform Maintenance Footer -->
    <footer class="saas-footer">
      <div>Platform Administration Console · Isolated Role</div>
      <div>
        <button class="btn btn-outline" id="btn-admin-clear-cache" type="button" style="font-size: 11.5px; padding: 6px 12px; color: var(--risk);">
          Reset Local Browser Storage
        </button>
      </div>
    </footer>
  `;

  // Copy Per-Tenant Mobile Sync Link
  document.querySelectorAll('[data-sync-ws]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const wsId = (btn as HTMLElement).dataset.syncWs;
      if (!wsId) return;
      const token = cloudSync.exportSyncBundle(wsId);
      const base = location.origin + location.pathname.replace(/[^/]*$/, 'index.html');
      const syncUrl = `${base}?sync=${encodeURIComponent(token)}`;
      try {
        await navigator.clipboard.writeText(syncUrl);
        toast('📲 Mobile Sync Link copied! Open it on phone to activate login.', 'success');
      } catch {
        prompt('Copy & open this link on the mobile device:', syncUrl);
      }
    });
  });

  // Cloud Settings & Master Sync Link in Admin
  document.getElementById('btn-adm-save-cloud')?.addEventListener('click', async () => {
    const url = (document.getElementById('adm-sb-url') as HTMLInputElement).value.trim();
    const key = (document.getElementById('adm-sb-key') as HTMLInputElement).value.trim();
    setStoredCloudConfig(url, key);
    const h = await cloudSync.checkHealth();
    cloudHealthState = { checked: true, ...h };
    if (h.reachable) await cloudSync.pullDirectory();
    toast(h.reachable ? 'Platform Supabase connected & synced!' : `Saved, but host unreachable (${h.reason || 'Error'})`, h.reachable ? 'success' : 'error');
    renderAdminPortal();
  });

  document.getElementById('btn-adm-test-cloud')?.addEventListener('click', async () => {
    toast('Testing live cloud connection...', 'info');
    const h = await cloudSync.checkHealth();
    cloudHealthState = { checked: true, ...h };
    const pulled = h.reachable ? await cloudSync.pullDirectory() : false;
    toast(
      h.reachable
        ? (pulled ? 'Live Supabase reachable & directory synced!' : 'Supabase reachable, but cm_users fetch failed (run supabase/schema.sql).')
        : `Cannot reach ${h.url || 'Supabase'}: ${h.reason || 'Unknown error'}`,
      h.reachable && pulled ? 'success' : 'error'
    );
    renderAdminPortal();
  });

  document.getElementById('btn-purge-all-clients')?.addEventListener('click', () => {
    if (confirm('PERMANENTLY delete ALL non-admin Client & Staff IDs and all their workspaces from this device and cloud queue?')) {
      const removed = userManager.purgeAllClientIds();
      inspectedWsId = null;
      toast(`Deleted ${removed} client/staff account(s) cleanly.`, 'info');
      renderAdminPortal();
    }
  });

  document.getElementById('btn-adm-push-directory')?.addEventListener('click', async () => {
    toast('Pushing directory accounts & workspaces to cloud...', 'info');
    for (const u of userManager.getUsers()) {
      await cloudSync.pushUser(u);
    }
    for (const w of db.getWorkspaces()) {
      await cloudSync.pushWorkspace(w);
    }
    toast('All local accounts & workspaces synced to cloud!', 'success');
  });

  document.getElementById('btn-adm-copy-all-sync')?.addEventListener('click', async () => {
    const token = cloudSync.exportSyncBundle();
    const base = location.origin + location.pathname.replace(/[^/]*$/, 'index.html');
    const syncUrl = `${base}?sync=${encodeURIComponent(token)}`;
    try {
      await navigator.clipboard.writeText(syncUrl);
      toast('Master Device Sync Link copied! Open on phone to sync all clients.', 'success');
    } catch {
      prompt('Copy & open this Master Sync Link on the target phone:', syncUrl);
    }
  });

  // Approve / Reactivate
  document.querySelectorAll('[data-approve], [data-reactivate]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const el = btn as HTMLButtonElement;
      const id = el.dataset.approve || el.dataset.reactivate;
      if (!id) return;
      el.disabled = true;
      const prevText = el.textContent;
      el.textContent = 'Saving...';
      const res = await userManager.approveUserVerified(id, admSess?.userId);
      el.disabled = false;
      el.textContent = prevText;
      if (!res.ok) {
        toast(res.error || 'Could not approve client in cloud database.', 'error');
        renderAdminPortal();
        return;
      }
      toast(
        res.warning || 'License activated & saved to cloud database!',
        res.warning ? 'info' : 'success'
      );
      renderAdminPortal();
    });
  });

  // Suspend / Reject
  document.querySelectorAll('[data-suspend], [data-reject]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const el = btn as HTMLButtonElement;
      const id = el.dataset.suspend || el.dataset.reject;
      if (!id) return;
      el.disabled = true;
      const res = await userManager.rejectUserVerified(id);
      el.disabled = false;
      toast(res.ok ? 'Client license suspended in cloud.' : (res.error || 'Failed to suspend client.'), res.ok ? 'info' : 'error');
      renderAdminPortal();
    });
  });

  // Delete user + workspace cascade
  document.querySelectorAll('[data-delete-user]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = (btn as HTMLElement).dataset.deleteUser!;
      if (confirm('Permanently delete this client account and all associated workspace records?')) {
        const res = await userManager.deleteUserVerified(id);
        if (res.ok && inspectedWs && inspectedWs.owner_id === id) inspectedWsId = null;
        toast(res.ok ? 'Client and workspace deleted from cloud' : (res.error || 'Failed to delete user.'), res.ok ? 'info' : 'error');
        renderAdminPortal();
      }
    });
  });

  // Inspect Tenant In-Page (Zero Client Session Hijack!)
  document.querySelectorAll('[data-inspect-ws]').forEach(btn => {
    btn.addEventListener('click', () => {
      inspectedWsId = (btn as HTMLElement).dataset.inspectWs || null;
      renderAdminPortal();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.getElementById('btn-close-inspector')?.addEventListener('click', () => {
    inspectedWsId = null;
    renderAdminPortal();
  });

  document.getElementById('btn-export-tenant-xls')?.addEventListener('click', () => {
    if (!inspectedWs) return;
    const custs = db.getCustomers(inspectedWs.id);
    const loans = db.getLoans(inspectedWs.id);
    const pays = db.getPayments(inspectedWs.id);
    const xml = generateExcelWorkbook(inspectedWs.name, custs, loans, pays, []);
    downloadExcelFile(`${inspectedWs.name.replace(/\s+/g, '_')}_Audit.xls`, xml);
    toast('Tenant Excel report exported!', 'success');
  });

  document.getElementById('btn-admin-theme')?.addEventListener('click', () => {
    const next = toggleTheme();
    const btn = document.getElementById('btn-admin-theme');
    if (btn) btn.textContent = next === 'light' ? '🌙' : '☀️';
  });

  document.getElementById('btn-admin-signout')?.addEventListener('click', () => {
    adminSession.endAdminSession();
    inspectedWsId = null;
    toast('Signed out of Platform Administration', 'info');
    renderAdminPortal();
  });

  document.getElementById('btn-admin-clear-cache')?.addEventListener('click', () => {
    if (confirm('Reset all local browser storage? All local accounts and workspaces in this browser will be erased.')) {
      clearAllBrowserData(false);
      inspectedWsId = null;
      renderAdminPortal();
      toast('Local storage reset cleanly', 'info');
    }
  });
};

(async () => {
  renderAdminPortal();
  const h = await cloudSync.checkHealth();
  cloudHealthState = { checked: true, ...h };

  const admSess = adminSession.getAdminSession();
  if (admSess && admSess.role === 'admin') {
    const sbClient = getSupabase();
    if (sbClient && admSess.userId !== 'user_local_admin') {
      const authUserRes = await sbClient.auth.getUser().catch(() => null);
      if (!authUserRes?.data?.user || authUserRes.data.user.id !== admSess.userId) {
        adminSession.endAdminSession();
        renderAdminPortal();
        const statusEl = document.getElementById('adm-cloud-status');
        if (statusEl) statusEl.innerHTML = buildStatusBanner();
        toast('Sign in once to activate your isolated Admin Cloud session.', 'info');
        return;
      }
    }
    if (h.reachable) {
      await cloudSync.pullDirectory();
    }
    renderAdminPortal();
    return;
  }

  // Update gate banner in place so user focus & typed inputs are never reset
  const statusEl = document.getElementById('adm-cloud-status');
  if (statusEl) statusEl.innerHTML = buildStatusBanner();
  const isLocalSetup = (!isCloudEnabled() || !h.reachable) && !localAdminVault.get();
  if (isLocalSetup) {
    const titleEl = document.getElementById('adm-gate-title');
    const subEl = document.getElementById('adm-gate-sub');
    const lblEl = document.getElementById('adm-pass-label');
    const btnEl = document.getElementById('btn-admin-login');
    if (titleEl) titleEl.textContent = 'Initialize Platform Admin';
    if (subEl) subEl.textContent = 'First-run security setup: create your local Administrator credentials (salted PBKDF2) or connect a live Supabase project below.';
    if (lblEl) lblEl.textContent = 'Create Master Password (min 6 chars)';
    if (btnEl) btnEl.textContent = 'Create Admin & Enter Console';
  }
})();
