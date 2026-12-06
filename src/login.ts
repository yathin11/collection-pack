import {
  db,
  userManager,
  authSession,
  biometricAuth,
  pwaManager,
  cloudSync,
  isCloudEnabled,
  getSupabase,
  UserAccount,
  initTheme,
  toggleTheme,
  toast,
  esc,
  clearAllBrowserData,
} from './core';

initTheme();
pwaManager.init();

const params = new URLSearchParams(location.search);
const isSetupParam = params.has('setup');
const isPendingParam = params.has('pending');
const isSuspendedParam = params.has('suspended');
const isClearedParam = params.has('cleared');
const isClearAction = params.has('clear');
const syncTokenParam = params.get('sync');

// Automated clear via URL ?clear=1
if (isClearAction) {
  clearAllBrowserData(true);
}

if (syncTokenParam) {
  const res = cloudSync.importSyncBundle(syncTokenParam);
  try {
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete('sync');
    history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search);
  } catch { /* ignore */ }
  setTimeout(() => {
    if (res.ok && res.count > 0) {
      toast(`📲 Synced ${res.count} workspace account(s) to this device! Enter password or Face ID to sign in.`, 'success');
    } else {
      toast('Could not read device sync token. Please request a fresh Mobile Sync Link.', 'error');
    }
  }, 200);
}

if (isClearedParam) {
  setTimeout(() => {
    toast('✨ Browser cache and local storage reset to clean slate!', 'success');
  }, 200);
}

if (isSuspendedParam) {
  setTimeout(() => {
    toast('⚠️ Your workspace rental license has been suspended. Please contact administrator.', 'error');
  }, 200);
}

