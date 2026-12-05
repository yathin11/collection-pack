import {
  db,
  userManager,
  inviteManager,
  authSession,
  biometricAuth,
  pwaManager,
  cloudSync,
  isCloudEnabled,
  initTheme,
  toggleTheme,
  toast,
  esc,
} from './core';

initTheme();
pwaManager.init();

const params = new URLSearchParams(location.search);
const preOfficerId = (params.get('id') || '').trim();
const preBiz = (params.get('biz') || '').trim();
const inviteParam = (params.get('invite') || '').trim();
const sealedParam = (params.get('sec') || '').trim();
const syncTokenParam = params.get('sync');

if (syncTokenParam) {
  const res = cloudSync.importSyncBundle(syncTokenParam);
  try {
    const cleanUrl = new URL(location.href);
    cleanUrl.searchParams.delete('sync');
    history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search);
  } catch { /* ignore */ }
  setTimeout(() => {
    if (res.ok && res.count > 0) {
      toast('📲 Officer workspace & ID synced to this phone! Enter password or Face ID to start.', 'success');
    }
  }, 200);
}

function renderOfficerPortal() {
  const app = document.getElementById('app');
  if (!app) return;

  // If already signed in as an officer, go directly to Today's Shift
  const activeSession = authSession.getActiveSession();
  const currentUser = activeSession
    ? userManager.getUsers().find(u => u.id === activeSession.userId || u.email.toLowerCase() === activeSession.email.toLowerCase())
    : null;
  if (currentUser && currentUser.status === 'approved' && currentUser.role === 'collector') {
    const ws = db.getCurrentWorkspace();
    if (ws) {
      location.href = 'today.html';
      return;
    }
  }

  const bioRecords = biometricAuth.getEnrolledRecords();
  const officerBio = bioRecords.find(r => r.role === 'collector') || bioRecords[0];
  const bioLikelySupported = typeof window !== 'undefined' && typeof PublicKeyCredential !== 'undefined';
  const defaultId = preOfficerId || officerBio?.email || '';

  app.innerHTML = `
    <div style="max-width: 460px; margin: 18px auto 0; padding: 0 4px;">
      <header class="saas-header" style="margin-bottom: 18px;">
        <div class="saas-brand">
          <div class="saas-brand-mark" style="background: linear-gradient(135deg, #059669, #0d9488);">🧑‍💼</div>
          <div>
            <div class="saas-brand-name">Field Officer Portal</div>
            <div class="saas-brand-sub">${esc(preBiz || 'Collection Operations & Shift App')}</div>
          </div>
        </div>
        <button class="theme-btn" id="theme-toggle-btn" title="Toggle Theme" type="button">
          ${document.documentElement.getAttribute('data-theme') === 'light' ? '🌙' : '☀️'}
        </button>
      </header>

      <div class="saas-auth-card" style="border-top: 4px solid var(--success);">
        <div class="saas-auth-header" style="text-align: left; margin-bottom: 16px;">
          <span class="role-badge collector" style="margin-bottom: 8px;">📍 GPS Shift & Collection Officer</span>
          <h2 class="saas-auth-title" style="font-size: 20px;">${inviteParam ? 'Activate Officer Account' : 'Collection Officer Sign In'}</h2>
          <p class="saas-auth-subtitle">
            ${inviteParam
              ? `Enter the <b>Invite Passcode</b> given by your Business Admin (${esc(preBiz || 'Workspace')}) and set your private password.`
              : `Sign in with the <b>Officer ID</b> or email issued by your Business Admin to start today's route, track KM & collect payments.`}
          </p>
        </div>

        ${inviteParam ? `
          <form id="officer-invite-form" onsubmit="return false;">
            <div class="form-field">
              <label for="inv-code">Invite Passcode (from Business Admin) *</label>
              <input id="inv-code" type="text" placeholder="e.g. A1B2C3" required autofocus>
            </div>
            <div class="form-field">
              <label for="inv-name">Your Full Name *</label>
              <input id="inv-name" type="text" placeholder="e.g. Suresh Field" required>
            </div>
            <div class="form-field">
              <label for="inv-phone">Mobile Phone *</label>
              <input id="inv-phone" type="tel" placeholder="10-digit mobile" required>
            </div>
            <div class="form-field">
              <label for="inv-email">Your Officer Login Email *</label>
              <input id="inv-email" type="email" placeholder="officer@company.com" required autocomplete="email">
            </div>
            <div class="form-field">
              <label for="inv-pass">Create Private Password (min 8 chars) *</label>
              <input id="inv-pass" type="password" placeholder="Minimum 8 characters" required autocomplete="new-password">
            </div>
            <button class="btn btn-primary btn-block" id="btn-claim-invite" type="button" style="background: var(--success); border-color: var(--success); font-size: 15px; padding: 12px;">
              🔐 Activate Officer ID & Start Shift
            </button>
            <div style="text-align:center; margin-top:10px;">
              <a href="officer.html${preOfficerId ? `?id=${encodeURIComponent(preOfficerId)}` : ''}" style="font-size:12px; color:var(--accent); font-weight:600;">Already activated? Sign in with password →</a>
            </div>
          </form>
        ` : `
        <form id="officer-signin-form" onsubmit="return false;">
          <div class="form-field">
            <label for="off-id">Officer ID or Email *</label>
            <input id="off-id" type="text" placeholder="e.g. OFF-01 or officer@company.com" value="${esc(defaultId)}" required autofocus autocomplete="username">
          </div>

          <div class="form-field">
            <label for="off-pass">Officer Password *</label>
            <input id="off-pass" type="password" placeholder="••••••••" required autocomplete="current-password">
          </div>

          <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; color:var(--tx-secondary); margin: 4px 0 12px; cursor:pointer;">
            <input type="checkbox" id="off-enroll-bio" style="width:17px; height:17px; accent-color:var(--success);" ${bioLikelySupported && !officerBio ? 'checked' : ''}>
            <span>Save Face ID / Fingerprint unlock on this phone</span>
          </label>

          <button class="btn btn-primary btn-block" id="btn-off-signin" type="button" style="background: var(--success); border-color: var(--success); font-size: 15px; padding: 12px;">
            ▶ Sign In & Open Field Shift
          </button>

          <div style="display:flex; align-items:center; gap:10px; margin: 14px 0 10px; color:var(--mu); font-size:11.5px;">
            <span style="flex:1; height:1px; background:var(--card-border);"></span>
            <span>OR INSTANT VERIFICATION</span>
            <span style="flex:1; height:1px; background:var(--card-border);"></span>
          </div>

          <button class="biometric-btn" id="btn-off-bio" type="button" style="border-color: var(--success); color: var(--success); background: rgba(5, 150, 105, 0.08);">
            <span>🪪</span>
            <span>${officerBio ? `Sign In with Face ID / Fingerprint (${esc(officerBio.email)})` : 'Sign In with Face ID / Fingerprint'}</span>
          </button>
        </form>
        `}

        <div style="margin-top: 18px; padding-top: 14px; border-top: 1px dashed var(--card-border); display:flex; flex-direction:column; gap:8px; font-size: 12px;">
          <button class="btn btn-outline btn-block" id="btn-off-install" type="button" style="display:${pwaManager.canInstall() ? 'flex' : 'none'}; justify-content:center; border-color:var(--success); color:var(--success);">
            📲 Install Field Officer Web App
          </button>
          <div style="text-align:center; color:var(--mu);">
            Install as a Web App on your phone for Screen Lock quick launch.
          </div>
        </div>
      </div>
    </div>
  `;

  const offInstallBtn = document.getElementById('btn-off-install');
  window.addEventListener('cm:install-ready', () => {
    if (offInstallBtn) offInstallBtn.style.display = 'flex';
  });
  offInstallBtn?.addEventListener('click', async () => {
    const out = await pwaManager.promptInstall();
    if (out === 'accepted') toast('Installing Field Officer Web App...', 'success');
    else toast('Use browser menu → Add to Home Screen to install.', 'info');
  });

  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    const next = toggleTheme();
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) btn.textContent = next === 'light' ? '🌙' : '☀️';
  });

  const enterOfficerApp = (user: ReturnType<typeof userManager.getCurrentUser>) => {
    if (!user) return;
    if (user.role === 'admin') {
      location.href = 'admin.html';
      return;
    }
    const allWorkspaces = db.getWorkspaces();
    let ws = allWorkspaces.find(w => w.id === user.workspace_id);
    if (!ws && user.role === 'owner') {
      ws = allWorkspaces.find(w => w.owner_id === user.id || w.owner_email?.toLowerCase() === user.email.toLowerCase());
    }
    if (!ws) {
      toast('Workspace not linked yet. Ask your Business Admin for the shared Officer Link.', 'error');
      return;
    }
    db.setCurrentWorkspace(ws);
    biometricAuth.markSessionUnlocked();
    toast(`Welcome ${user.name}! Loading Today's Shift...`, 'success');
    setTimeout(() => {
      location.href = user.role === 'collector' ? 'today.html' : 'dashboard.html';
    }, 250);
  };

  document.getElementById('btn-off-bio')?.addEventListener('click', async () => {
    const typed = (document.getElementById('off-id') as HTMLInputElement).value.trim().toLowerCase();
    const matchedUser = typed
      ? userManager.getUsers().find(u => u.email.toLowerCase() === typed || (u.staff_code || '').toLowerCase() === typed)
      : undefined;
    const res = await biometricAuth.authenticate(matchedUser?.email || officerBio?.email);
    if (!res.success || !res.user) {
      toast(res.error || 'Biometric not saved on this phone yet. Sign in once with password and keep Face ID checked.', 'info');
      return;
    }
    enterOfficerApp(res.user);
  });

  const handleOfficerSignIn = async () => {
    const idVal = (document.getElementById('off-id') as HTMLInputElement).value.trim();
    const pass = (document.getElementById('off-pass') as HTMLInputElement).value;
    if (!idVal || !pass) {
      toast('Enter your Officer ID (or email) and password', 'error');
      return;
    }
    const authRes = await userManager.verifyCredentials(idVal, pass);
    if (!authRes.success || !authRes.user) {
      if ((authRes.error || '').includes('No account') && !isCloudEnabled()) {
        toast('Officer profile not found on this phone. Ask your Owner to share your personal Officer Link.', 'error');
      } else {
        toast(authRes.error || 'Invalid Officer ID or password.', 'error');
      }
      return;
    }

    const user = authRes.user;
    const shouldEnroll = (document.getElementById('off-enroll-bio') as HTMLInputElement)?.checked;
    if (shouldEnroll && !biometricAuth.hasEnrolledForEmail(user.email)) {
      if (await biometricAuth.isSupported()) {
        const bioRes = await biometricAuth.enroll(user);
        if (bioRes.success) {
          toast('Face ID / Fingerprint linked to this phone!', 'success');
        }
      }
    }
    enterOfficerApp(user);
  };

  document.getElementById('btn-claim-invite')?.addEventListener('click', async () => {
    const passcode = (document.getElementById('inv-code') as HTMLInputElement).value.trim();
    const name = (document.getElementById('inv-name') as HTMLInputElement).value.trim();
    const phone = (document.getElementById('inv-phone') as HTMLInputElement).value.trim();
    const email = (document.getElementById('inv-email') as HTMLInputElement).value.trim().toLowerCase();
    const pass = (document.getElementById('inv-pass') as HTMLInputElement).value;

    const btn = document.getElementById('btn-claim-invite') as HTMLButtonElement | null;
    if (btn) { btn.disabled = true; btn.textContent = 'Activating...'; }
    const res = await inviteManager.claimInvite(inviteParam, passcode, email, pass, name, phone, sealedParam);
    if (!res.success || !res.user) {
      if (btn) { btn.disabled = false; btn.textContent = '🔐 Activate Officer ID & Start Shift'; }
      toast(res.error || 'Could not claim officer invite.', 'error');
      return;
    }
    enterOfficerApp(res.user);
  });

  document.getElementById('btn-off-signin')?.addEventListener('click', handleOfficerSignIn);
  document.getElementById('off-pass')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleOfficerSignIn();
    }
  });
}

(async () => {
  renderOfficerPortal();
  void cloudSync.pullDirectory();
})();