export const renderAuthPage = () => {
  const app = document.getElementById('app');
  if (!app) return;

  // STRICT GATEWAY SECURITY:
  // Only enter dashboard automatically if an authenticated, approved client session + workspace exists
  const activeSession = authSession.getActiveSession();
  const currentUser = activeSession ? userManager.getUsers().find(u => u.id === activeSession.userId || u.email.toLowerCase() === activeSession.email.toLowerCase()) : null;
  const currentWorkspace = (currentUser && currentUser.role !== 'admin') ? db.getCurrentWorkspace() : null;

  if (!isPendingParam && !isSetupParam && !isSuspendedParam && !isClearedParam && currentUser && currentUser.role !== 'admin' && currentUser.status === 'approved' && currentWorkspace) {
    location.href = 'dashboard.html';
    return;
  }

  const svgBank = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M3 10h18"/><path d="M5 6l7-3 7 3"/><path d="M4 10v11"/><path d="M20 10v11"/><path d="M8 14v3"/><path d="M12 14v3"/><path d="M16 14v3"/></svg>`;
  const svgBolt = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
  const svgShield = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
  const svgChart = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`;
  const svgBio = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>`;

  // --------------------------------------------------------------------------
  // Top Minimal Corporate Navbar (Strictly Client-Facing)
  // --------------------------------------------------------------------------
  const navbarHtml = `
    <header class="enterprise-navbar">
      <div class="enterprise-logo-wrap">
        <div class="enterprise-logo-icon">${svgBank}</div>
        <div>
          <div class="enterprise-brand-title">Collection Manager</div>
          <div class="enterprise-brand-subtitle">Enterprise Finance Operations</div>
        </div>
      </div>
      <div class="enterprise-nav-actions">
        <div class="live-status-pill">
          <span class="live-pulse-dot"></span>
          <span>Operational</span>
        </div>
        <button class="theme-btn" id="theme-toggle-btn" title="Toggle Theme" type="button">
          ${document.documentElement.getAttribute('data-theme') === 'light' ? '🌙' : '☀️'}
        </button>
      </div>
    </header>
  `;

  // --------------------------------------------------------------------------
  // Left Hero Column: Institutional-Grade SaaS Value Proposition
  // --------------------------------------------------------------------------
  const leftHeroHtml = `
    <div class="saas-hero-left">
      <div class="hero-pill-badge">
        <span>Release 2.4 · Dual Cloud & Offline Engine</span>
      </div>

      <h1 class="hero-main-title">
        Institutional-Grade <span class="hero-highlight">Loan Operations</span> & Field Collection OS
      </h1>

      <p class="hero-main-desc">
        Engineered for micro-lenders, finance enterprises, and collection networks. Automate installment schedules, enforce real-time ledger reconciliation, and eliminate cash leakage.
      </p>

      <div class="hero-features-list">
        <div class="hero-feature-card">
          <div class="hero-feature-icon">${svgBolt}</div>
          <div>
            <div class="hero-feature-title">Zero-Leakage Real-Time Field Ledger</div>
            <div class="hero-feature-desc">Automated daily & weekly installment tracking with instant receipts, WhatsApp updates, and strict balance verification.</div>
          </div>
        </div>

        <div class="hero-feature-card">
          <div class="hero-feature-icon">${svgShield}</div>
          <div>
            <div class="hero-feature-title">Isolated Business Workspaces</div>
            <div class="hero-feature-desc">Each business operator works inside a dedicated, partitioned workspace with PBKDF2, AES-GCM & RBAC enforcement.</div>
          </div>
        </div>

        <div class="hero-feature-card">
          <div class="hero-feature-icon">${svgChart}</div>
          <div>
            <div class="hero-feature-title">Multi-Sheet Excel & Cloud Synchronization</div>
            <div class="hero-feature-desc">One-click multi-sheet workbook generation (SpreadsheetML) and seamless background sync across devices.</div>
          </div>
        </div>
      </div>

      <div class="hero-metrics-strip">
        <div class="hero-metric-item">
          <span class="hero-metric-num">100%</span>
          <span class="hero-metric-label">Clean Slate Setup</span>
        </div>
        <div class="hero-metric-item">
          <span class="hero-metric-num">256-Bit</span>
          <span class="hero-metric-label">Secure Isolation</span>
        </div>
        <div class="hero-metric-item">
          <span class="hero-metric-num">0 ms</span>
          <span class="hero-metric-label">Offline Latency</span>
        </div>
      </div>
    </div>
  `;

  // --------------------------------------------------------------------------
  // Enterprise Corporate Footer (Strictly Client-Facing, Zero Admin Links)
  // --------------------------------------------------------------------------
  const footerHtml = `
    <footer class="saas-footer">
      <div>
        © 2026 Collection Manager Enterprise SaaS. All rights reserved.
      </div>
      <div class="saas-footer-links">
        <span>Encrypted Ledger</span>
        <span>·</span>
        <span>Cloud & Offline Ready</span>
        <span>·</span>
        <span>Tenant Data Isolation</span>
      </div>
    </footer>
  `;

  // --------------------------------------------------------------------------
  // CASE 1: PENDING ACCESS VERIFICATION (No Admin Email or Reference Exposed)
  // --------------------------------------------------------------------------
  if (isPendingParam) {
    app.innerHTML = `
      ${navbarHtml}

      <div class="saas-landing-grid">
        ${leftHeroHtml}

        <div class="saas-auth-card">
          <div class="saas-auth-header">
            <div style="width: 52px; height: 52px; border-radius: 16px; background: var(--warning-light); color: var(--warning); border: 1px solid var(--warning-border); display: flex; align-items: center; justify-content: center; font-size: 24px; margin: 0 auto 14px; box-shadow: var(--skeuo-bevel), var(--shadow-sm);">
              ⏳
            </div>
            <h2 class="saas-auth-title">Workspace Activation Pending</h2>
            <p class="saas-auth-subtitle">
              Your business registration request has been logged and queued for verification.
            </p>
          </div>

          <div class="status-stepper">
            <div class="stepper-step">
              <div class="stepper-dot done">✓</div>
              <div class="stepper-info">
                <h4>Application Submitted</h4>
                <p>Business workspace request recorded in registry.</p>
              </div>
            </div>

            <div class="stepper-step">
              <div class="stepper-dot active">⏳</div>
              <div class="stepper-info">
                <h4>Account Verification</h4>
                <p>Under review for license activation. Once activated, sign in with your registered email and password.</p>
              </div>
            </div>

            <div class="stepper-step">
              <div class="stepper-dot pending">3</div>
              <div class="stepper-info">
                <h4>Clean Workspace Launch</h4>
                <p>Your isolated business environment (0 dummy records) will open automatically upon sign-in.</p>
              </div>
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 20px;">
            <button class="btn btn-primary btn-block" id="btn-check-pending-status" type="button" style="padding: 13px; font-size: 14px;">
              Check Activation Status
            </button>
            <a class="btn btn-secondary btn-block" href="index.html" style="padding: 12px; font-size: 14px; text-decoration: none;">
              ← Back to Client Sign In
            </a>
          </div>
        </div>
      </div>

      ${footerHtml}
    `;

    bindHeaderActions();
    const checkPendingApproval = async (manual = false) => {
      const sbClient = getSupabase();
      if (!sbClient) {
        if (manual) toast('Please sign in once approved.', 'info');
        return;
      }
      const { data: uData } = await sbClient.auth.getUser().catch(() => ({ data: { user: null } }));
      if (!uData?.user) {
        if (manual) toast('Please sign in with your email and password to check activation.', 'info');
        return;
      }
      const { data: prof } = await sbClient.from('cm_users').select('*').eq('id', uData.user.id).single();
      if (prof && prof.status === 'approved') {
        userManager.saveUser(prof as UserAccount);
        authSession.startSession(prof as UserAccount);
        await cloudSync.pullDirectory();
        if (prof.workspace_id) await cloudSync.pullWorkspaceData(prof.workspace_id);
        toast('License active! Opening your workspace...', 'success');
        location.href = prof.workspace_id && db.getWorkspaces().some(w => w.id === prof.workspace_id) ? 'dashboard.html' : 'index.html?setup=1';
        return;
      }
      if (manual) toast('Still pending verification — please wait for admin approval.', 'info');
    };
    document.getElementById('btn-check-pending-status')?.addEventListener('click', () => {
      void checkPendingApproval(true);
    });
    void checkPendingApproval(false);
    return;
  }

  // --------------------------------------------------------------------------
  // CASE 2: ACTIVELY AUTHENTICATED & APPROVED - WORKSPACE SETUP (ZERO DUMMY DATA)
  // --------------------------------------------------------------------------
  if (currentUser && currentUser.status === 'approved' && (!currentWorkspace || isSetupParam)) {
    app.innerHTML = `
      ${navbarHtml}

      <div class="saas-landing-grid">
        ${leftHeroHtml}

        <div class="saas-auth-card">
          <div class="saas-auth-header">
            <div style="width: 52px; height: 52px; border-radius: 16px; background: var(--success-light); color: var(--success); border: 1px solid var(--success-border); display: flex; align-items: center; justify-content: center; font-size: 24px; margin: 0 auto 14px; box-shadow: var(--skeuo-bevel), var(--shadow-sm);">
              🏢
            </div>
            <h2 class="saas-auth-title">Initialize Business Workspace</h2>
            <p class="saas-auth-subtitle">
              Rental License Active for: <b>${esc(currentUser.email)}</b><br>
              Your workspace starts with a <b>100% clean slate (zero dummy records)</b>.
            </p>
          </div>

          <form id="setup-ws-form" onsubmit="return false;">
            <div class="form-field">
              <label for="ws-name">Business / Finance Enterprise Name *</label>
              <input id="ws-name" type="text" placeholder="e.g. Sri Krishna Finance, City Micro Collections" required autofocus value="${esc(currentUser.business_name || '')}">
            </div>

            <div class="form-field">
              <label>Collection Frequencies to Enable</label>
              <div class="segmented-tab-bar" id="mode-pills" style="margin-top: 6px; margin-bottom: 0;">
                <button class="segmented-tab selected" data-mode="both" type="button">Daily & Weekly</button>
                <button class="segmented-tab" data-mode="daily" type="button">Daily Only</button>
                <button class="segmented-tab" data-mode="weekly" type="button">Weekly Only</button>
              </div>
            </div>

            <div class="form-field">
              <label for="curr">Base Ledger Currency</label>
              <input id="curr" type="text" value="₹ (INR) · Indian Rupee" readonly style="opacity: 0.8; cursor: not-allowed;">
            </div>

            <div style="margin-top: 14px; display: flex; flex-direction: column; gap: 10px;">
              <button class="btn btn-primary btn-block" id="btn-create-clean-ws" type="button" style="font-size: 14.5px; padding: 12px;">
                Launch Clean Business Workspace
              </button>
              <button class="btn btn-secondary btn-block" id="btn-sign-out-setup" type="button">
                Sign Out
              </button>
            </div>
          </form>
        </div>
      </div>

      ${footerHtml}
    `;

    bindHeaderActions();

    let selectedMode = 'both';
    const pills = document.querySelectorAll('#mode-pills .segmented-tab');
    pills.forEach(p => {
      p.addEventListener('click', () => {
        pills.forEach(x => x.classList.remove('selected'));
        p.classList.add('selected');
        selectedMode = (p as HTMLElement).dataset.mode || 'both';
      });
    });

    document.getElementById('btn-create-clean-ws')?.addEventListener('click', () => {
      const name = (document.getElementById('ws-name') as HTMLInputElement).value.trim() || currentUser.business_name || 'My Collection Business';
      const ws = db.createFreshWorkspace(
        name,
        currentUser.id,
        currentUser.email,
        selectedMode === 'both' || selectedMode === 'daily',
        selectedMode === 'both' || selectedMode === 'weekly'
      );
      toast(`Workspace "${ws.name}" created with zero dummy data!`, 'success');
      setTimeout(() => location.href = 'dashboard.html', 400);
    });

    document.getElementById('btn-sign-out-setup')?.addEventListener('click', () => {
      authSession.endSession();
      renderAuthPage();
    });

    return;
  }

  // --------------------------------------------------------------------------
  // CASE 3: STANDARD CLEAN MNC AUTH GATEWAY
  // NO PERSISTENT BYPASS CARD, NO ADMIN PANEL BUTTON!
  // Requires explicit Email & Password to enter!
  // --------------------------------------------------------------------------
  app.innerHTML = `
    ${navbarHtml}

    <div class="saas-landing-grid">
      ${leftHeroHtml}

      <div class="saas-auth-card">
        <div class="saas-auth-header">
          <h2 class="saas-auth-title">Workspace Portal</h2>
          <p class="saas-auth-subtitle">Sign in to your rented workspace or request an enterprise rental license.</p>
        </div>

        <!-- Segmented Tab Bar: Strictly 2 visible tabs (No Super Admin tab!) -->
        <div class="segmented-tab-bar" id="auth-tabs">
          <button class="segmented-tab selected" id="tab-signin" type="button">Client Sign In</button>
          <button class="segmented-tab" id="tab-signup" type="button">Request Workspace Access</button>
        </div>

        <!-- 1. Client Sign In Form -->
        <form id="signin-form" onsubmit="return false;">
          ${(() => {
            const bioRecords = biometricAuth.getEnrolledRecords();
            const firstEmail = bioRecords[0]?.email || '';
            return `
              <div style="display:flex; gap:6px; align-items:center; margin-bottom:10px;">
                <button class="biometric-btn" id="btn-bio-signin" type="button" data-email="${esc(firstEmail)}" style="margin-bottom:0; flex:1;">
                  ${svgBio}
                  <span>${bioRecords.length ? `Face ID / Fingerprint (${esc(firstEmail)})` : 'Sign In with Face ID / Fingerprint'}</span>
                </button>
                ${bioRecords.length ? `
                  <button class="btn btn-outline" id="btn-bio-forget" type="button" title="Forget saved Face ID account on this device" style="padding:10px 11px; font-size:12px;">
                    ✕
                  </button>
                ` : ''}
              </div>
            `;
          })()}

          <div class="form-field">
            <label for="si-email">Business Owner Email</label>
            <input id="si-email" type="email" placeholder="owner@enterprise.com" value="" required autofocus autocomplete="username">
          </div>

          <div class="form-field">
            <label for="si-pass">Account Password</label>
            <input id="si-pass" type="password" placeholder="••••••••" required autocomplete="current-password">
          </div>

          <label style="color:var(--tx-secondary); margin: 4px 0 8px; cursor:pointer;">
            <input type="checkbox" id="si-enroll-bio" ${!biometricAuth.getEnrolledRecords().length ? 'checked' : ''}>
            <span>Save Face ID / Fingerprint on this device</span>
          </label>

          <button class="btn btn-primary btn-block" id="btn-signin" type="button" style="margin-top: 6px; font-size: 14.5px; padding: 12px;">
            Sign In to Workspace
          </button>
        </form>

        <!-- 2. Request Rental License (Client Registration) -->
        <form id="signup-form" onsubmit="return false;" style="display: none;">
          <div class="form-field">
            <label for="su-name">Full Name / Operator *</label>
            <input id="su-name" type="text" placeholder="e.g. Ramesh Kumar" required>
          </div>

          <div class="form-field">
            <label for="su-biz">Business / Shop / Finance Enterprise Name *</label>
            <input id="su-biz" type="text" placeholder="e.g. Sri Krishna Finance, City Micro Collections" required>
          </div>

          <div class="form-field">
            <label for="su-phone">Official Mobile Phone Number *</label>
            <input id="su-phone" type="tel" placeholder="10-digit mobile number" required>
          </div>

          <div class="form-field">
            <label for="su-email">Business Email (for verification & login) *</label>
            <input id="su-email" type="email" placeholder="owner@enterprise.com" required>
          </div>

          <div class="form-field">
            <label for="su-pass">Create Account Password *</label>
            <input id="su-pass" type="password" placeholder="Minimum 6 characters" required>
          </div>

          <div style="font-size: 12px; color: var(--mu); line-height: 1.45; background: var(--warning-light); padding: 12px 16px; border-radius: var(--radius-md); border: 1px solid var(--warning-border); margin: 4px 0;">
            <b>Enterprise Rental Verification:</b><br>
            All tenant registrations require administrative review and license activation before business workspaces can be launched.
          </div>

          <button class="btn btn-primary btn-block" id="btn-signup" type="button" style="margin-top: 6px; font-size: 14.5px; padding: 12px;">
            Submit Workspace License Request
          </button>
        </form>

        <!-- PWA Install & Cache Purge Card -->
        <div style="margin-top: 18px; padding-top: 14px; border-top: 1px dashed var(--card-border); display: flex; flex-direction: column; gap: 10px; text-align: center;">
          <button class="btn btn-secondary btn-block" id="btn-pwa-install" type="button" style="display: ${pwaManager.canInstall() ? 'flex' : 'none'}; font-size: 13px; justify-content: center;">
            Install Collection Manager Web App
          </button>
          <button class="btn btn-outline" id="btn-purge-storage" type="button" style="font-size: 11.5px; padding: 6px 14px; opacity: 0.78; margin: 0 auto;">
            Reset Local Cache & Storage
          </button>
        </div>
      </div>
    </div>

    ${footerHtml}
  `;

  bindHeaderActions();

  // Tab toggling
  const tabSignIn = document.getElementById('tab-signin');
  const tabSignUp = document.getElementById('tab-signup');
  const formSignIn = document.getElementById('signin-form');
  const formSignUp = document.getElementById('signup-form');

  tabSignIn?.addEventListener('click', () => {
    tabSignIn.classList.add('selected');
    tabSignUp?.classList.remove('selected');
    if (formSignIn) formSignIn.style.display = 'flex';
    if (formSignUp) formSignUp.style.display = 'none';
  });

  tabSignUp?.addEventListener('click', () => {
    tabSignUp.classList.add('selected');
    tabSignIn?.classList.remove('selected');
    if (formSignIn) formSignIn.style.display = 'none';
    if (formSignUp) formSignUp.style.display = 'flex';
  });

  // Forget saved biometric account on this phone
  document.getElementById('btn-bio-forget')?.addEventListener('click', () => {
    const emailBtn = document.getElementById('btn-bio-signin')?.dataset.email || '';
    if (emailBtn) biometricAuth.removeEnrollment(emailBtn);
    toast('Cleared saved Face ID shortcut on this device.', 'info');
    renderAuthPage();
  });

  // PWA Install Prompt
  const installBtn = document.getElementById('btn-pwa-install');
  window.addEventListener('cm:install-ready', () => {
    if (installBtn) installBtn.style.display = 'flex';
  });
  installBtn?.addEventListener('click', async () => {
    const out = await pwaManager.promptInstall();
    if (out === 'accepted') toast('Installing Collection Manager Web App...', 'success');
    else toast('Use browser menu → Add to Home Screen to install.', 'info');
  });

  // Biometric Sign In (Face ID / Touch ID / Fingerprint)
  document.getElementById('btn-bio-signin')?.addEventListener('click', async () => {
    const emailInput = (document.getElementById('si-email') as HTMLInputElement)?.value.trim().toLowerCase();
    const res = await biometricAuth.authenticate(emailInput || undefined);
    if (!res.success || !res.user) {
      toast(res.error || 'No Face ID saved on this device yet. Sign in once with password while "Save Face ID" is checked.', 'info');
      return;
    }
    const user = res.user;
    if (user.role === 'admin') {
      location.href = 'admin.html';
      return;
    }
    const allWorkspaces = db.getWorkspaces();
    let ws = allWorkspaces.find(w =>
      (user.workspace_id && w.id === user.workspace_id) ||
      w.owner_id === user.id ||
      w.owner_email?.toLowerCase() === user.email.toLowerCase()
    );
    if (!ws && user.role === 'owner' && user.business_name) {
      ws = db.createFreshWorkspace(user.business_name, user.id, user.email);
    }
    if (ws) {
      db.setCurrentWorkspace(ws);
      toast(`Biometric verified! Welcome back, ${user.name}.`, 'success');
      setTimeout(() => {
        location.href = user.role === 'collector' ? 'today.html' : 'dashboard.html';
      }, 250);
    } else {
      location.href = 'index.html?setup=1';
    }
  });

  // Handle Client Sign In (with Smart Super Admin Detection & Optional Biometric Enrollment)
  const handleSignIn = async () => {
    const email = (document.getElementById('si-email') as HTMLInputElement).value.trim().toLowerCase();
    const pass = (document.getElementById('si-pass') as HTMLInputElement).value;

    if (!email || !pass) {
      toast('Please enter both email and password', 'error');
      return;
    }

    // Authenticate credentials through core security engine (also pulls cloud directory)
    const authRes = await userManager.verifyCredentials(email, pass);

    if (!authRes.success) {
      if (authRes.pending) {
        toast('Your workspace activation is pending verification.', 'info');
        setTimeout(() => {
          location.href = 'index.html?pending=1';
        }, 300);
        return;
      }
      if ((authRes.error || '').includes('No account') && !isCloudEnabled()) {
        toast('Account not found on this browser. Configure Cloud Sync in /admin or open a Mobile Sync Link from your primary device.', 'error');
      } else {
        toast(authRes.error || 'Authentication failed. Please verify your credentials.', 'error');
      }
      return;
    }

    // Success!
    const user = authRes.user!;
    biometricAuth.markSessionUnlocked();

    // Silent routing if authorized platform operator signed in
    if (user.role === 'admin') {
      location.href = 'admin.html';
      return;
    }

    // Optionally enroll Face ID / Fingerprint on this device if supported & checked
    const enrollBioChecked = (document.getElementById('si-enroll-bio') as HTMLInputElement)?.checked;
    if (enrollBioChecked && !biometricAuth.hasEnrolledForEmail(user.email)) {
      if (await biometricAuth.isSupported()) {
        const bioRes = await biometricAuth.enroll(user);
        if (bioRes.success) {
          toast('Face ID / Fingerprint enabled on this device!', 'success');
        }
      }
    }

    // Client / Collector redirect: connect workspace directly
    const allWorkspaces = db.getWorkspaces();
    let ws = allWorkspaces.find(w => w.id === user.workspace_id);
    if (!ws) {
      ws = allWorkspaces.find(w => w.owner_id === user.id || w.owner_email?.toLowerCase() === user.email.toLowerCase());
    }
    if (!ws && user.role === 'owner' && user.business_name) {
      ws = db.createFreshWorkspace(user.business_name, user.id, user.email);
    }

    if (ws) {
      db.setCurrentWorkspace(ws);
      toast(`Welcome back, ${user.name}! Opening ${ws.name}...`, 'success');
      setTimeout(() => {
        location.href = user.role === 'collector' ? 'today.html' : 'dashboard.html';
      }, 300);
    } else {
      setTimeout(() => {
        location.href = 'index.html?setup=1';
      }, 300);
    }
  };

  document.getElementById('btn-signin')?.addEventListener('click', handleSignIn);
  document.getElementById('signin-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleSignIn();
  });
  document.getElementById('si-pass')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSignIn();
    }
  });

  // Handle Request Access (Sign Up)
  const handleSignUp = async () => {
    const name = (document.getElementById('su-name') as HTMLInputElement).value.trim();
    const biz = (document.getElementById('su-biz') as HTMLInputElement).value.trim();
    const phone = (document.getElementById('su-phone') as HTMLInputElement).value.trim();
    const email = (document.getElementById('su-email') as HTMLInputElement).value.trim().toLowerCase();
    const pass = (document.getElementById('su-pass') as HTMLInputElement).value;

    if (!name || !biz || !phone || !email || pass.length < 6) {
      toast('Please fill all fields: Name, Business Name, Phone, Email, and Password (min 6 chars)', 'error');
      return;
    }

    const existing = userManager.getUsers().find(u => u.email.toLowerCase() === email);
    if (existing) {
      toast('An account with this email already exists. Please sign in.', 'error');
      return;
    }

    try {
      await userManager.registerNewUser(email, name, phone, biz, pass);
    } catch (err: any) {
      toast(err?.message || 'Registration failed. Please verify your email and password.', 'error');
      return;
    }

    toast('Workspace request submitted! Activation pending.', 'info');
    setTimeout(() => {
      location.href = 'index.html?pending=1';
    }, 400);
  };

  document.getElementById('btn-signup')?.addEventListener('click', handleSignUp);
  document.getElementById('signup-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleSignUp();
  });
  document.getElementById('su-pass')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSignUp();
    }
  });

  // Purge Storage Button
  document.getElementById('btn-purge-storage')?.addEventListener('click', () => {
    if (confirm('Clear all local browser storage, previous test workspaces, and session data?')) {
      clearAllBrowserData(true);
    }
  });
};

function bindHeaderActions() {
  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    const next = toggleTheme();
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) btn.textContent = next === 'light' ? '🌙' : '☀️';
  });
}

(async () => {
  renderAuthPage();
  void cloudSync.pullDirectory();
})();
