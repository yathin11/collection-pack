import { createClient, SupabaseClient } from '@supabase/supabase-js';
import './style.css';

// -------------------------------------------------------------
// Types & Interfaces
// -------------------------------------------------------------
export type UserRole = 'admin' | 'owner' | 'collector';
export type UserStatus = 'pending' | 'approved' | 'rejected';

export interface StaffPermissions {
  can_collect: boolean;
  can_add_customer: boolean;
  can_view_ledger: boolean;
  can_delete: boolean;
  assigned_area?: string;
}

export const DEFAULT_OWNER_PERMISSIONS: StaffPermissions = {
  can_collect: true,
  can_add_customer: true,
  can_view_ledger: true,
  can_delete: true,
  assigned_area: '',
};

export const DEFAULT_COLLECTOR_PERMISSIONS: StaffPermissions = {
  can_collect: true,
  can_add_customer: true,
  can_view_ledger: true,
  can_delete: false,
  assigned_area: '',
};

export interface UserAccount {
  id: string;
  email: string;
  staff_code?: string; // e.g. OFF-01 for Collection Officers
  name: string;
  phone?: string;
  business_name?: string;
  password_hash?: string;
  role: UserRole;
  status: UserStatus;
  workspace_id: string | null;
  permissions?: StaffPermissions;
  created_at: string;
  approved_by?: string | null;
  approved_at?: string | null;
  email_verified?: boolean;
}

export interface ShiftPoint {
  lat: number;
  lng: number;
  at: string;
  label?: string;
}

export interface FieldShift {
  id: string;
  workspace_id: string;
  officer_id: string;
  officer_name: string;
  officer_code?: string;
  shift_date: string;
  status: 'active' | 'ended';
  started_at: string;
  start_place: string;
  start_lat?: number;
  start_lng?: number;
  ended_at?: string;
  end_place?: string;
  end_lat?: number;
  end_lng?: number;
  waypoints: ShiftPoint[];
  travelled_km: number;
  manual_km?: number;
  total_collected: number;
  receipt_count: number;
  cash_collected: number;
  upi_collected: number;
  bank_collected: number;
}

export function getUserPermissions(user?: UserAccount | null): StaffPermissions {
  if (!user) return DEFAULT_COLLECTOR_PERMISSIONS;
  if (user.role === 'owner' || user.role === 'admin') return DEFAULT_OWNER_PERMISSIONS;
  return {
    ...DEFAULT_COLLECTOR_PERMISSIONS,
    ...(user.permissions || {}),
    can_delete: false, // Collectors can never delete loans/records
  };
}

export interface Workspace {
  id: string;
  name: string;
  owner_id: string;
  owner_email: string;
  daily_on: boolean;
  weekly_on: boolean;
  currency: string;
  default_pay_mode?: PaymentMode;
  risk_threshold?: number;
  default_loan_mode?: 'daily' | 'weekly';
  default_int_type?: 'pct' | 'amt';
  default_int_val?: number;
  default_installments?: number;
  round_installment?: boolean;
  auto_lock_app?: boolean;
  created_at: string;
  cloud_sync: boolean;
  last_cloud_backup?: string | null;
}

// Backwards-compatibility alias
export type Org = Workspace;

export interface Customer {
  id: string;
  workspace_id?: string;
  org_id?: string;
  name: string;
  phone: string;
  area?: string;
  village?: string;
  address?: string;
  loc?: string;
  id_note?: string;
  guarantor?: string;
  notes?: string;
  created_at?: string;
}

export type PaymentMode = 'cash' | 'upi' | 'bank';
export type PaymentType = 'installment' | 'partial' | 'advance' | 'settlement' | 'penalty';

export const PAY_MODE_LABELS: Record<PaymentMode, string> = {
  cash: '💵 Cash',
  upi: '📱 UPI',
  bank: '🏦 Bank',
};

export const PAY_TYPE_LABELS: Record<PaymentType, string> = {
  installment: 'Installment',
  partial: 'Partial Payment',
  advance: 'Advance / Extra',
  settlement: 'Full Settlement',
  penalty: 'Late Fee / Penalty',
};

export const formatPayMode = (m?: PaymentMode | string) => PAY_MODE_LABELS[(m as PaymentMode) || 'cash'] || '💵 Cash';
export const formatPayType = (t?: PaymentType | string) => PAY_TYPE_LABELS[(t as PaymentType) || 'installment'] || 'Installment';

export interface Loan {
  id: string;
  workspace_id?: string;
  org_id?: string;
  customer_id: string;
  parent_loan_id?: string | null;
  loan_label?: string;
  mode: 'daily' | 'weekly';
  principal: number;
  int_type: 'pct' | 'amt';
  int_val: number;
  total: number;
  n: number;
  inst: number;
  start_date: string;
  created_at?: string;
}

export interface Payment {
  id: string;
  workspace_id?: string;
  org_id?: string;
  loan_id: string;
  amount: number;
  paid_on: string;
  pay_mode?: PaymentMode;
  pay_type?: PaymentType;
  by_user?: string;
  collected_by_name?: string;
  notes?: string;
  created_at?: string;
}

export interface PlanDay {
  id: string;
  workspace_id?: string;
  org_id?: string;
  day: string;
  loan_id: string;
}

export interface Row {
  l: Loan;
  c: Customer;
  paid: number;
  outstanding: number;
  pending: number;
  dueToday: boolean;
  risk: boolean;
  cleared: boolean;
  paidOn: number;
  progressPct: number;
  todayPayments: Payment[];
  parentLoan?: Loan;
  childCount: number;
}

// -------------------------------------------------------------
// Bank-Grade Cryptography: Salted PBKDF2, AES-256-GCM & Brute-Force Guard
// (Zero hardcoded admin emails or password hashes in client JS)
// -------------------------------------------------------------
export const LOCAL_ADMIN_VAULT_KEY = 'cm_local_admin_vault';
const RATE_LIMIT_KEY = 'cm_rate_limits';

// Compact pure-JS SHA-256 fallback when crypto.subtle is unavailable (e.g., HTTP LAN on mobile)
function sha256Fallback(ascii: string): string {
  const rightRotate = (value: number, amount: number) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words: number[] = [];
  const bytes = new TextEncoder().encode(ascii);
  const asciiBitLength = bytes.length * 8;
  const hash: number[] = [];
  const k: number[] = [];
  let primeCounter = 0;
  const isComposite: Record<number, number> = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  const msg = new Uint8Array(bytes.length + 1 + ((64 - ((bytes.length + 9) % 64)) % 64) + 8);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(msg.length - 8, Math.floor(asciiBitLength / maxWord), false);
  dv.setUint32(msg.length - 4, asciiBitLength >>> 0, false);
  for (let j = 0; j < msg.length; j += 64) {
    for (let i = 0; i < 16; i++) words[i] = dv.getUint32(j + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rightRotate(words[i - 15], 7) ^ rightRotate(words[i - 15], 18) ^ (words[i - 15] >>> 3);
      const s1 = rightRotate(words[i - 2], 17) ^ rightRotate(words[i - 2], 19) ^ (words[i - 2] >>> 10);
      words[i] = (words[i - 16] + s0 + words[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i++) {
      const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + k[i] + words[i]) | 0;
      const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    const vals = [a, b, c, d, e, f, g, h];
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + vals[i]) | 0;
  }
  for (let i = 0; i < 8; i++) result += (hash[i] >>> 0).toString(16).padStart(8, '0');
  return result;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function randomBytes(len = 16): Uint8Array {
  const arr = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(arr);
  else for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
  return arr;
}

export async function hashPassword(input: string): Promise<string> {
  if (!input) return '';
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      return bytesToHex(new Uint8Array(buf));
    }
  } catch {}
  return sha256Fallback(input);
}

/** Salted PBKDF2-HMAC-SHA256 (100,000 iterations) */
export async function hashPasswordSalted(password: string, existingSaltHex?: string): Promise<string> {
  if (!password) return '';
  const salt = existingSaltHex ? hexToBytes(existingSaltHex) : randomBytes(16);
  const saltHex = bytesToHex(salt);
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
      const derived = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: salt as BufferSource, iterations: 100000, hash: 'SHA-256' },
        baseKey,
        256
      );
      return `pb2$100000$${saltHex}$${bytesToHex(new Uint8Array(derived))}`;
    }
  } catch {}
  // Fallback stretched salted digest when crypto.subtle unavailable
  let h = saltHex + ':' + password;
  for (let i = 0; i < 500; i++) h = sha256Fallback(h + ':' + saltHex);
  return `pb2f$500$${saltHex}$${h}`;
}

export async function verifyPasswordHash(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;
  if (storedHash.startsWith('pb2$') || storedHash.startsWith('pb2f$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const saltHex = parts[2];
    const check = await hashPasswordSalted(password, saltHex);
    return check === storedHash;
  }
  const legacy = await hashPassword(password);
  return legacy === storedHash;
}

export async function encryptAES(plaintext: string, passphrase: string): Promise<string> {
  const bytes = new TextEncoder().encode(plaintext);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt as BufferSource, iterations: 50000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, aesKey, bytes);
    return `ENC1:${bytesToHex(salt)}:${bytesToHex(iv)}:${bytesToHex(new Uint8Array(cipher))}`;
  }
  throw new Error('Secure WebCrypto AES-GCM requires HTTPS');
}

export async function decryptAES(token: string, passphrase: string): Promise<string | null> {
  try {
    if (!token.startsWith('ENC1:')) return null;
    const [, saltHex, ivHex, cipherHex] = token.split(':');
    const salt = hexToBytes(saltHex);
    const iv = hexToBytes(ivHex);
    const cipher = hexToBytes(cipherHex);
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const aesKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt as BufferSource, iterations: 50000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, aesKey, cipher as BufferSource);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return null;
  }
}

export const rateLimiter = {
  _getMap(): Record<string, { count: number; lockedUntil: number }> {
    try { return JSON.parse(localStorage.getItem(RATE_LIMIT_KEY) || '{}'); } catch { return {}; }
  },
  check(scope: string): { allowed: boolean; waitSeconds: number; attempts: number } {
    const map = rateLimiter._getMap();
    const rec = map[scope];
    if (!rec) return { allowed: true, waitSeconds: 0, attempts: 0 };
    if (rec.lockedUntil && Date.now() < rec.lockedUntil) {
      return { allowed: false, waitSeconds: Math.ceil((rec.lockedUntil - Date.now()) / 1000), attempts: rec.count };
    }
    if (rec.lockedUntil && Date.now() >= rec.lockedUntil) {
      delete map[scope];
      localStorage.setItem(RATE_LIMIT_KEY, JSON.stringify(map));
      return { allowed: true, waitSeconds: 0, attempts: 0 };
    }
    return { allowed: true, waitSeconds: 0, attempts: rec.count };
  },
  recordFailure(scope: string, maxAttempts = 5, lockMs = 5 * 60 * 1000): { locked: boolean; remaining: number; waitSeconds: number } {
    const map = rateLimiter._getMap();
    const cur = map[scope] || { count: 0, lockedUntil: 0 };
    cur.count += 1;
    if (cur.count >= maxAttempts) {
      cur.lockedUntil = Date.now() + lockMs;
      map[scope] = cur;
      localStorage.setItem(RATE_LIMIT_KEY, JSON.stringify(map));
      return { locked: true, remaining: 0, waitSeconds: Math.ceil(lockMs / 1000) };
    }
    map[scope] = cur;
    localStorage.setItem(RATE_LIMIT_KEY, JSON.stringify(map));
    return { locked: false, remaining: maxAttempts - cur.count, waitSeconds: 0 };
  },
  reset(scope: string) {
    const map = rateLimiter._getMap();
    delete map[scope];
    localStorage.setItem(RATE_LIMIT_KEY, JSON.stringify(map));
  },
};

export interface LocalAdminVault {
  email: string;
  password_hash: string;
  created_at: string;
}

export const localAdminVault = {
  get(): LocalAdminVault | null {
    try {
      const raw = localStorage.getItem(LOCAL_ADMIN_VAULT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  },
  async setup(email: string, password: string): Promise<LocalAdminVault> {
    const vault: LocalAdminVault = {
      email: email.trim().toLowerCase(),
      password_hash: await hashPasswordSalted(password),
      created_at: new Date().toISOString(),
    };
    localStorage.setItem(LOCAL_ADMIN_VAULT_KEY, JSON.stringify(vault));
    return vault;
  },
  async verify(email: string, password: string): Promise<boolean> {
    const v = localAdminVault.get();
    if (!v || v.email !== email.trim().toLowerCase()) return false;
    return await verifyPasswordHash(password, v.password_hash);
  },
};

// -------------------------------------------------------------
// Supabase Client Setup (Safe & Fault-tolerant)
// -------------------------------------------------------------
const ENV_URL = (import.meta.env.VITE_SUPABASE_URL as string) || '';
const ENV_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || '';

export const getStoredCloudConfig = () => {
  return {
    url: localStorage.getItem('cm_cloud_url') || ENV_URL,
    key: localStorage.getItem('cm_cloud_key') || ENV_KEY,
  };
};

const isAdminRoute = (): boolean =>
  typeof location !== 'undefined' && /(?:^|\/)admin(?:\.html)?\/?$/i.test(location.pathname);

let _sb: SupabaseClient | null = null;
export const setStoredCloudConfig = (url: string, key: string) => {
  localStorage.setItem('cm_cloud_url', url.trim());
  localStorage.setItem('cm_cloud_key', key.trim());
  _sb = null;
};
export function getSupabase(): SupabaseClient | null {
  if (_sb) return _sb;
  const cfg = getStoredCloudConfig();
  if (cfg.url && cfg.key && !cfg.url.includes('YOUR-PROJECT') && cfg.url.startsWith('http')) {
    try {
      const storageKey = isAdminRoute() ? 'cm-sb-admin-auth' : 'cm-sb-client-auth';
      _sb = createClient(cfg.url, cfg.key, {
        auth: { persistSession: true, autoRefreshToken: true, storageKey },
      });
      return _sb;
    } catch (e) {
      console.warn('Supabase initialization failed:', e);
    }
  }
  return null;
}
export const isCloudEnabled = (): boolean => !!getSupabase();
export const sb = getSupabase() || createClient('https://mock-local.supabase.co', 'mock-key', { auth: { persistSession: false } });

// -------------------------------------------------------------
// Utilities & Formatting
// -------------------------------------------------------------
export const $ = (s: string) => document.querySelector(s) as HTMLElement;
export const $$ = (s: string) => Array.from(document.querySelectorAll(s)) as HTMLElement[];
export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
export const money = (n: number) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => iso(new Date());
export const addDays = (s: string, n: number) => {
  const d = new Date(s + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const formatDate = (s: string) => {
  if (!s) return '';
  const d = new Date(s + 'T00:00:00');
  return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const dd = (a: string, b: string) => Math.round((+new Date(b + 'T00:00:00') - +new Date(a + 'T00:00:00')) / 86400000);
export const stepOf = (l: Loan) => (l.mode === 'daily' ? 1 : 7);
export const endDate = (l: Loan) => addDays(l.start_date, Number(l.n) * stepOf(l));
export const wa = (phone: string, text: string) => {
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
  return cleanPhone ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(text)}` : '#';
};
export const uid = () => 'id_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36);

// -------------------------------------------------------------
// Modern Toast Notification System
// -------------------------------------------------------------
export function toast(msg: string, type: 'success' | 'error' | 'info' = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  const icons = { success: '✓', error: '✕', info: 'ℹ' };
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span class="toast-icon">${icons[type]}</span><span class="toast-msg">${esc(msg)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('fade-out');
    setTimeout(() => el.remove(), 300);
  }, 3200);
}

// -------------------------------------------------------------
// Theme Management
// -------------------------------------------------------------
export function initTheme() {
  const saved = localStorage.getItem('cm_theme');
  if (saved) {
    document.documentElement.setAttribute('data-theme', saved);
  } else {
    document.documentElement.setAttribute('data-theme', 'light');
  }
  if (typeof document !== 'undefined' && !document.getElementById('cm-font-loader')) {
    // Defer external font sheet past initial interactive paint so slow networks never stall UI
    setTimeout(() => {
      if (document.getElementById('cm-font-loader')) return;
      const link = document.createElement('link');
      link.id = 'cm-font-loader';
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap';
      document.head.appendChild(link);
    }, 0);
  }
}

export function toggleTheme(): string {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('cm_theme', next);
  return next;
}

// -------------------------------------------------------------
// Local Storage Keys & Cache Management
// -------------------------------------------------------------
export const LS_KEYS = {
  CURRENT_USER: 'cm_current_user',
  USERS_DIRECTORY: 'cm_users_directory',
  WORKSPACES: 'cm_workspaces',
  CURRENT_WORKSPACE: 'cm_current_workspace',
  CUSTOMERS: 'cm_customers',
  LOANS: 'cm_loans',
  PAYMENTS: 'cm_payments',
  PLAN_DAYS: 'cm_plan_days',
  SHIFTS: 'cm_shifts',
  SYNC_QUEUE: 'cm_sync_queue',
  INVITES: 'cm_invites',
  AUDIT_LOGS: 'cm_audit_logs',
};

export interface AuditLogEntry {
  id: string;
  workspace_id?: string | null;
  actor_id: string;
  actor_email?: string;
  actor_role?: string;
  action: string;
  target_id?: string;
  details?: Record<string, any>;
  created_at: string;
}

export interface OfficerInvite {
  id: string;
  workspace_id: string;
  business_name: string;
  staff_code: string;
  officer_name: string;
  invite_hash: string;
  permissions: StaffPermissions;
  created_by: string;
  used_at?: string | null;
  expires_at: string;
}

export const auditLog = {
  getLogs(wsId?: string): AuditLogEntry[] {
    try {
      const all: AuditLogEntry[] = JSON.parse(localStorage.getItem(LS_KEYS.AUDIT_LOGS) || '[]');
      return wsId ? all.filter(x => x.workspace_id === wsId) : all;
    } catch { return []; }
  },
  log(action: string, targetId = '', details: Record<string, any> = {}, overrideWsId?: string | null) {
    try {
      const curUser = userManager.getCurrentUser();
      const adm = adminSession.getAdminSession();
      const wsId = overrideWsId !== undefined ? overrideWsId : db.getCurrentWorkspace()?.id || curUser?.workspace_id || null;
      const entry: AuditLogEntry = {
        id: uid(),
        workspace_id: wsId,
        actor_id: curUser?.id || adm?.userId || 'anonymous',
        actor_email: curUser?.email || adm?.email || '',
        actor_role: curUser?.role || adm?.role || 'guest',
        action,
        target_id: targetId,
        details,
        created_at: new Date().toISOString(),
      };
      const all = auditLog.getLogs();
      all.unshift(entry);
      localStorage.setItem(LS_KEYS.AUDIT_LOGS, JSON.stringify(all.slice(0, 400)));
      const client = getSupabase();
      if (client && (curUser || adm)) {
        void client.from('audit_logs').insert({
          id: entry.id,
          workspace_id: entry.workspace_id,
          actor_id: entry.actor_id,
          actor_email: entry.actor_email,
          actor_role: entry.actor_role,
          action: entry.action,
          target_id: entry.target_id,
          details: entry.details,
        });
      }
    } catch {}
  },
};

export function clearAllBrowserData(reload = true) {
  try {
    const keys = [
      'cm_auth_session',
      'cm_admin_session',
      'cm_current_user',
      'cm_users_directory',
      'cm_workspaces',
      'cm_current_workspace',
      'cm_customers',
      'cm_loans',
      'cm_payments',
      'cm_plan_days',
      'cm_shifts',
      'cm_sync_queue',
      'cm_invites',
      'cm_audit_logs',
      'cm_biometric_creds',
      'cm_quick_pins',
      'cm_app_locked',
      'cm_app_hidden_at',
      'cm_local_admin_vault',
      'cm_rate_limits',
      'cm_theme',
      'cm_cloud_url',
      'cm_cloud_key',
      'cm-sb-admin-auth',
      'cm-sb-client-auth',
    ];
    keys.forEach(k => localStorage.removeItem(k));
    Object.keys(localStorage).filter(k => k.startsWith('sb-')).forEach(k => localStorage.removeItem(k));
    sessionStorage.clear();
  } catch (e) {
    console.error('Clear error:', e);
  }
  if (reload) {
    location.href = 'index.html?cleared=1';
  }
}

// -------------------------------------------------------------
// Active Authenticated Session Engines (Strictly Isolated Roles)
// -------------------------------------------------------------
export interface ActiveSession {
  userId: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  token: string;
  authenticatedAt: number;
}

export const adminSession = {
  startAdminSession(email: string, userId = 'user_super_admin'): ActiveSession {
    const session: ActiveSession = {
      userId,
      email: email.trim().toLowerCase(),
      role: 'admin',
      status: 'approved',
      token: 'adm_' + bytesToHex(randomBytes(16)),
      authenticatedAt: Date.now(),
    };
    localStorage.setItem('cm_admin_session', JSON.stringify(session));
    return session;
  },

  getAdminSession(): ActiveSession | null {
    const raw = localStorage.getItem('cm_admin_session');
    if (!raw) return null;
    try {
      const sess: ActiveSession = JSON.parse(raw);
      if (sess.role !== 'admin' || !sess.email || !sess.token) return null;
      if (!isCloudEnabled() || sess.userId === 'user_local_admin') {
        const v = localAdminVault.get();
        if (!v || v.email !== sess.email.toLowerCase()) return null;
      }
      if (Date.now() - sess.authenticatedAt > 12 * 3600 * 1000) {
        adminSession.endAdminSession();
        return null;
      }
      return sess;
    } catch {
      return null;
    }
  },

  endAdminSession() {
    localStorage.removeItem('cm_admin_session');
    localStorage.removeItem('cm-sb-admin-auth');
    try {
      if (isAdminRoute()) void getSupabase()?.auth.signOut({ scope: 'local' });
    } catch {}
  },
};

export const authSession = {
  startSession(user: UserAccount): ActiveSession {
    const session: ActiveSession = {
      userId: user.id,
      email: user.email.toLowerCase(),
      role: user.role,
      status: user.status,
      token: 'sess_' + Math.random().toString(36).slice(2) + Date.now().toString(36),
      authenticatedAt: Date.now(),
    };
    localStorage.setItem('cm_auth_session', JSON.stringify(session));
    sessionStorage.setItem('cm_auth_session', JSON.stringify(session));
    localStorage.setItem(LS_KEYS.CURRENT_USER, JSON.stringify(user));
    return session;
  },

  getActiveSession(): ActiveSession | null {
    const raw = localStorage.getItem('cm_auth_session') || sessionStorage.getItem('cm_auth_session');
    if (!raw) return null;
    try {
      const sess: ActiveSession = JSON.parse(raw);
      // Valid for 30 days of persistent mobile & desktop session
      if (Date.now() - sess.authenticatedAt > 30 * 86400000) {
        authSession.endSession();
        return null;
      }
      return sess;
    } catch {
      return null;
    }
  },

  endSession() {
    localStorage.removeItem('cm_auth_session');
    sessionStorage.removeItem('cm_auth_session');
    localStorage.removeItem(LS_KEYS.CURRENT_USER);
    localStorage.removeItem(LS_KEYS.CURRENT_WORKSPACE);
  },

  isAuthenticated(): boolean {
    const sess = authSession.getActiveSession();
    return !!(sess && sess.userId && sess.status === 'approved');
  },
};

// -------------------------------------------------------------
// Biometric Authentication (WebAuthn Face ID / Fingerprint) & Quick PIN
// -------------------------------------------------------------
const BIO_STORAGE_KEY = 'cm_biometric_creds';
const PIN_STORAGE_KEY = 'cm_quick_pins';
const APP_LOCK_KEY = 'cm_app_locked';
const APP_UNLOCKED_SESSION_KEY = 'cm_app_session_unlocked';
const APP_HIDDEN_AT_KEY = 'cm_app_hidden_at';

// -------------------------------------------------------------
// Progressive Web App (PWA) Installer & Service Worker Bridge
// -------------------------------------------------------------
let _deferredInstallPrompt: any = null;
let _swInitialized = false;

export const pwaManager = {
  init() {
    if (_swInitialized) return;
    _swInitialized = true;
    window.addEventListener('beforeinstallprompt', (e: Event) => {
      e.preventDefault();
      _deferredInstallPrompt = e;
      window.dispatchEvent(new CustomEvent('cm:install-ready'));
    });
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  },
  isStandalone(): boolean {
    return (
      (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      (typeof navigator !== 'undefined' && (navigator as any).standalone === true)
    );
  },
  canInstall(): boolean {
    return !!_deferredInstallPrompt;
  },
  async promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    if (!_deferredInstallPrompt) return 'unavailable';
    try {
      _deferredInstallPrompt.prompt();
      const choice = await _deferredInstallPrompt.userChoice;
      _deferredInstallPrompt = null;
      return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
    } catch {
      return 'dismissed';
    }
  },
};

function bufToB64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let str = '';
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlToBuf(b64: string): Uint8Array {
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export interface BiometricRecord {
  email: string;
  userId: string;
  name: string;
  role: UserRole;
  credId: string;
  enrolledAt: string;
}

export const biometricAuth = {
  async isSupported(): Promise<boolean> {
    try {
      if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
      if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') return true;
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      return false;
    }
  },

  getEnrolledRecords(): BiometricRecord[] {
    try {
      return JSON.parse(localStorage.getItem(BIO_STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  },

  hasEnrolledForEmail(email?: string): boolean {
    const recs = biometricAuth.getEnrolledRecords();
    if (!email) return recs.length > 0;
    return recs.some(r => r.email.toLowerCase() === email.trim().toLowerCase());
  },

  async enroll(user: UserAccount): Promise<{ success: boolean; error?: string }> {
    try {
      const supported = await biometricAuth.isSupported();
      if (!supported) {
        return { success: false, error: 'Face ID / Fingerprint requires HTTPS and a biometric-capable device.' };
      }
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userIdBytes = new TextEncoder().encode(user.id);
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'Collection Manager', id: location.hostname },
          user: {
            id: userIdBytes,
            name: user.email.toLowerCase(),
            displayName: user.name || user.email,
          },
          pubKeyCredParams: [
            { alg: -7, type: 'public-key' },
            { alg: -257, type: 'public-key' },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (!cred) return { success: false, error: 'Biometric enrollment cancelled.' };

      const recs = biometricAuth.getEnrolledRecords().filter(r => r.email.toLowerCase() !== user.email.toLowerCase());
      recs.push({
        email: user.email.toLowerCase(),
        userId: user.id,
        name: user.name,
        role: user.role,
        credId: bufToB64Url(cred.rawId),
        enrolledAt: new Date().toISOString(),
      });
      localStorage.setItem(BIO_STORAGE_KEY, JSON.stringify(recs));
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Biometric setup cancelled or unavailable.' };
    }
  },

  removeEnrollment(email: string) {
    const recs = biometricAuth.getEnrolledRecords().filter(r => r.email.toLowerCase() !== email.toLowerCase());
    localStorage.setItem(BIO_STORAGE_KEY, JSON.stringify(recs));
  },

  async authenticate(preferredEmail?: string): Promise<{ success: boolean; user?: UserAccount; error?: string }> {
    try {
      const recs = biometricAuth.getEnrolledRecords();
      if (!recs.length) {
        return { success: false, error: 'No Face ID / Fingerprint enrolled on this device yet.' };
      }
      const targetRecs = preferredEmail
        ? recs.filter(r => r.email.toLowerCase() === preferredEmail.trim().toLowerCase())
        : recs;
      const allowList = (targetRecs.length ? targetRecs : recs).map(r => ({
        id: b64UrlToBuf(r.credId) as BufferSource,
        type: 'public-key' as const,
        transports: ['internal' as AuthenticatorTransport],
      }));

      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge,
          rpId: location.hostname,
          allowCredentials: allowList,
          userVerification: 'required',
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (!assertion) return { success: false, error: 'Biometric verification cancelled.' };

      const matchedId = bufToB64Url(assertion.rawId);
      const matched = recs.find(r => r.credId === matchedId) || targetRecs[0] || recs[0];
      const user = userManager.getUsers().find(u => u.id === matched.userId || u.email.toLowerCase() === matched.email.toLowerCase());

      if (!user) return { success: false, error: 'Account directory not found on this device. Please sign in with email & password.' };
      if (user.status !== 'approved') return { success: false, error: 'Account is currently pending or suspended.' };

      authSession.startSession(user);
      localStorage.removeItem(APP_LOCK_KEY);
      sessionStorage.setItem(APP_UNLOCKED_SESSION_KEY, '1');
      return { success: true, user };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Face ID / Fingerprint verification failed.' };
    }
  },

  // 4-6 Digit Device PIN Lock (Salted PBKDF2 + Brute-Force Rate Limit)
  async setPin(userId: string, pin: string): Promise<boolean> {
    if (!/^\d{4,6}$/.test(pin)) return false;
    const hash = await hashPasswordSalted(userId + ':' + pin);
    const map = JSON.parse(localStorage.getItem(PIN_STORAGE_KEY) || '{}');
    map[userId] = hash;
    localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(map));
    rateLimiter.reset('pin:' + userId);
    return true;
  },

  hasPin(userId: string): boolean {
    try {
      const map = JSON.parse(localStorage.getItem(PIN_STORAGE_KEY) || '{}');
      return !!map[userId];
    } catch { return false; }
  },

  removePin(userId: string) {
    try {
      const map = JSON.parse(localStorage.getItem(PIN_STORAGE_KEY) || '{}');
      delete map[userId];
      localStorage.setItem(PIN_STORAGE_KEY, JSON.stringify(map));
    } catch {}
  },

  async verifyPin(userId: string, pin: string): Promise<boolean> {
    try {
      if (!/^\d{4,6}$/.test(pin)) return false;
      const rl = rateLimiter.check('pin:' + userId);
      if (!rl.allowed) return false;
      const map = JSON.parse(localStorage.getItem(PIN_STORAGE_KEY) || '{}');
      if (!map[userId]) return false;
      const ok = await verifyPasswordHash(userId + ':' + pin, map[userId]);
      if (ok) {
        rateLimiter.reset('pin:' + userId);
        return true;
      }
      const fail = rateLimiter.recordFailure('pin:' + userId, 5, 5 * 60 * 1000);
      if (fail.locked) auditLog.log('security_pin_lockout', userId, { waitSeconds: fail.waitSeconds });
      return false;
    } catch { return false; }
  },

  lockApp() {
    localStorage.setItem(APP_LOCK_KEY, '1');
    sessionStorage.removeItem(APP_UNLOCKED_SESSION_KEY);
  },

  isAppLocked(): boolean {
    return localStorage.getItem(APP_LOCK_KEY) === '1' || sessionStorage.getItem(APP_UNLOCKED_SESSION_KEY) !== '1';
  },

  markSessionUnlocked() {
    localStorage.removeItem(APP_LOCK_KEY);
    sessionStorage.setItem(APP_UNLOCKED_SESSION_KEY, '1');
  },

  unlockApp() {
    localStorage.removeItem(APP_LOCK_KEY);
    sessionStorage.setItem(APP_UNLOCKED_SESSION_KEY, '1');
  },
};

// -------------------------------------------------------------
// Multi-Device Cloud & Offline-Queue Sync Engine
// -------------------------------------------------------------
const withTimeout = <T>(p: PromiseLike<T>, ms = 3500): Promise<T | null> =>
  Promise.race([Promise.resolve(p), new Promise<null>(res => setTimeout(() => res(null), ms))]);

export interface SyncQueueItem {
  key: string; // table + ':' + id
  table: 'cm_users' | 'cm_workspaces' | 'cm_customers' | 'cm_loans' | 'cm_payments' | 'cm_plan_days' | 'cm_shifts';
  op: 'upsert' | 'delete';
  id: string;
  row?: Record<string, any>;
  ts: number;
}

let _flushRunning = false;

export const cloudSync = {
  getQueue(): SyncQueueItem[] {
    try { return JSON.parse(localStorage.getItem(LS_KEYS.SYNC_QUEUE) || '[]'); } catch { return []; }
  },

  setQueue(q: SyncQueueItem[]) {
    localStorage.setItem(LS_KEYS.SYNC_QUEUE, JSON.stringify(q));
  },

  pendingCount(): number {
    return cloudSync.getQueue().length;
  },

  enqueue(item: Omit<SyncQueueItem, 'key' | 'ts'>) {
    const q = cloudSync.getQueue();
    const key = `${item.table}:${item.id}`;
    const idx = q.findIndex(x => x.key === key);
    const entry: SyncQueueItem = { ...item, key, ts: Date.now() };
    if (idx >= 0) q[idx] = entry;
    else q.push(entry);
    cloudSync.setQueue(q);
    void cloudSync.flushQueue();
  },

  async flushQueue(): Promise<number> {
    if (_flushRunning) return 0;
    const client = getSupabase();
    if (!client) return 0;
    const q = cloudSync.getQueue();
    if (!q.length) return 0;
    // Do not block page load on unauthenticated RLS-protected writes
    try {
      const sessRes = await withTimeout(client.auth.getSession(), 800);
      if (!sessRes?.data?.session) return 0;
    } catch {
      return 0;
    }
    _flushRunning = true;
    let pushed = 0;
    const remaining: SyncQueueItem[] = [];
    try {
      for (let i = 0; i < q.length; i += 6) {
        const batch = q.slice(i, i + 6);
        await Promise.all(batch.map(async (item) => {
          try {
            if (item.op === 'upsert' && item.row) {
              const res = await withTimeout(client.from(item.table).upsert(item.row), 2500);
              if (!res || res.error) remaining.push(item);
              else pushed++;
            } else if (item.op === 'delete') {
              const res = await withTimeout(client.from(item.table).delete().eq('id', item.id), 2500);
              if (!res || res.error) remaining.push(item);
              else pushed++;
            }
          } catch {
            remaining.push(item);
          }
        }));
      }
      // Preserve any newly queued entries written while flushing
      const latestMap = new Map(remaining.map(r => [r.key, r]));
      const currentQ = cloudSync.getQueue();
      for (const cur of currentQ) {
        if (cur.ts > (q.find(x => x.key === cur.key)?.ts || 0)) {
          latestMap.set(cur.key, cur);
        }
      }
      cloudSync.setQueue(Array.from(latestMap.values()));
    } finally {
      _flushRunning = false;
    }
    return pushed;
  },

  async pushUser(user: UserAccount) {
    // NEVER store or upload password hashes to Postgres tables (Supabase Auth handles credentials server-side)
    const row = {
      id: user.id,
      email: user.email.toLowerCase(),
      staff_code: user.staff_code || null,
      name: user.name,
      phone: user.phone || '',
      business_name: user.business_name || '',
      role: user.role,
      status: user.status,
      workspace_id: user.workspace_id,
      permissions: user.permissions || null,
      created_at: user.created_at,
      approved_by: user.approved_by || null,
      approved_at: user.approved_at || null,
      email_verified: !!user.email_verified,
    };
    cloudSync.enqueue({ table: 'cm_users', op: 'upsert', id: user.id, row });
  },

  async deleteUser(userId: string) {
    cloudSync.enqueue({ table: 'cm_users', op: 'delete', id: userId });
  },

  async pushWorkspace(ws: Workspace) {
    const row = {
      id: ws.id,
      name: ws.name,
      owner_id: ws.owner_id,
      owner_email: ws.owner_email,
      daily_on: ws.daily_on,
      weekly_on: ws.weekly_on,
      currency: ws.currency || 'INR',
      default_pay_mode: ws.default_pay_mode || 'cash',
      risk_threshold: ws.risk_threshold || 3,
      default_loan_mode: ws.default_loan_mode || 'daily',
      default_int_type: ws.default_int_type || 'pct',
      default_int_val: ws.default_int_val ?? 10,
      default_installments: ws.default_installments ?? 50,
      round_installment: !!ws.round_installment,
      auto_lock_app: ws.auto_lock_app !== false,
      created_at: ws.created_at,
      cloud_sync: true,
      last_cloud_backup: ws.last_cloud_backup || null,
    };
    cloudSync.enqueue({ table: 'cm_workspaces', op: 'upsert', id: ws.id, row });
  },

  async pushCustomer(c: Customer) {
    const wsId = c.workspace_id || c.org_id || '';
    if (!wsId) return;
    cloudSync.enqueue({
      table: 'cm_customers',
      op: 'upsert',
      id: c.id,
      row: {
        id: c.id,
        workspace_id: wsId,
        org_id: wsId,
        name: c.name,
        phone: c.phone,
        area: c.area || '',
        village: c.village || '',
        address: c.address || '',
        loc: c.loc || '',
        id_note: c.id_note || '',
        guarantor: c.guarantor || '',
        notes: c.notes || '',
        created_at: c.created_at || new Date().toISOString(),
      },
    });
  },

  async pushLoan(l: Loan) {
    const wsId = l.workspace_id || l.org_id || '';
    if (!wsId) return;
    cloudSync.enqueue({
      table: 'cm_loans',
      op: 'upsert',
      id: l.id,
      row: {
        id: l.id,
        workspace_id: wsId,
        org_id: wsId,
        customer_id: l.customer_id,
        parent_loan_id: l.parent_loan_id || null,
        loan_label: l.loan_label || 'Main Loan',
        mode: l.mode,
        principal: Number(l.principal),
        int_type: l.int_type,
        int_val: Number(l.int_val || 0),
        total: Number(l.total),
        n: Number(l.n),
        inst: Number(l.inst),
        start_date: l.start_date,
        created_at: l.created_at || new Date().toISOString(),
      },
    });
  },

  async pushPayment(p: Payment) {
    const wsId = p.workspace_id || p.org_id || '';
    if (!wsId) return;
    cloudSync.enqueue({
      table: 'cm_payments',
      op: 'upsert',
      id: p.id,
      row: {
        id: p.id,
        workspace_id: wsId,
        org_id: wsId,
        loan_id: p.loan_id,
        paid_on: p.paid_on,
        amount: Number(p.amount),
        pay_mode: p.pay_mode || 'cash',
        pay_type: p.pay_type || 'installment',
        by_user: p.by_user || null,
        collected_by_name: p.collected_by_name || '',
        notes: p.notes || '',
        created_at: p.created_at || new Date().toISOString(),
      },
    });
  },

  async pushPlanDay(p: PlanDay) {
    const wsId = p.workspace_id || p.org_id || '';
    if (!wsId) return;
    cloudSync.enqueue({
      table: 'cm_plan_days',
      op: 'upsert',
      id: p.id,
      row: { id: p.id, workspace_id: wsId, org_id: wsId, day: p.day, loan_id: p.loan_id },
    });
  },

  async pullDirectory(): Promise<boolean> {
    const client = getSupabase();
    if (!client) return false;
    try {
      await cloudSync.flushQueue();
      const res = await withTimeout(
        Promise.all([
          client.from('cm_users').select('*'),
          client.from('cm_workspaces').select('*'),
        ]),
        3500
      );
      if (!res) return false;
      const [uRes, wRes] = res;
      if (uRes.data && Array.isArray(uRes.data)) {
        const localUsers = userManager.getUsers();
        const mergedMap = new Map<string, UserAccount>(localUsers.map(u => [u.id, u]));
        uRes.data.forEach((ru: any) => {
          if (ru.role !== 'admin') {
            const prev = mergedMap.get(ru.id);
            mergedMap.set(ru.id, { ...(prev || {}), ...ru } as UserAccount);
          }
        });
        localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(Array.from(mergedMap.values())));
      }
      if (wRes.data && Array.isArray(wRes.data)) {
        const localWs = db.getWorkspaces();
        const wsMap = new Map<string, Workspace>(localWs.map(w => [w.id, w]));
        wRes.data.forEach((rw: any) => wsMap.set(rw.id, { ...wsMap.get(rw.id), ...rw } as Workspace));
        localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(Array.from(wsMap.values())));
        const cur = localStorage.getItem(LS_KEYS.CURRENT_WORKSPACE);
        if (cur) {
          try {
            const parsed: Workspace = JSON.parse(cur);
            const updated = wsMap.get(parsed.id);
            if (updated) localStorage.setItem(LS_KEYS.CURRENT_WORKSPACE, JSON.stringify(updated));
          } catch {}
        }
      }
      return !uRes.error && !wRes.error;
    } catch {
      return false;
    }
  },

  async pullWorkspaceData(wsId: string): Promise<boolean> {
    const client = getSupabase();
    if (!client || !wsId) return false;
    try {
      await cloudSync.flushQueue();
      const res = await withTimeout(
        Promise.all([
          client.from('cm_customers').select('*').eq('workspace_id', wsId),
          client.from('cm_loans').select('*').eq('workspace_id', wsId),
          client.from('cm_payments').select('*').eq('workspace_id', wsId),
          client.from('cm_plan_days').select('*').eq('workspace_id', wsId),
          client.from('cm_shifts').select('*').eq('workspace_id', wsId),
          client.from('cm_workspaces').select('*').eq('id', wsId),
        ]),
        3500
      );
      if (!res) return false;
      const [cRes, lRes, pRes, plRes, shRes, wRes] = res;
      if (cRes.error && lRes.error && pRes.error) return false;

      const queue = cloudSync.getQueue();
      const mergeTable = (lsKey: string, tableName: SyncQueueItem['table'], cloudRows: any[] | null | undefined, isWsScoped = true) => {
        if (!Array.isArray(cloudRows)) return false;
        const allLocal: any[] = (() => { try { return JSON.parse(localStorage.getItem(lsKey) || '[]'); } catch { return []; } })();
        const otherWs = allLocal.filter(x => (isWsScoped ? (x.workspace_id || x.org_id) !== wsId : x.workspace_id !== wsId));
        const curWsBefore = allLocal.filter(x => (isWsScoped ? (x.workspace_id || x.org_id) === wsId : x.workspace_id === wsId));
        const deletedIds = new Set(queue.filter(q => q.table === tableName && q.op === 'delete').map(q => q.id));
        const pendingUpserts = queue.filter(q => q.table === tableName && q.op === 'upsert' && q.row);

        const mergedWsMap = new Map<string, any>();
        cloudRows.forEach(r => {
          if (!deletedIds.has(r.id)) mergedWsMap.set(r.id, { ...r, workspace_id: wsId, org_id: wsId });
        });
        pendingUpserts.forEach(q => {
          if ((q.row?.workspace_id || q.row?.org_id) === wsId) mergedWsMap.set(q.id, q.row);
        });
        const mergedWs = Array.from(mergedWsMap.values());
        const beforeStr = JSON.stringify(curWsBefore);
        const afterStr = JSON.stringify(mergedWs);
        if (beforeStr === afterStr) return false;
        localStorage.setItem(lsKey, JSON.stringify([...otherWs, ...mergedWs]));
        return true;
      };

      let anyChanged = false;
      if (!cRes.error && mergeTable(LS_KEYS.CUSTOMERS, 'cm_customers', cRes.data)) anyChanged = true;
      if (!lRes.error && mergeTable(LS_KEYS.LOANS, 'cm_loans', lRes.data)) anyChanged = true;
      if (!pRes.error && mergeTable(LS_KEYS.PAYMENTS, 'cm_payments', pRes.data)) anyChanged = true;
      if (!plRes.error && mergeTable(LS_KEYS.PLAN_DAYS, 'cm_plan_days', plRes.data)) anyChanged = true;
      if (!shRes.error && mergeTable(LS_KEYS.SHIFTS, 'cm_shifts', shRes.data, false)) anyChanged = true;

      if (!wRes.error && wRes.data && wRes.data.length) {
        const remoteWs = wRes.data[0] as Workspace;
        const allWs = db.getWorkspaces();
        const idx = allWs.findIndex(w => w.id === wsId);
        if (idx >= 0) {
          allWs[idx] = { ...allWs[idx], ...remoteWs, cloud_sync: true };
          localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(allWs));
          localStorage.setItem(LS_KEYS.CURRENT_WORKSPACE, JSON.stringify(allWs[idx]));
        }
      }

      if (anyChanged) {
        window.dispatchEvent(new CustomEvent('cm:data-updated'));
      }
      return true;
    } catch {
      return false;
    }
  },

  async checkHealth(): Promise<{ configured: boolean; reachable: boolean; url: string; reason?: string }> {
    const cfg = getStoredCloudConfig();
    if (!cfg.url || !cfg.key || cfg.url.includes('YOUR-PROJECT') || !cfg.url.startsWith('http')) {
      return { configured: false, reachable: false, url: '', reason: 'Not configured' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3200);
    try {
      const res = await fetch(`${cfg.url.replace(/\/+$/, '')}/auth/v1/health`, {
        headers: { apikey: cfg.key },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok || res.status === 401 || res.status === 403) {
        return { configured: true, reachable: true, url: cfg.url };
      }
      return { configured: true, reachable: false, url: cfg.url, reason: `HTTP ${res.status}` };
    } catch (err: any) {
      clearTimeout(timer);
      return {
        configured: true,
        reachable: false,
        url: cfg.url,
        reason: err?.name === 'AbortError' ? 'Connection timed out' : 'Host unreachable / DNS error',
      };
    }
  },

  async syncNow(wsId?: string): Promise<boolean> {
    const id = wsId || db.getCurrentWorkspace()?.id;
    await cloudSync.flushQueue();
    const okDir = await cloudSync.pullDirectory();
    const okWs = id ? await cloudSync.pullWorkspaceData(id) : okDir;
    return okDir || okWs;
  },

  async pushShift(shift: FieldShift) {
    cloudSync.enqueue({ table: 'cm_shifts', op: 'upsert', id: shift.id, row: shift });
  },

  // Zero-Config Portable Sync Link (Laptop -> Phone instant transfer even without Supabase)
  exportSyncBundle(onlyWsId?: string): string {
    const users = userManager.getUsers().filter(u => !onlyWsId || u.workspace_id === onlyWsId);
    const workspaces = db.getWorkspaces().filter(w => !onlyWsId || w.id === onlyWsId);
    const wsIds = new Set(workspaces.map(w => w.id));
    const filterByWs = (key: string) => {
      try {
        return JSON.parse(localStorage.getItem(key) || '[]').filter((x: any) => !onlyWsId || wsIds.has(x.workspace_id || x.org_id));
      } catch { return []; }
    };
    const payload = {
      v: 3,
      u: users,
      w: workspaces,
      c: filterByWs(LS_KEYS.CUSTOMERS),
      l: filterByWs(LS_KEYS.LOANS),
      p: filterByWs(LS_KEYS.PAYMENTS),
      d: filterByWs(LS_KEYS.PLAN_DAYS),
      s: filterByWs(LS_KEYS.SHIFTS),
    };
    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },

  importSyncBundle(token: string): { ok: boolean; count: number } {
    try {
      const pad = token.length % 4 ? '='.repeat(4 - (token.length % 4)) : '';
      const bin = atob((token + pad).replace(/-/g, '+').replace(/_/g, '/'));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const data = JSON.parse(new TextDecoder().decode(bytes));
      if (!data || !Array.isArray(data.u)) return { ok: false, count: 0 };

      const mergeList = (key: string, incoming: any[]) => {
        if (!Array.isArray(incoming) || !incoming.length) return;
        const cur = JSON.parse(localStorage.getItem(key) || '[]');
        const map = new Map(cur.map((item: any) => [item.id, item]));
        incoming.forEach(item => map.set(item.id, item));
        localStorage.setItem(key, JSON.stringify(Array.from(map.values())));
      };

      mergeList(LS_KEYS.USERS_DIRECTORY, data.u);
      mergeList(LS_KEYS.WORKSPACES, data.w || []);
      mergeList(LS_KEYS.CUSTOMERS, data.c || []);
      mergeList(LS_KEYS.LOANS, data.l || []);
      mergeList(LS_KEYS.PAYMENTS, data.p || []);
      mergeList(LS_KEYS.PLAN_DAYS, data.d || []);
      mergeList(LS_KEYS.SHIFTS, data.s || []);
      return { ok: true, count: data.u.length };
    } catch {
      return { ok: false, count: 0 };
    }
  },
};

export const inviteManager = {
  getInvites(wsId?: string): OfficerInvite[] {
    try {
      const all: OfficerInvite[] = JSON.parse(localStorage.getItem(LS_KEYS.INVITES) || '[]');
      return wsId ? all.filter(i => i.workspace_id === wsId) : all;
    } catch { return []; }
  },

  async createInvite(
    owner: UserAccount,
    ws: Workspace,
    officerName: string,
    staffCode: string,
    passcode: string,
    permissions: StaffPermissions
  ): Promise<{ success: boolean; invite?: OfficerInvite; shareUrl?: string; error?: string }> {
    const cleanCode = (staffCode || '').trim().toUpperCase();
    const cleanPass = (passcode || '').trim();
    if (!officerName.trim() || !cleanCode || cleanPass.length < 4) {
      return { success: false, error: 'Officer Name, Officer ID, and a 4+ char Invite Passcode are required.' };
    }
    const existingStaff = userManager.getWorkspaceStaff(ws.id);
    if (existingStaff.some(x => (x.staff_code || '').toUpperCase() === cleanCode)) {
      return { success: false, error: `Officer ID ${cleanCode} already exists.` };
    }

    const inviteHash = await hashPassword(cleanPass);
    const invite: OfficerInvite = {
      id: 'inv_' + bytesToHex(randomBytes(8)),
      workspace_id: ws.id,
      business_name: ws.name,
      staff_code: cleanCode,
      officer_name: officerName.trim(),
      invite_hash: inviteHash,
      permissions: { ...permissions, can_delete: false },
      created_by: owner.id,
      used_at: null,
      expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    };

    const all = inviteManager.getInvites();
    all.push(invite);
    localStorage.setItem(LS_KEYS.INVITES, JSON.stringify(all));

    const client = getSupabase();
    if (client) {
      try {
        await client.from('cm_invites').insert({
          id: invite.id,
          workspace_id: invite.workspace_id,
          business_name: invite.business_name,
          staff_code: invite.staff_code,
          officer_name: invite.officer_name,
          invite_hash: invite.invite_hash,
          permissions: invite.permissions,
          created_by: owner.id,
          expires_at: invite.expires_at,
        });
      } catch (e) { console.warn('Invite push skipped:', e); }
    }

    auditLog.log('create_officer_invite', invite.id, { staff_code: cleanCode, officer_name: officerName.trim() }, ws.id);

    // Zero customer/loan PII in URL — only non-sensitive invite reference & encrypted metadata when HTTPS available
    const base = location.origin + location.pathname.replace(/[^/]*$/, 'officer.html');
    let url = `${base}?invite=${encodeURIComponent(invite.id)}&id=${encodeURIComponent(cleanCode)}&biz=${encodeURIComponent(ws.name)}`;
    try {
      const sealed = await encryptAES(JSON.stringify({ inv: invite, ws: { id: ws.id, name: ws.name, daily_on: ws.daily_on, weekly_on: ws.weekly_on, owner_id: ws.owner_id, owner_email: ws.owner_email, currency: ws.currency, created_at: ws.created_at, cloud_sync: ws.cloud_sync } }), cleanPass);
      url += `&sec=${encodeURIComponent(sealed)}`;
    } catch { /* fallback to server invite lookup */ }
    return { success: true, invite, shareUrl: url };
  },

  async claimInvite(
    inviteId: string,
    passcode: string,
    email: string,
    password: string,
    officerName: string,
    phone = '',
    sealedToken = ''
  ): Promise<{ success: boolean; user?: UserAccount; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = passcode.trim();
    if (!cleanEmail || password.length < 6 || !cleanPass) {
      return { success: false, error: 'Valid email, password (min 6 chars), and invite code are required.' };
    }

    const client = getSupabase();
    if (client) {
      // Server-verified signup + atomic invite claim RPC
      const invHash = await hashPassword(cleanPass);
      const { data: signData, error: signErr } = await client.auth.signUp({ email: cleanEmail, password });
      if (signErr && !signErr.message.toLowerCase().includes('already')) {
        return { success: false, error: signErr.message };
      }
      if (!signData?.session) {
        const { error: inErr } = await client.auth.signInWithPassword({ email: cleanEmail, password });
        if (inErr) return { success: false, error: inErr.message || 'Check your email confirmation or password.' };
      }
      const { data: rpcRes, error: rpcErr } = await client.rpc('claim_officer_invite', {
        p_invite_id: inviteId,
        p_invite_hash: invHash,
        p_name: officerName.trim(),
        p_phone: phone.trim(),
      });
      if (rpcErr || !rpcRes?.ok) {
        return { success: false, error: rpcErr?.message || rpcRes?.error || 'Could not claim officer invite.' };
      }
      await cloudSync.pullDirectory();
      const { data: uData } = await client.auth.getUser();
      const uidAuth = uData?.user?.id || '';
      const profRes = await client.from('cm_users').select('*').eq('id', uidAuth).single();
      const user = profRes.data as UserAccount;
      if (user) {
        if (user.workspace_id) {
          const wsRes = await withTimeout(client.from('cm_workspaces').select('*').eq('id', user.workspace_id).single(), 3000);
          if (wsRes?.data) {
            const wsList = db.getWorkspaces().filter(w => w.id !== wsRes.data.id);
            wsList.push(wsRes.data as Workspace);
            localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(wsList));
          }
        }
        const dir = userManager.getUsers().filter(u => u.id !== user.id && u.email.toLowerCase() !== user.email.toLowerCase());
        dir.push(user);
        localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(dir));
        authSession.startSession(user);
        await cloudSync.pullWorkspaceData(user.workspace_id || '');
        auditLog.log('claim_officer_invite', inviteId, { staff_code: user.staff_code }, user.workspace_id);
        return { success: true, user };
      }
    }

    // Local / encrypted invite fallback
    let inv = inviteManager.getInvites().find(i => i.id === inviteId);
    if (!inv && sealedToken) {
      const dec = await decryptAES(sealedToken, cleanPass);
      if (dec) {
        try {
          const parsed = JSON.parse(dec);
          if (parsed?.inv) inv = parsed.inv;
          if (parsed?.ws) db.saveWorkspace(parsed.ws);
        } catch {}
      }
    }
    if (!inv) return { success: false, error: 'Invalid or missing invite code.' };
    if (inv.used_at) return { success: false, error: 'This invite has already been used.' };
    if (new Date(inv.expires_at).getTime() < Date.now()) return { success: false, error: 'This invite has expired.' };
    const invHash = await hashPassword(cleanPass);
    if (invHash !== inv.invite_hash) return { success: false, error: 'Incorrect Invite Passcode.' };

    const passHash = await hashPasswordSalted(password);
    const collector: UserAccount = {
      id: uid(),
      email: cleanEmail,
      staff_code: inv.staff_code,
      name: officerName.trim() || inv.officer_name,
      phone: phone.trim(),
      business_name: inv.business_name,
      password_hash: passHash,
      role: 'collector',
      status: 'approved',
      workspace_id: inv.workspace_id,
      permissions: { ...inv.permissions, can_delete: false },
      created_at: new Date().toISOString(),
      approved_by: inv.created_by,
      approved_at: new Date().toISOString(),
      email_verified: true,
    };
    const saved = userManager.saveUser(collector);
    const listAll = inviteManager.getInvites().map(i => (i.id === inv!.id ? { ...i, used_at: new Date().toISOString() } : i));
    localStorage.setItem(LS_KEYS.INVITES, JSON.stringify(listAll));
    authSession.startSession(saved);
    auditLog.log('claim_officer_invite', inv.id, { staff_code: saved.staff_code }, saved.workspace_id);
    return { success: true, user: saved };
  },
};

// -------------------------------------------------------------
// User Management & Permissions Engine
// -------------------------------------------------------------
export const userManager = {
  getCurrentUser(): UserAccount | null {
    const sess = authSession.getActiveSession();
    if (!sess) return null;
    const raw = localStorage.getItem(LS_KEYS.CURRENT_USER);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  },

  setCurrentUser(user: UserAccount | null) {
    if (!user) {
      authSession.endSession();
    } else {
      authSession.startSession(user);
      userManager.saveUser(user);
    }
  },

  getUsers(): UserAccount[] {
    const raw = localStorage.getItem(LS_KEYS.USERS_DIRECTORY);
    if (!raw) return [];
    try {
      const list: UserAccount[] = JSON.parse(raw);
      return list.filter(u => u.role !== 'admin');
    } catch { return []; }
  },

  getWorkspaceStaff(wsId: string): UserAccount[] {
    return userManager.getUsers().filter(u => u.workspace_id === wsId && u.role === 'collector');
  },

  saveUser(u: UserAccount): UserAccount {
    if (u.role === 'admin') return u;
    const list = userManager.getUsers();
    const idx = list.findIndex(x => x.id === u.id || x.email.toLowerCase() === u.email.toLowerCase());
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...u };
      localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(list));
      cloudSync.pushUser(list[idx]);
      return list[idx];
    } else {
      list.push(u);
      localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(list));
      cloudSync.pushUser(u);
      return u;
    }
  },

  async createStaffCollector(
    ownerUser: UserAccount,
    ws: Workspace,
    name: string,
    email: string,
    phone: string,
    password: string,
    permissions: StaffPermissions,
    customStaffCode?: string
  ): Promise<{ success: boolean; user?: UserAccount; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (!name.trim() || !cleanEmail || password.length < 6) {
      return { success: false, error: 'Name, valid email, and password (min 6 chars) are required.' };
    }
    if (cleanEmail === (ownerUser.email || '').trim().toLowerCase()) {
      return { success: false, error: 'Officer email must be different from the Business Owner email.' };
    }
    const existing = userManager.getUsers().find(x => x.email.toLowerCase() === cleanEmail);
    if (existing) {
      return { success: false, error: 'An account with this email already exists.' };
    }

    const wsStaff = userManager.getWorkspaceStaff(ws.id);
    const autoNum = String(wsStaff.length + 1).padStart(2, '0');
    const staffCode = (customStaffCode || `OFF-${autoNum}`).trim().toUpperCase();
    if (wsStaff.some(x => (x.staff_code || '').toUpperCase() === staffCode)) {
      return { success: false, error: `Officer ID ${staffCode} already exists in this workspace.` };
    }

    const cleanPerms: StaffPermissions = { ...permissions, can_delete: false };
    const client = getSupabase();
    if (client) {
      const cfg = getStoredCloudConfig();
      const isoClient = createClient(cfg.url, cfg.key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      // Ensure workspace exists in Supabase so is_ws_owner(ws.id) validates
      await withTimeout(
        client.from('cm_workspaces').upsert({
          id: ws.id,
          name: ws.name,
          owner_id: ws.owner_id,
          owner_email: ws.owner_email,
          daily_on: ws.daily_on,
          weekly_on: ws.weekly_on,
          currency: ws.currency || 'INR',
          default_pay_mode: ws.default_pay_mode || 'cash',
          risk_threshold: ws.risk_threshold || 3,
          default_loan_mode: ws.default_loan_mode || 'daily',
          default_int_type: ws.default_int_type || 'pct',
          default_int_val: ws.default_int_val ?? 10,
          default_installments: ws.default_installments ?? 50,
          round_installment: !!ws.round_installment,
          auto_lock_app: ws.auto_lock_app !== false,
          created_at: ws.created_at,
          cloud_sync: true,
        }),
        3000
      );

      const { error: signErr } = await isoClient.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            name: name.trim(),
            phone: phone.trim(),
            business_name: ws.name,
          },
        },
      });
      const signMsg = String(signErr?.message || '').toLowerCase();
      if (signErr && !signMsg.includes('already')) {
        return { success: false, error: signErr.message };
      }

      const { data: rpcRes, error: rpcErr } = await client.rpc('provision_workspace_officer', {
        p_workspace_id: ws.id,
        p_officer_email: cleanEmail,
        p_staff_code: staffCode,
        p_name: name.trim(),
        p_phone: phone.trim(),
        p_permissions: cleanPerms,
      });
      if (rpcErr || !rpcRes?.ok) {
        return {
          success: false,
          error: rpcErr?.message || rpcRes?.error || 'Could not provision officer account in cloud database. Run latest supabase/schema.sql.',
        };
      }

      const { data: savedRow } = await client.from('cm_users').select('*').eq('id', rpcRes.id).single();
      const collector: UserAccount = (savedRow as UserAccount) || {
        id: rpcRes.id,
        email: cleanEmail,
        staff_code: staffCode,
        name: name.trim(),
        phone: phone.trim(),
        business_name: ws.name,
        role: 'collector',
        status: 'approved',
        workspace_id: ws.id,
        permissions: cleanPerms,
        created_at: new Date().toISOString(),
        approved_by: ownerUser.id,
        approved_at: new Date().toISOString(),
        email_verified: true,
      };
      const nextList = userManager.getUsers().filter(u => u.id !== collector.id && u.email.toLowerCase() !== cleanEmail);
      nextList.push(collector);
      localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(nextList));
      auditLog.log('create_staff_collector', collector.id, { staff_code: staffCode, email: cleanEmail }, ws.id);
      return { success: true, user: collector };
    }

    const passHash = await hashPasswordSalted(password);
    const collector: UserAccount = {
      id: uid(),
      email: cleanEmail,
      staff_code: staffCode,
      name: name.trim(),
      phone: phone.trim(),
      business_name: ws.name,
      password_hash: passHash,
      role: 'collector',
      status: 'approved',
      workspace_id: ws.id,
      permissions: cleanPerms,
      created_at: new Date().toISOString(),
      approved_by: ownerUser.id,
      approved_at: new Date().toISOString(),
      email_verified: true,
    };
    const saved = userManager.saveUser(collector);
    auditLog.log('create_staff_collector', saved.id, { staff_code: staffCode, email: cleanEmail }, ws.id);
    return { success: true, user: saved };
  },

  approveUser(userId: string, adminId = 'platform_admin'): boolean {
    const list = userManager.getUsers();
    const user = list.find(x => x.id === userId);
    if (!user) return false;
    user.status = 'approved';
    user.approved_by = adminId;
    user.approved_at = new Date().toISOString();
    user.email_verified = true;

    if (user.business_name && !user.workspace_id && user.role === 'owner') {
      const existingWs = db.getWorkspaces().find(w => w.owner_id === user.id);
      if (!existingWs) {
        const ws = db.createFreshWorkspace(user.business_name, user.id, user.email);
        user.workspace_id = ws.id;
      }
    }

    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(list));
    cloudSync.pushUser(user);

    const sess = authSession.getActiveSession();
    if (sess && sess.userId === userId) {
      sess.status = 'approved';
      localStorage.setItem('cm_auth_session', JSON.stringify(sess));
      sessionStorage.setItem('cm_auth_session', JSON.stringify(sess));
      localStorage.setItem(LS_KEYS.CURRENT_USER, JSON.stringify(user));
    }
    return true;
  },

  async approveUserVerified(
    userId: string,
    adminId = 'platform_admin'
  ): Promise<{ ok: boolean; cloudSynced: boolean; error?: string; warning?: string }> {
    const list = userManager.getUsers();
    const user = list.find(x => x.id === userId);
    if (!user) return { ok: false, cloudSynced: false, error: 'User account not found.' };

    const client = getSupabase();
    if (!client) {
      userManager.approveUser(userId, adminId);
      return { ok: true, cloudSynced: false };
    }

    const authCheck = await withTimeout(client.auth.getUser(), 2500);
    const adminAuthUser = authCheck?.data?.user;
    if (!adminAuthUser) {
      return {
        ok: false,
        cloudSynced: false,
        error: 'Admin Cloud JWT session missing. Sign out and sign back into /admin first.',
      };
    }

    const nowIso = new Date().toISOString();
    let wsId: string | null = user.workspace_id || null;
    let wsObj: Workspace | null = null;
    let warning: string | undefined;

    if (user.business_name && !wsId && user.role === 'owner') {
      const existingWs = db.getWorkspaces().find(w => w.owner_id === user.id);
      if (existingWs) {
        wsId = existingWs.id;
        wsObj = existingWs;
      } else {
        wsObj = {
          id: 'ws_' + uid(),
          name: user.business_name,
          owner_id: user.id,
          owner_email: user.email,
          daily_on: true,
          weekly_on: true,
          currency: 'INR',
          default_pay_mode: 'cash',
          risk_threshold: 3,
          default_loan_mode: 'daily',
          default_int_type: 'pct',
          default_int_val: 10,
          default_installments: 50,
          round_installment: false,
          auto_lock_app: true,
          created_at: nowIso,
          cloud_sync: true,
        };
        const wsRes = await withTimeout(
          client.from('cm_workspaces').upsert({
            id: wsObj.id,
            name: wsObj.name,
            owner_id: wsObj.owner_id,
            owner_email: wsObj.owner_email,
            daily_on: wsObj.daily_on,
            weekly_on: wsObj.weekly_on,
            currency: wsObj.currency,
            default_pay_mode: wsObj.default_pay_mode,
            risk_threshold: wsObj.risk_threshold,
            default_loan_mode: wsObj.default_loan_mode,
            default_int_type: wsObj.default_int_type,
            default_int_val: wsObj.default_int_val,
            default_installments: wsObj.default_installments,
            round_installment: wsObj.round_installment,
            auto_lock_app: wsObj.auto_lock_app,
            created_at: wsObj.created_at,
            cloud_sync: true,
          }),
          3500
        );
        if (!wsRes || wsRes.error) {
          wsId = null;
          wsObj = null;
          warning = 'Account approved! Workspace setup will complete when the client signs in.';
        } else {
          wsId = wsObj.id;
        }
      }
    }

    const updRes = await withTimeout(
      client
        .from('cm_users')
        .update({
          status: 'approved',
          workspace_id: wsId,
          approved_by: adminAuthUser.id,
          approved_at: nowIso,
          email_verified: true,
        })
        .eq('id', userId)
        .select('*')
        .single(),
      4000
    );

    const savedRow = updRes?.data as UserAccount | undefined;
    if (!updRes || updRes.error || !savedRow || savedRow.status !== 'approved') {
      await cloudSync.pullDirectory();
      return {
        ok: false,
        cloudSynced: false,
        error: updRes?.error?.message || 'Cloud database rejected or reverted approval. Re-sign into /admin and retry.',
      };
    }

    // Persist verified state cleanly and purge stale queued updates for this user/workspace
    const updatedList = userManager.getUsers().map(u => (u.id === userId ? { ...u, ...savedRow } : u));
    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(updatedList));
    if (wsObj && savedRow.workspace_id === wsObj.id) {
      const allWs = db.getWorkspaces().filter(w => w.id !== wsObj!.id);
      allWs.push(wsObj);
      localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(allWs));
    }
    const cleanQ = cloudSync.getQueue().filter(q => q.key !== `cm_users:${userId}` && (!wsObj || q.key !== `cm_workspaces:${wsObj.id}`));
    cloudSync.setQueue(cleanQ);
    auditLog.log('approve_user_verified', userId, { email: savedRow.email, workspace_id: savedRow.workspace_id }, savedRow.workspace_id);
    return { ok: true, cloudSynced: true, warning };
  },

  async rejectUserVerified(userId: string): Promise<{ ok: boolean; error?: string }> {
    const client = getSupabase();
    if (!client) {
      userManager.rejectUser(userId);
      return { ok: true };
    }
    const authCheck = await withTimeout(client.auth.getUser(), 2500);
    if (!authCheck?.data?.user) {
      return { ok: false, error: 'Admin Cloud JWT session missing. Re-sign into /admin first.' };
    }
    const updRes = await withTimeout(
      client.from('cm_users').update({ status: 'rejected' }).eq('id', userId).select('*').single(),
      4000
    );
    const savedRow = updRes?.data as UserAccount | undefined;
    if (!updRes || updRes.error || !savedRow || savedRow.status !== 'rejected') {
      await cloudSync.pullDirectory();
      return { ok: false, error: updRes?.error?.message || 'Cloud database did not persist suspension.' };
    }
    const updatedList = userManager.getUsers().map(u => (u.id === userId ? { ...u, ...savedRow } : u));
    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(updatedList));
    cloudSync.setQueue(cloudSync.getQueue().filter(q => q.key !== `cm_users:${userId}`));
    auditLog.log('reject_user_verified', userId, { email: savedRow.email });
    return { ok: true };
  },

  async deleteUserVerified(userId: string): Promise<{ ok: boolean; error?: string }> {
    const target = userManager.getUsers().find(x => x.id === userId);
    const client = getSupabase();
    if (!client) {
      userManager.deleteUser(userId);
      return { ok: true };
    }
    const authCheck = await withTimeout(client.auth.getUser(), 2500);
    if (!authCheck?.data?.user) {
      return { ok: false, error: 'Admin Cloud JWT session missing. Re-sign into /admin first.' };
    }
    const delUserRes = await withTimeout(client.from('cm_users').delete().eq('id', userId), 4000);
    if (!delUserRes || delUserRes.error) {
      return { ok: false, error: delUserRes?.error?.message || 'Could not delete user from cloud database.' };
    }
    if (target?.workspace_id) {
      await withTimeout(client.from('cm_workspaces').delete().eq('id', target.workspace_id), 3000);
    }
    const nextUsers = userManager.getUsers().filter(x => x.id !== userId);
    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(nextUsers));
    const nextWs = db.getWorkspaces().filter(w => w.owner_id !== userId && w.id !== target?.workspace_id);
    localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(nextWs));
    cloudSync.setQueue(cloudSync.getQueue().filter(q => q.id !== userId && q.id !== target?.workspace_id));
    auditLog.log('delete_user_verified', userId, { email: target?.email });
    return { ok: true };
  },

  rejectUser(userId: string): boolean {
    const list = userManager.getUsers();
    const user = list.find(x => x.id === userId);
    if (!user) return false;
    user.status = 'rejected';
    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(list));
    cloudSync.pushUser(user);
    return true;
  },

  deleteUser(userId: string): boolean {
    const target = userManager.getUsers().find(x => x.id === userId);
    const list = userManager.getUsers().filter(x => x.id !== userId);
    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(list));
    cloudSync.deleteUser(userId);
    auditLog.log('delete_user', userId, { email: target?.email, role: target?.role }, target?.workspace_id);
    if (target && target.role === 'owner') {
      db.getWorkspaces()
        .filter(w => w.owner_id === target.id || w.owner_email?.toLowerCase() === target.email.toLowerCase())
        .forEach(w => db.deleteWorkspace(w.id));
    }
    return true;
  },

  purgeAllClientIds(): number {
    if (!adminSession.getAdminSession()) return 0;
    const allUsers = userManager.getUsers();
    const clients = allUsers.filter(u => u.role !== 'admin');
    clients.forEach(c => cloudSync.deleteUser(c.id));
    db.getWorkspaces().forEach(w => {
      cloudSync.enqueue({ table: 'cm_workspaces', op: 'delete', id: w.id });
    });
    localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(allUsers.filter(u => u.role === 'admin')));
    [
      LS_KEYS.WORKSPACES,
      LS_KEYS.CURRENT_WORKSPACE,
      LS_KEYS.CUSTOMERS,
      LS_KEYS.LOANS,
      LS_KEYS.PAYMENTS,
      LS_KEYS.PLAN_DAYS,
      LS_KEYS.SHIFTS,
      LS_KEYS.INVITES,
      LS_KEYS.CURRENT_USER,
      BIO_STORAGE_KEY,
      PIN_STORAGE_KEY,
      'cm_auth_session',
    ].forEach(k => localStorage.removeItem(k));
    sessionStorage.removeItem('cm_auth_session');
    auditLog.log('purge_all_client_ids', 'all', { count: clients.length });
    return clients.length;
  },

  async registerNewUser(email: string, name: string, phone = '', business_name = '', password = ''): Promise<UserAccount> {
    const cleanEmail = email.trim().toLowerCase();
    const adminVault = localAdminVault.get();
    if (adminVault && adminVault.email === cleanEmail) {
      throw new Error('This email is reserved for Platform Administration. Use a different business email for Client access.');
    }

    const client = getSupabase();
    if (client && password) {
      let signUpData: any = null;
      let signUpErr: any = null;
      let networkDown = false;
      try {
        const res = await client.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              name: name.trim() || cleanEmail.split('@')[0],
              phone: phone.trim(),
              business_name: business_name.trim() || 'My Collection Business',
            },
          },
        });
        signUpData = res.data;
        signUpErr = res.error;
      } catch (e: any) {
        networkDown = true;
        signUpErr = e;
      }

      const errMsg = String(signUpErr?.message || '').toLowerCase();
      if (signUpErr && !networkDown && !errMsg.includes('fetch') && !errMsg.includes('network')) {
        throw new Error(signUpErr.message);
      }

      if (!networkDown && signUpData?.user && !signUpErr) {
        const authId = signUpData.user.id;
        const user: UserAccount = {
          id: authId,
          email: cleanEmail,
          name: name.trim() || cleanEmail.split('@')[0],
          phone: phone.trim(),
          business_name: business_name.trim() || 'My Collection Business',
          role: 'owner',
          status: 'pending',
          workspace_id: null,
          permissions: DEFAULT_OWNER_PERMISSIONS,
          created_at: new Date().toISOString(),
          email_verified: !!signUpData.session,
        };
        if (signUpData.session) {
          await client.from('cm_users').upsert({
            id: user.id,
            email: user.email,
            name: user.name,
            phone: user.phone || '',
            business_name: user.business_name || '',
            role: 'owner',
            status: 'pending',
            workspace_id: null,
            permissions: DEFAULT_OWNER_PERMISSIONS,
            created_at: user.created_at,
          });
        }
        const list = userManager.getUsers().filter(u => u.email.toLowerCase() !== cleanEmail);
        list.push(user);
        localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(list));
        auditLog.log('register_owner', user.id, { email: cleanEmail });
        return user;
      }
    }

    await cloudSync.pullDirectory();
    const existing = userManager.getUsers().find(x => x.email.toLowerCase() === cleanEmail);
    if (existing) return existing;

    const passHash = password ? await hashPasswordSalted(password) : '';

    const user: UserAccount = {
      id: uid(),
      email: cleanEmail,
      name: name.trim() || cleanEmail.split('@')[0],
      phone: phone.trim(),
      business_name: business_name.trim() || 'My Collection Business',
      password_hash: passHash,
      role: 'owner',
      status: 'pending',
      workspace_id: null,
      permissions: DEFAULT_OWNER_PERMISSIONS,
      created_at: new Date().toISOString(),
      email_verified: false,
    };
    auditLog.log('register_owner_local', user.id, { email: cleanEmail });
    return userManager.saveUser(user);
  },

  async verifyCredentials(
    emailOrCode: string,
    pass: string,
    workspaceHint = ''
  ): Promise<{ success: boolean; error?: string; user?: UserAccount; pending?: boolean; rejected?: boolean }> {
    const cleanId = emailOrCode.trim().toLowerCase();
    const rlScope = 'login:' + cleanId;
    const rl = rateLimiter.check(rlScope);
    if (!rl.allowed) {
      return { success: false, error: `Too many failed login attempts. Try again in ${rl.waitSeconds}s.` };
    }

    const findLocal = () =>
      userManager.getUsers().find(
        u => u.email.toLowerCase() === cleanId || (u.staff_code || '').toLowerCase() === cleanId
      );

    // 1. Server-Verified Supabase Auth JWT path (when Supabase cloud is active & reachable)
    let cloudUnreachable = !isCloudEnabled();
    const client = getSupabase();
    if (client) {
      const localMatch = findLocal();
      let loginEmail = cleanId.includes('@') ? cleanId : (localMatch?.email || '');
      if (!loginEmail && cleanId) {
        try {
          const rpcRes = await withTimeout(
            client.rpc('resolve_officer_login_email', {
              p_staff_code: cleanId.toUpperCase(),
              p_workspace_id: workspaceHint || null,
            }),
            3000
          );
          if (typeof rpcRes?.data === 'string' && rpcRes.data.includes('@')) {
            loginEmail = rpcRes.data.trim().toLowerCase();
          }
        } catch {}
      }
      if (!loginEmail && !cleanId.includes('@')) {
        return {
          success: false,
          error: 'Officer ID not found. Enter your registered Officer Email or verify the Officer ID with your Business Admin.',
        };
      }
      if (loginEmail) {
        let authRes: any = null;
        let authThrew = false;
        try {
          authRes = await withTimeout(client.auth.signInWithPassword({ email: loginEmail, password: pass }), 4000);
        } catch {
          authThrew = true;
        }
        const errText = String(authRes?.error?.message || '').toLowerCase();
        if (!authRes || authThrew || errText.includes('fetch') || errText.includes('network')) {
          cloudUnreachable = true;
        } else if (!authRes.error && authRes.data?.user) {
          let remoteUser: UserAccount | undefined;
          try {
            const profRes = await withTimeout(client.from('cm_users').select('*').eq('id', authRes.data.user.id).single(), 3500);
            remoteUser = profRes?.data as UserAccount | undefined;
          } catch {}

          // Auto-bootstrap cm_users profile if auth succeeded after email confirmation
          if (!remoteUser) {
            const meta = (authRes.data.user.user_metadata || {}) as Record<string, any>;
            const bootstrapped: UserAccount = {
              id: authRes.data.user.id,
              email: (authRes.data.user.email || loginEmail).toLowerCase(),
              name: String(meta.name || loginEmail.split('@')[0]),
              phone: String(meta.phone || ''),
              business_name: String(meta.business_name || 'My Collection Business'),
              role: 'owner',
              status: 'pending',
              workspace_id: null,
              permissions: DEFAULT_OWNER_PERMISSIONS,
              created_at: new Date().toISOString(),
              email_verified: true,
            };
            try {
              await client.from('cm_users').upsert({
                id: bootstrapped.id,
                email: bootstrapped.email,
                name: bootstrapped.name,
                phone: bootstrapped.phone || '',
                business_name: bootstrapped.business_name || '',
                role: 'owner',
                status: 'pending',
                workspace_id: null,
                permissions: DEFAULT_OWNER_PERMISSIONS,
                created_at: bootstrapped.created_at,
                email_verified: true,
              });
              const checkAgain = await withTimeout(client.from('cm_users').select('*').eq('id', bootstrapped.id).single(), 2500);
              remoteUser = (checkAgain?.data as UserAccount | undefined) || bootstrapped;
            } catch {
              remoteUser = bootstrapped;
            }
          }

          rateLimiter.reset(rlScope);
          if (remoteUser.role === 'admin' && remoteUser.status === 'approved') {
            adminSession.startAdminSession(remoteUser.email, remoteUser.id);
            auditLog.log('admin_login', remoteUser.id, { email: remoteUser.email });
            return { success: true, user: remoteUser };
          }
          if (remoteUser.status === 'pending') {
            return { success: false, error: 'Your workspace activation is currently pending verification.', pending: true, user: remoteUser };
          }
          if (remoteUser.status === 'rejected') {
            return { success: false, error: 'Your workspace access has been suspended. Please contact your Business Admin.', rejected: true, user: remoteUser };
          }
          const dirList = userManager.getUsers().filter(u => u.id !== remoteUser!.id && u.email.toLowerCase() !== remoteUser!.email.toLowerCase());
          dirList.push(remoteUser);
          localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(dirList));
          authSession.startSession(remoteUser);
          if (remoteUser.workspace_id) {
            const wsRes = await withTimeout(client.from('cm_workspaces').select('*').eq('id', remoteUser.workspace_id).single(), 3000);
            if (wsRes?.data) {
              const allWs = db.getWorkspaces().filter(w => w.id !== wsRes.data.id);
              allWs.push(wsRes.data as Workspace);
              localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(allWs));
            }
          }
          await cloudSync.pullDirectory();
          if (remoteUser.workspace_id) await cloudSync.pullWorkspaceData(remoteUser.workspace_id);
          auditLog.log('login_success', remoteUser.id, { role: remoteUser.role, method: 'jwt' }, remoteUser.workspace_id);
          return { success: true, user: remoteUser };
        } else if (authRes?.error) {
          if (errText.includes('email not confirmed')) {
            return { success: false, error: 'Please confirm your email link first (or disable Email Confirmation in Supabase Auth settings).' };
          }
          if (!localMatch?.password_hash) {
            const fail = rateLimiter.recordFailure(rlScope);
            auditLog.log('login_failed', cleanId, { remaining: fail.remaining });
            return {
              success: false,
              error: fail.locked
                ? `Account temporarily locked for 5 minutes due to multiple failed attempts.`
                : `Invalid email or password. (${fail.remaining} attempts left before lockout)`,
            };
          }
        }
      }
    }

    // 2. Local Offline / Salted PBKDF2 fallback (when cloud is disabled or host is unreachable)
    if (cloudUnreachable) {
      const admOk = await localAdminVault.verify(cleanId, pass);
      if (admOk) {
        rateLimiter.reset(rlScope);
        const admin: UserAccount = {
          id: 'user_local_admin',
          email: cleanId,
          name: 'Platform Admin',
          role: 'admin',
          status: 'approved',
          workspace_id: null,
          created_at: new Date().toISOString(),
          email_verified: true,
        };
        adminSession.startAdminSession(cleanId, admin.id);
        return { success: true, user: admin };
      }
    }

    let user = findLocal();
    if (!user || user.status === 'pending') {
      await cloudSync.pullDirectory();
      user = findLocal();
    }

    if (!user) {
      const fail = rateLimiter.recordFailure(rlScope);
      return {
        success: false,
        error: fail.locked
          ? 'Too many failed attempts. Locked for 5 minutes.'
          : (cloudUnreachable && isCloudEnabled()
            ? 'Cloud database host is currently unreachable & account is not cached on this device. Open /admin to check Cloud Sync.'
            : 'No account found on this device or cloud. Request access or use your Officer Invite Link.'),
      };
    }

    if (user.password_hash) {
      const ok = await verifyPasswordHash(pass, user.password_hash);
      if (!ok) {
        const fail = rateLimiter.recordFailure(rlScope);
        auditLog.log('login_failed', user.id, { email: user.email, remaining: fail.remaining }, user.workspace_id);
        return {
          success: false,
          error: fail.locked
            ? 'Locked for 5 minutes after 5 failed attempts.'
            : `Invalid email or password. (${fail.remaining} attempts remaining)`,
        };
      }
    }

    rateLimiter.reset(rlScope);

    if (user.status === 'pending') {
      return { success: false, error: 'Your workspace activation is currently pending verification.', pending: true, user };
    }

    if (user.status === 'rejected') {
      return { success: false, error: 'Your workspace access has been suspended. Please contact your Business Admin or support.', rejected: true, user };
    }

    authSession.startSession(user);
    if (user.workspace_id) {
      void cloudSync.pullWorkspaceData(user.workspace_id);
    }
    auditLog.log('login_success', user.id, { role: user.role, method: 'local' }, user.workspace_id);
    return { success: true, user };
  },

  async authenticateSuperAdmin(email: string, pass: string): Promise<{ ok: boolean; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    const rl = rateLimiter.check('admin_login');
    if (!rl.allowed) {
      return { ok: false, error: `Admin console locked for ${rl.waitSeconds}s due to repeated failures.` };
    }

    const client = getSupabase();
    if (client) {
      let authRes: any = null;
      let netErr = false;
      try {
        authRes = await withTimeout(client.auth.signInWithPassword({ email: cleanEmail, password: pass }), 4000);
      } catch {
        netErr = true;
      }
      const errMsg = String(authRes?.error?.message || '').toLowerCase();
      if (!authRes || netErr || errMsg.includes('fetch') || errMsg.includes('network')) {
        // Cloud host unreachable: fall back strictly to PBKDF2 localAdminVault if initialized
        const okLocal = await localAdminVault.verify(cleanEmail, pass);
        if (okLocal) {
          rateLimiter.reset('admin_login');
          adminSession.startAdminSession(cleanEmail, 'user_local_admin');
          auditLog.log('admin_login_local_fallback', 'user_local_admin', { email: cleanEmail });
          return { ok: true };
        }
        return {
          ok: false,
          error: localAdminVault.get()
            ? 'Cloud host unreachable and local vault credentials do not match.'
            : 'Configured Supabase host is unreachable. Use Reset / Local Admin Setup or enter a live Supabase URL below.',
        };
      }

      if (authRes.error || !authRes.data?.user) {
        if (errMsg.includes('email not confirmed')) {
          return { ok: false, error: 'Admin email is not confirmed yet in Supabase Auth.' };
        }
        const fail = rateLimiter.recordFailure('admin_login');
        auditLog.log('admin_login_failed', cleanEmail, { remaining: fail.remaining });
        return { ok: false, error: fail.locked ? 'Locked for 5 minutes.' : `Invalid administrator credentials (${fail.remaining} left).` };
      }

      const { data: prof } = await client.from('cm_users').select('*').eq('id', authRes.data.user.id).single();
      if (!prof || prof.role !== 'admin' || prof.status !== 'approved') {
        await client.auth.signOut();
        return { ok: false, error: `Signed in to Auth, but cm_users row for ${cleanEmail} is missing role='admin' & status='approved'.` };
      }
      rateLimiter.reset('admin_login');
      adminSession.startAdminSession(cleanEmail, authRes.data.user.id);
      await cloudSync.pullDirectory();
      auditLog.log('admin_login_success', authRes.data.user.id, { email: cleanEmail });
      return { ok: true };
    }

    const ok = await localAdminVault.verify(cleanEmail, pass);
    if (ok) {
      rateLimiter.reset('admin_login');
      adminSession.startAdminSession(cleanEmail, 'user_local_admin');
      auditLog.log('admin_login_local', 'user_local_admin', { email: cleanEmail });
      return { ok: true };
    }
    const fail = rateLimiter.recordFailure('admin_login');
    return { ok: false, error: fail.locked ? 'Locked for 5 minutes.' : `Invalid credentials (${fail.remaining} attempts left).` };
  },
};

// -------------------------------------------------------------
// Workspace Model & Database Engine
// -------------------------------------------------------------
export const db = {
  getWorkspaces(): Workspace[] {
    const raw = localStorage.getItem(LS_KEYS.WORKSPACES);
    if (!raw) return [];
    try { return JSON.parse(raw); } catch { return []; }
  },

  saveWorkspace(ws: Workspace): Workspace {
    const list = db.getWorkspaces();
    const idx = list.findIndex(x => x.id === ws.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...ws };
      localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(list));
      cloudSync.pushWorkspace(list[idx]);
      return list[idx];
    } else {
      list.push(ws);
      localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(list));
      cloudSync.pushWorkspace(ws);
      return ws;
    }
  },

  deleteWorkspace(wsId: string) {
    const workspaces = db.getWorkspaces().filter(w => w.id !== wsId);
    localStorage.setItem(LS_KEYS.WORKSPACES, JSON.stringify(workspaces));
    const curRaw = localStorage.getItem(LS_KEYS.CURRENT_WORKSPACE);
    if (curRaw) {
      try {
        if (JSON.parse(curRaw).id === wsId) localStorage.removeItem(LS_KEYS.CURRENT_WORKSPACE);
      } catch {}
    }
    const filterWs = (key: string) => {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      try {
        localStorage.setItem(key, JSON.stringify(JSON.parse(raw).filter((r: any) => (r.workspace_id || r.org_id) !== wsId)));
      } catch {}
    };
    filterWs(LS_KEYS.CUSTOMERS);
    filterWs(LS_KEYS.LOANS);
    filterWs(LS_KEYS.PAYMENTS);
    filterWs(LS_KEYS.PLAN_DAYS);
  },

  getCurrentWorkspace(): Workspace | null {
    const curUser = userManager.getCurrentUser();
    if (!curUser || curUser.role === 'admin') return null;

    const matchesUser = (ws: Workspace) =>
      ws.id === curUser.workspace_id ||
      ws.owner_id === curUser.id ||
      ws.owner_email?.toLowerCase() === curUser.email.toLowerCase();

    const raw = localStorage.getItem(LS_KEYS.CURRENT_WORKSPACE);
    if (raw) {
      try {
        const ws: Workspace = JSON.parse(raw);
        if (matchesUser(ws)) return ws;
      } catch {}
    }

    const all = db.getWorkspaces();
    const userWs = all.find(matchesUser);
    if (userWs) {
      localStorage.setItem(LS_KEYS.CURRENT_WORKSPACE, JSON.stringify(userWs));
    }
    return userWs || null;
  },

  setCurrentWorkspace(ws: Workspace) {
    localStorage.setItem(LS_KEYS.CURRENT_WORKSPACE, JSON.stringify(ws));
    db.saveWorkspace(ws);
  },

  // Backward compatible alias
  getOrg(): Workspace | null {
    return db.getCurrentWorkspace();
  },

  setOrg(org: Workspace) {
    db.setCurrentWorkspace(org);
  },

  createFreshWorkspace(name: string, ownerId: string, ownerEmail: string, daily_on = true, weekly_on = true): Workspace {
    const curUser = userManager.getCurrentUser();
    const isAdminAct = !!adminSession.getAdminSession();
    // Security check: only approved accounts or authorized platform operator can provision workspace
    if (!isAdminAct && curUser && curUser.id === ownerId && curUser.status !== 'approved') {
      throw new Error('Account must be approved before creating a business workspace');
    }

    const ws: Workspace = {
      id: uid(),
      name: name.trim() || 'My Collection Business',
      owner_id: ownerId,
      owner_email: ownerEmail,
      daily_on,
      weekly_on,
      currency: 'INR',
      default_pay_mode: 'cash',
      risk_threshold: 3,
      default_loan_mode: 'daily',
      default_int_type: 'pct',
      default_int_val: 10,
      default_installments: 50,
      round_installment: false,
      auto_lock_app: true,
      created_at: new Date().toISOString(),
      cloud_sync: !!getSupabase(),
    };
    db.saveWorkspace(ws);

    // Update user's workspace_id in directory
    const users = userManager.getUsers();
    const target = users.find(x => x.id === ownerId);
    if (target) {
      target.workspace_id = ws.id;
      localStorage.setItem(LS_KEYS.USERS_DIRECTORY, JSON.stringify(users));
    }

    if (curUser && curUser.id === ownerId) {
      db.setCurrentWorkspace(ws);
      curUser.workspace_id = ws.id;
      userManager.setCurrentUser(curUser);
    }
    return ws;
  },

  // -----------------------------------------------------------
  // Workspace-Scoped Data: Customers, Loans, Payments, Plans
  // -----------------------------------------------------------
  getCustomers(workspaceId?: string): Customer[] {
    const raw = localStorage.getItem(LS_KEYS.CUSTOMERS);
    if (!raw) return [];
    try {
      const all: Customer[] = JSON.parse(raw);
      const ws = workspaceId || db.getCurrentWorkspace()?.id;
      return ws ? all.filter(c => (c.workspace_id || c.org_id) === ws) : [];
    } catch { return []; }
  },

  saveCustomer(c: Partial<Customer>): Customer {
    const raw = localStorage.getItem(LS_KEYS.CUSTOMERS);
    const list: Customer[] = raw ? JSON.parse(raw) : [];
    const wsId = c.workspace_id || c.org_id || db.getCurrentWorkspace()?.id;
    if (!wsId) throw new Error('No active business workspace selected.');

    if (c.id) {
      const idx = list.findIndex(x => x.id === c.id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...c, workspace_id: wsId, org_id: wsId };
        localStorage.setItem(LS_KEYS.CUSTOMERS, JSON.stringify(list));
        cloudSync.pushCustomer(list[idx]);
        return list[idx];
      }
    }
    const item: Customer = {
      id: c.id || uid(),
      workspace_id: wsId,
      org_id: wsId,
      name: c.name || 'Unnamed',
      phone: c.phone || '',
      area: c.area || '',
      village: c.village || '',
      address: c.address || '',
      loc: c.loc || '',
      id_note: c.id_note || '',
      guarantor: c.guarantor || '',
      notes: c.notes || '',
      created_at: c.created_at || new Date().toISOString(),
    };
    list.push(item);
    localStorage.setItem(LS_KEYS.CUSTOMERS, JSON.stringify(list));
    cloudSync.pushCustomer(item);
    return item;
  },

  deleteCustomer(id: string) {
    const raw = localStorage.getItem(LS_KEYS.CUSTOMERS);
    if (!raw) return;
    const list: Customer[] = JSON.parse(raw).filter((x: Customer) => x.id !== id);
    localStorage.setItem(LS_KEYS.CUSTOMERS, JSON.stringify(list));
    cloudSync.enqueue({ table: 'cm_customers', op: 'delete', id });
    // Cascade delete loans
    const loans = db.getLoans().filter(l => l.customer_id === id);
    loans.forEach(l => db.deleteLoan(l.id));
  },

  getLoans(workspaceId?: string): Loan[] {
    const raw = localStorage.getItem(LS_KEYS.LOANS);
    if (!raw) return [];
    try {
      const all: Loan[] = JSON.parse(raw);
      const ws = workspaceId || db.getCurrentWorkspace()?.id;
      return ws ? all.filter(l => (l.workspace_id || l.org_id) === ws) : [];
    } catch { return []; }
  },

  saveLoan(l: Partial<Loan>): Loan {
    const raw = localStorage.getItem(LS_KEYS.LOANS);
    const list: Loan[] = raw ? JSON.parse(raw) : [];
    const wsId = l.workspace_id || l.org_id || db.getCurrentWorkspace()?.id;
    if (!wsId) throw new Error('No active business workspace selected.');

    if (l.id) {
      const idx = list.findIndex(x => x.id === l.id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...l, workspace_id: wsId, org_id: wsId };
        localStorage.setItem(LS_KEYS.LOANS, JSON.stringify(list));
        cloudSync.pushLoan(list[idx]);
        return list[idx];
      }
    }
    const item: Loan = {
      id: l.id || uid(),
      workspace_id: wsId,
      org_id: wsId,
      customer_id: l.customer_id!,
      parent_loan_id: l.parent_loan_id || null,
      loan_label: (l.loan_label || '').trim() || (l.parent_loan_id ? 'Child Loan' : 'Main Loan'),
      mode: l.mode || 'daily',
      principal: Number(l.principal || 0),
      int_type: l.int_type || 'pct',
      int_val: Number(l.int_val || 0),
      total: Number(l.total || 0),
      n: Number(l.n || 1),
      inst: Number(l.inst || 0),
      start_date: l.start_date || today(),
      created_at: l.created_at || new Date().toISOString(),
    };
    list.push(item);
    localStorage.setItem(LS_KEYS.LOANS, JSON.stringify(list));
    cloudSync.pushLoan(item);
    return item;
  },

  deleteLoan(id: string) {
    const raw = localStorage.getItem(LS_KEYS.LOANS);
    if (raw) {
      const list: Loan[] = JSON.parse(raw)
        .filter((x: Loan) => x.id !== id)
        .map((x: Loan) => (x.parent_loan_id === id ? { ...x, parent_loan_id: null } : x));
      localStorage.setItem(LS_KEYS.LOANS, JSON.stringify(list));
    }
    cloudSync.enqueue({ table: 'cm_loans', op: 'delete', id });
    // Strictly preserve all other tenants' records!
    const rawPay = localStorage.getItem(LS_KEYS.PAYMENTS);
    if (rawPay) {
      const allPays: Payment[] = JSON.parse(rawPay);
      allPays.filter(p => p.loan_id === id).forEach(p => cloudSync.enqueue({ table: 'cm_payments', op: 'delete', id: p.id }));
      localStorage.setItem(LS_KEYS.PAYMENTS, JSON.stringify(allPays.filter((p: Payment) => p.loan_id !== id)));
    }
    const rawPlans = localStorage.getItem(LS_KEYS.PLAN_DAYS);
    if (rawPlans) {
      const allPlans: PlanDay[] = JSON.parse(rawPlans);
      allPlans.filter(p => p.loan_id === id).forEach(p => cloudSync.enqueue({ table: 'cm_plan_days', op: 'delete', id: p.id }));
      localStorage.setItem(LS_KEYS.PLAN_DAYS, JSON.stringify(allPlans.filter((p: PlanDay) => p.loan_id !== id)));
    }
  },

  getPayments(workspaceId?: string): Payment[] {
    const raw = localStorage.getItem(LS_KEYS.PAYMENTS);
    if (!raw) return [];
    try {
      const all: Payment[] = JSON.parse(raw);
      const ws = workspaceId || db.getCurrentWorkspace()?.id;
      return ws ? all.filter(p => (p.workspace_id || p.org_id) === ws) : [];
    } catch { return []; }
  },

  addPayment(
    loan_id: string,
    amount: number,
    paid_on: string = today(),
    notes = '',
    pay_mode: PaymentMode = 'cash',
    pay_type: PaymentType = 'installment'
  ): Payment {
    const raw = localStorage.getItem(LS_KEYS.PAYMENTS);
    const list: Payment[] = raw ? JSON.parse(raw) : [];
    const wsId = db.getCurrentWorkspace()?.id;
    if (!wsId) throw new Error('No active business workspace selected.');
    const curUser = userManager.getCurrentUser();
    const item: Payment = {
      id: uid(),
      workspace_id: wsId,
      org_id: wsId,
      loan_id,
      amount: Number(amount),
      paid_on,
      pay_mode,
      pay_type,
      by_user: curUser?.id || '',
      collected_by_name: curUser?.name || curUser?.email || 'Operator',
      notes,
      created_at: new Date().toISOString(),
    };
    list.push(item);
    localStorage.setItem(LS_KEYS.PAYMENTS, JSON.stringify(list));
    cloudSync.pushPayment(item);
    return item;
  },

  undoLastPayment(loan_id: string, on: string = today()): Payment | null {
    const raw = localStorage.getItem(LS_KEYS.PAYMENTS);
    if (!raw) return null;
    const list: Payment[] = JSON.parse(raw);
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].loan_id === loan_id && list[i].paid_on === on) {
        const [removed] = list.splice(i, 1);
        localStorage.setItem(LS_KEYS.PAYMENTS, JSON.stringify(list));
        cloudSync.enqueue({ table: 'cm_payments', op: 'delete', id: removed.id });
        return removed;
      }
    }
    return null;
  },

  getPlanDays(workspaceId?: string): PlanDay[] {
    const raw = localStorage.getItem(LS_KEYS.PLAN_DAYS);
    if (!raw) return [];
    try {
      const all: PlanDay[] = JSON.parse(raw);
      const ws = workspaceId || db.getCurrentWorkspace()?.id;
      return ws ? all.filter(p => (p.workspace_id || p.org_id) === ws) : [];
    } catch { return []; }
  },

  togglePlanDay(day: string, loan_id: string): boolean {
    const raw = localStorage.getItem(LS_KEYS.PLAN_DAYS);
    const list: PlanDay[] = raw ? JSON.parse(raw) : [];
    const wsId = db.getCurrentWorkspace()?.id;
    if (!wsId) return false;
    const idx = list.findIndex(p => p.day === day && p.loan_id === loan_id && (p.workspace_id || p.org_id) === wsId);
    if (idx >= 0) {
      const [removed] = list.splice(idx, 1);
      localStorage.setItem(LS_KEYS.PLAN_DAYS, JSON.stringify(list));
      cloudSync.enqueue({ table: 'cm_plan_days', op: 'delete', id: removed.id });
      return false;
    } else {
      const item: PlanDay = { id: uid(), workspace_id: wsId, org_id: wsId, day, loan_id };
      list.push(item);
      localStorage.setItem(LS_KEYS.PLAN_DAYS, JSON.stringify(list));
      cloudSync.pushPlanDay(item);
      return true;
    }
  },

  clearCurrentWorkspace() {
    const ws = db.getCurrentWorkspace();
    if (!ws) return;
    const rawC = localStorage.getItem(LS_KEYS.CUSTOMERS);
    if (rawC) localStorage.setItem(LS_KEYS.CUSTOMERS, JSON.stringify(JSON.parse(rawC).filter((c: any) => (c.workspace_id || c.org_id) !== ws.id)));
    const rawL = localStorage.getItem(LS_KEYS.LOANS);
    if (rawL) localStorage.setItem(LS_KEYS.LOANS, JSON.stringify(JSON.parse(rawL).filter((l: any) => (l.workspace_id || l.org_id) !== ws.id)));
    const rawP = localStorage.getItem(LS_KEYS.PAYMENTS);
    if (rawP) localStorage.setItem(LS_KEYS.PAYMENTS, JSON.stringify(JSON.parse(rawP).filter((p: any) => (p.workspace_id || p.org_id) !== ws.id)));
    const rawPD = localStorage.getItem(LS_KEYS.PLAN_DAYS);
    if (rawPD) localStorage.setItem(LS_KEYS.PLAN_DAYS, JSON.stringify(JSON.parse(rawPD).filter((p: any) => (p.workspace_id || p.org_id) !== ws.id)));
  },

  clearAll() {
    Object.values(LS_KEYS).forEach(k => localStorage.removeItem(k));
  },
};

// -------------------------------------------------------------
// Field Collection Shift & Distance Tracker Engine
// -------------------------------------------------------------
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calcRouteKm(points: ShiftPoint[]): number {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  }
  return Math.round(total * 100) / 100;
}

export function captureBrowserLocation(): Promise<{ lat: number; lng: number } | null> {
  return new Promise(resolve => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 15000 }
    );
  });
}

export const shiftManager = {
  getShifts(workspaceId?: string): FieldShift[] {
    try {
      const all: FieldShift[] = JSON.parse(localStorage.getItem(LS_KEYS.SHIFTS) || '[]');
      const wsId = workspaceId || db.getCurrentWorkspace()?.id;
      return wsId ? all.filter(s => s.workspace_id === wsId) : [];
    } catch {
      return [];
    }
  },

  saveShift(shift: FieldShift): FieldShift {
    const all: FieldShift[] = (() => {
      try { return JSON.parse(localStorage.getItem(LS_KEYS.SHIFTS) || '[]'); } catch { return []; }
    })();
    const idx = all.findIndex(s => s.id === shift.id);
    if (idx >= 0) all[idx] = shift;
    else all.push(shift);
    localStorage.setItem(LS_KEYS.SHIFTS, JSON.stringify(all));
    cloudSync.pushShift(shift);
    return shift;
  },

  getActiveShift(officerId?: string, onDate: string = today()): FieldShift | null {
    const uidTarget = officerId || userManager.getCurrentUser()?.id;
    if (!uidTarget) return null;
    const shifts = shiftManager.getShifts();
    return shifts.find(s => s.officer_id === uidTarget && s.shift_date === onDate && s.status === 'active') || null;
  },

  getTodayShifts(onDate: string = today()): FieldShift[] {
    return shiftManager.getShifts().filter(s => s.shift_date === onDate);
  },

  startShift(user: UserAccount, startPlace: string, coords?: { lat: number; lng: number } | null, onDate: string = today()): FieldShift {
    const wsId = db.getCurrentWorkspace()?.id || user.workspace_id || '';
    const existing = shiftManager.getActiveShift(user.id, onDate);
    if (existing) return existing;

    const nowIso = new Date().toISOString();
    const waypoints: ShiftPoint[] = coords
      ? [{ lat: coords.lat, lng: coords.lng, at: nowIso, label: startPlace.trim() || 'Start' }]
      : [];

    const shift: FieldShift = {
      id: 'sh_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      workspace_id: wsId,
      officer_id: user.id,
      officer_name: user.name,
      officer_code: user.staff_code || '',
      shift_date: onDate,
      status: 'active',
      started_at: nowIso,
      start_place: startPlace.trim() || (coords ? `${coords.lat}, ${coords.lng}` : 'Starting Point'),
      start_lat: coords?.lat,
      start_lng: coords?.lng,
      waypoints,
      travelled_km: 0,
      total_collected: 0,
      receipt_count: 0,
      cash_collected: 0,
      upi_collected: 0,
      bank_collected: 0,
    };
    return shiftManager.saveShift(shift);
  },

  addWaypoint(shiftId: string, lat: number, lng: number, label = 'Stop') {
    const shift = shiftManager.getShifts().find(s => s.id === shiftId);
    if (!shift || shift.status !== 'active') return;
    const last = shift.waypoints[shift.waypoints.length - 1];
    if (last && haversineKm(last.lat, last.lng, lat, lng) < 0.02) return; // ignore < 20m jitter
    shift.waypoints.push({ lat, lng, at: new Date().toISOString(), label });
    shift.travelled_km = calcRouteKm(shift.waypoints);
    shiftManager.saveShift(shift);
  },

  recordPaymentToActiveShift(
    amount: number,
    payMode: PaymentMode,
    onDate: string = today(),
    coords?: { lat: number; lng: number } | null,
    label?: string
  ) {
    const user = userManager.getCurrentUser();
    if (!user) return;
    const active = shiftManager.getActiveShift(user.id, onDate);
    if (!active) return;

    active.total_collected = Number(active.total_collected || 0) + Number(amount || 0);
    active.receipt_count = Number(active.receipt_count || 0) + 1;
    if (payMode === 'upi') active.upi_collected = Number(active.upi_collected || 0) + Number(amount || 0);
    else if (payMode === 'bank') active.bank_collected = Number(active.bank_collected || 0) + Number(amount || 0);
    else active.cash_collected = Number(active.cash_collected || 0) + Number(amount || 0);

    if (coords) {
      const last = active.waypoints[active.waypoints.length - 1];
      if (!last || haversineKm(last.lat, last.lng, coords.lat, coords.lng) >= 0.02) {
        active.waypoints.push({ lat: coords.lat, lng: coords.lng, at: new Date().toISOString(), label: label || 'Collection Stop' });
      }
    }
    active.travelled_km = calcRouteKm(active.waypoints);
    shiftManager.saveShift(active);
  },

  reversePaymentFromActiveShift(amount: number, payMode: PaymentMode = 'cash', onDate: string = today(), officerId?: string) {
    const uidTarget = officerId || userManager.getCurrentUser()?.id;
    const active = shiftManager.getActiveShift(uidTarget, onDate);
    if (!active) return;
    active.total_collected = Math.max(0, Number(active.total_collected || 0) - Number(amount || 0));
    active.receipt_count = Math.max(0, Number(active.receipt_count || 0) - 1);
    if (payMode === 'upi') active.upi_collected = Math.max(0, Number(active.upi_collected || 0) - Number(amount || 0));
    else if (payMode === 'bank') active.bank_collected = Math.max(0, Number(active.bank_collected || 0) - Number(amount || 0));
    else active.cash_collected = Math.max(0, Number(active.cash_collected || 0) - Number(amount || 0));
    shiftManager.saveShift(active);
  },

  endShift(
    shiftId: string,
    endPlace: string,
    coords?: { lat: number; lng: number } | null,
    manualKm?: number
  ): FieldShift | null {
    const shift = shiftManager.getShifts().find(s => s.id === shiftId);
    if (!shift) return null;
    const nowIso = new Date().toISOString();
    if (coords) {
      shift.waypoints.push({ lat: coords.lat, lng: coords.lng, at: nowIso, label: endPlace.trim() || 'End' });
      shift.end_lat = coords.lat;
      shift.end_lng = coords.lng;
    }
    const gpsKm = calcRouteKm(shift.waypoints);
    shift.travelled_km = typeof manualKm === 'number' && manualKm > 0 ? Math.round(manualKm * 100) / 100 : gpsKm;
    if (typeof manualKm === 'number' && manualKm > 0) shift.manual_km = manualKm;
    shift.end_place = endPlace.trim() || (coords ? `${coords.lat}, ${coords.lng}` : 'End Point');
    shift.ended_at = nowIso;
    shift.status = 'ended';
    return shiftManager.saveShift(shift);
  },
};

// -------------------------------------------------------------
// Excel Multi-Sheet SpreadsheetML Generator
// -------------------------------------------------------------
export function generateExcelWorkbook(
  workspaceName: string,
  customers: Customer[],
  loans: Loan[],
  payments: Payment[],
  rows: Row[]
): string {
  const sanitize = (val: any) => String(val ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' } as any)[c]);

  const customerRowsXml = customers.map(c => `
    <Row>
      <Cell><Data ss:Type="String">${sanitize(c.id)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.name)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.phone)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.area)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.village)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.address)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.loc)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.id_note)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.guarantor)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.notes)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(c.created_at)}</Data></Cell>
    </Row>
  `).join('');

  const loanRowsXml = rows.map(r => `
    <Row>
      <Cell><Data ss:Type="String">${sanitize(r.l.id)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.l.parent_loan_id ? 'Child Loan' : 'Main Loan')}${r.l.loan_label ? ' (' + sanitize(r.l.loan_label) + ')' : ''}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.c.name)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.c.phone)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.l.mode)}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.l.principal}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.l.int_type)}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.l.int_val}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.l.total}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.l.n}</Data></Cell>
      <Cell><Data ss:Type="Number">${Math.round(r.l.inst)}</Data></Cell>
      <Cell><Data ss:Type="Number">${Math.round(r.paid)}</Data></Cell>
      <Cell><Data ss:Type="Number">${Math.round(r.outstanding)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.l.start_date)}</Data></Cell>
      <Cell><Data ss:Type="String">${r.cleared ? 'Cleared' : (r.risk ? 'High Risk' : 'Active')}</Data></Cell>
    </Row>
  `).join('');

  const paymentRowsXml = payments.map(p => {
    const l = loans.find(x => x.id === p.loan_id);
    const cust = customers.find(c => l && l.customer_id === c.id);
    return `
      <Row>
        <Cell><Data ss:Type="String">${sanitize(p.id)}</Data></Cell>
        <Cell><Data ss:Type="String">${sanitize(p.paid_on)}</Data></Cell>
        <Cell><Data ss:Type="String">${sanitize(cust ? cust.name : 'Unknown')}</Data></Cell>
        <Cell><Data ss:Type="String">${sanitize(l ? (l.loan_label || (l.parent_loan_id ? 'Child Loan' : 'Main Loan')) : p.loan_id)}</Data></Cell>
        <Cell><Data ss:Type="Number">${p.amount}</Data></Cell>
        <Cell><Data ss:Type="String">${sanitize((p.pay_mode || 'cash').toUpperCase())}</Data></Cell>
        <Cell><Data ss:Type="String">${sanitize(formatPayType(p.pay_type))}</Data></Cell>
        <Cell><Data ss:Type="String">${sanitize(p.notes)}</Data></Cell>
      </Row>
    `;
  }).join('');

  const ledgerRowsXml = rows.map(r => `
    <Row>
      <Cell><Data ss:Type="String">${sanitize(r.c.name)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.c.phone)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.c.village || r.c.area)}</Data></Cell>
      <Cell><Data ss:Type="String">${sanitize(r.l.mode)}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.l.principal}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.l.total}</Data></Cell>
      <Cell><Data ss:Type="Number">${Math.round(r.paid)}</Data></Cell>
      <Cell><Data ss:Type="Number">${Math.round(r.outstanding)}</Data></Cell>
      <Cell><Data ss:Type="Number">${r.progressPct}%</Data></Cell>
      <Cell><Data ss:Type="String">${r.cleared ? 'Repaid' : 'Pending'}</Data></Cell>
    </Row>
  `).join('');

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#2563EB" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Center"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Customers">
  <Table>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">ID</Data></Cell>
    <Cell><Data ss:Type="String">Customer Name</Data></Cell>
    <Cell><Data ss:Type="String">Phone Number</Data></Cell>
    <Cell><Data ss:Type="String">District / Area</Data></Cell>
    <Cell><Data ss:Type="String">Village</Data></Cell>
    <Cell><Data ss:Type="String">Address</Data></Cell>
    <Cell><Data ss:Type="String">GPS Location</Data></Cell>
    <Cell><Data ss:Type="String">ID Proof</Data></Cell>
    <Cell><Data ss:Type="String">Guarantor</Data></Cell>
    <Cell><Data ss:Type="String">Notes</Data></Cell>
    <Cell><Data ss:Type="String">Created At</Data></Cell>
   </Row>
   ${customerRowsXml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Loans">
  <Table>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Loan ID</Data></Cell>
    <Cell><Data ss:Type="String">Hierarchy / Label</Data></Cell>
    <Cell><Data ss:Type="String">Customer</Data></Cell>
    <Cell><Data ss:Type="String">Phone</Data></Cell>
    <Cell><Data ss:Type="String">Mode</Data></Cell>
    <Cell><Data ss:Type="String">Principal (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Int Type</Data></Cell>
    <Cell><Data ss:Type="String">Int Rate</Data></Cell>
    <Cell><Data ss:Type="String">Total (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Installments</Data></Cell>
    <Cell><Data ss:Type="String">Per Inst (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Repaid (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Balance (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Start Date</Data></Cell>
    <Cell><Data ss:Type="String">Status</Data></Cell>
   </Row>
   ${loanRowsXml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Payment Collections">
  <Table>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Receipt ID</Data></Cell>
    <Cell><Data ss:Type="String">Paid Date</Data></Cell>
    <Cell><Data ss:Type="String">Customer</Data></Cell>
    <Cell><Data ss:Type="String">Loan Account</Data></Cell>
    <Cell><Data ss:Type="String">Amount Paid (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Payment Mode</Data></Cell>
    <Cell><Data ss:Type="String">Payment Type</Data></Cell>
    <Cell><Data ss:Type="String">Notes</Data></Cell>
   </Row>
   ${paymentRowsXml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="Ledger Summary">
  <Table>
   <Row ss:StyleID="Header">
    <Cell><Data ss:Type="String">Customer</Data></Cell>
    <Cell><Data ss:Type="String">Phone</Data></Cell>
    <Cell><Data ss:Type="String">Village</Data></Cell>
    <Cell><Data ss:Type="String">Mode</Data></Cell>
    <Cell><Data ss:Type="String">Principal Given (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Total Due (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Repaid (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Balance Left (₹)</Data></Cell>
    <Cell><Data ss:Type="String">Progress</Data></Cell>
    <Cell><Data ss:Type="String">Status</Data></Cell>
   </Row>
   ${ledgerRowsXml}
  </Table>
 </Worksheet>
</Workbook>`;
}

export function downloadExcelFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.xls') ? filename : filename + '.xls';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// -------------------------------------------------------------
// Cloud Backup & Restore Engine
// -------------------------------------------------------------
export async function backupWorkspaceToCloud(): Promise<{ success: boolean; message: string }> {
  const client = getSupabase();
  const ws = db.getCurrentWorkspace();
  if (!ws) return { success: false, message: 'No active workspace to backup' };
  if (!client) return { success: false, message: 'Configure Supabase credentials first' };

  try {
    const customers = db.getCustomers(ws.id);
    const loans = db.getLoans(ws.id);
    const payments = db.getPayments(ws.id);
    const plans = db.getPlanDays(ws.id);
    const shifts = shiftManager.getShifts(ws.id);

    await client.from('cm_workspaces').upsert({
      id: ws.id,
      name: ws.name,
      owner_id: ws.owner_id,
      owner_email: ws.owner_email,
      daily_on: ws.daily_on,
      weekly_on: ws.weekly_on,
      currency: ws.currency || 'INR',
      default_pay_mode: ws.default_pay_mode || 'cash',
      risk_threshold: ws.risk_threshold || 3,
      default_loan_mode: ws.default_loan_mode || 'daily',
      default_int_type: ws.default_int_type || 'pct',
      default_int_val: ws.default_int_val ?? 10,
      default_installments: ws.default_installments ?? 50,
      round_installment: !!ws.round_installment,
      auto_lock_app: ws.auto_lock_app !== false,
      created_at: ws.created_at,
      cloud_sync: true,
      last_cloud_backup: new Date().toISOString(),
    });

    if (customers.length) {
      const { error } = await client.from('cm_customers').upsert(customers.map(c => ({ ...c, workspace_id: ws.id, org_id: ws.id })));
      if (error) throw error;
    }
    if (loans.length) {
      const { error } = await client.from('cm_loans').upsert(loans.map(l => ({ ...l, workspace_id: ws.id, org_id: ws.id })));
      if (error) throw error;
    }
    if (payments.length) {
      const { error } = await client.from('cm_payments').upsert(payments.map(p => ({ ...p, workspace_id: ws.id, org_id: ws.id })));
      if (error) throw error;
    }
    if (plans.length) {
      const { error } = await client.from('cm_plan_days').upsert(plans.map(p => ({ ...p, workspace_id: ws.id, org_id: ws.id })));
      if (error) throw error;
    }
    if (shifts.length) {
      const { error } = await client.from('cm_shifts').upsert(shifts);
      if (error) throw error;
    }
    await cloudSync.flushQueue();

    ws.cloud_sync = true;
    ws.last_cloud_backup = new Date().toISOString();
    db.saveWorkspace(ws);
    db.setCurrentWorkspace(ws);

    return { success: true, message: `Cloud sync complete! Backed up ${customers.length} customers, ${loans.length} loans, ${payments.length} receipts.` };
  } catch (err: any) {
    return { success: false, message: err.message || 'Cloud backup failed' };
  }
}

export async function restoreWorkspaceFromCloud(): Promise<{ success: boolean; message: string }> {
  const client = getSupabase();
  const ws = db.getCurrentWorkspace();
  if (!ws) return { success: false, message: 'No active workspace selected' };
  if (!client) return { success: false, message: 'Supabase credentials required' };

  try {
    const ok = await cloudSync.pullWorkspaceData(ws.id);
    if (!ok) return { success: false, message: 'Could not reach Supabase tables. Verify schema.sql ran in Supabase SQL Editor.' };
    return { success: true, message: 'Live records synced successfully from Supabase Cloud!' };
  } catch (err: any) {
    return { success: false, message: err.message || 'Cloud restore failed' };
  }
}

// -------------------------------------------------------------
// App Bootstrapper & Navigation
// -------------------------------------------------------------
const NAV_SVGS: Record<string, string> = {
  dashboard: `<svg class="nav-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`,
  today: `<svg class="nav-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2" ry="2"/><line x1="16" x2="16" y1="2" y2="6"/><line x1="8" x2="8" y1="2" y2="6"/><line x1="3" x2="21" y1="10" y2="10"/><path d="m9 16 2 2 4-4"/></svg>`,
  route: `<svg class="nav-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>`,
  customers: `<svg class="nav-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  ledger: `<svg class="nav-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z"/><path d="M6 6h10"/><path d="M6 10h10"/><path d="M6 14h6"/></svg>`,
  settings: `<svg class="nav-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
};

const NAV_ITEMS: [string, string][] = [
  ['dashboard', 'Home'],
  ['today', 'Today'],
  ['route', 'Route'],
  ['customers', 'Customers'],
  ['ledger', 'Ledger'],
  ['settings', 'Settings'],
];

export async function boot(): Promise<Workspace> {
  initTheme();
  pwaManager.init();

  window.addEventListener('error', (e) => {
    console.error('Captured window error:', e);
    renderErrorFallback(e.message || 'An unexpected script error occurred.');
  });
  window.addEventListener('unhandledrejection', (e) => {
    if (e.reason && typeof e.reason === 'object' && e.reason.message?.includes('AbortError')) return;
  });

  const here = (location.pathname.split('/').pop() || 'index').replace('.html', '') || 'index';

  // If on index, login, or officer portal, do not redirect
  if (here === 'index' || here === 'login' || here === 'officer') {
    return { id: '', name: 'Gateway', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // 1. Check Active Authenticated Session (requires password authentication)
  const session = authSession.getActiveSession();
  if (!session || !session.userId) {
    // Loophole closed: Not actively authenticated with password!
    authSession.endSession();
    location.href = 'index.html';
    return { id: '', name: 'Setup', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // 2. Fetch client record locally first; only pull cloud synchronously if missing
  let user = userManager.getUsers().find(u => u.id === session.userId || u.email.toLowerCase() === session.email.toLowerCase());
  if (!user) {
    await cloudSync.pullDirectory();
    user = userManager.getUsers().find(u => u.id === session.userId || u.email.toLowerCase() === session.email.toLowerCase());
  }
  if (!user || user.role === 'admin') {
    authSession.endSession();
    location.href = 'index.html';
    return { id: '', name: 'Setup', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // Keep local session user fresh
  localStorage.setItem(LS_KEYS.CURRENT_USER, JSON.stringify(user));

  // 3. Check Permission Status: If user is Pending approval, block from dashboard!
  if (user.status === 'pending') {
    location.href = 'index.html?pending=1';
    return { id: '', name: 'Pending Approval', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // 4. If rejected/suspended, block from dashboard!
  if (user.status === 'rejected') {
    authSession.endSession();
    location.href = 'index.html?suspended=1';
    return { id: '', name: 'Suspended', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // 5. Must be strictly approved
  if (user.status !== 'approved') {
    authSession.endSession();
    location.href = 'index.html';
    return { id: '', name: 'Setup', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // 6. User is Approved: check if they have a workspace
  let ws = db.getCurrentWorkspace();
  if (!ws) {
    if (user.role === 'collector') {
      authSession.endSession();
      location.href = 'officer.html';
      return { id: '', name: 'Setup', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
    }
    location.href = 'index.html?setup=1';
    return { id: '', name: 'Setup', owner_id: '', owner_email: '', daily_on: true, weekly_on: true, currency: 'INR', created_at: '', cloud_sync: false };
  }

  // Sync latest directory & workspace records in background without blocking mobile render
  void cloudSync.syncNow(ws.id);

  // 7. Role-Based Route Authorization Guard & Dedicated Officer Field UI
  const perms = getUserPermissions(user);
  const isOfficer = user.role === 'collector';
  document.body.classList.toggle('officer-ui', isOfficer);

  if (isOfficer) {
    if (here === 'ledger' && !perms.can_view_ledger) {
      location.href = 'today.html';
      return ws;
    }
    if (here === 'dashboard') {
      location.href = 'today.html';
      return ws;
    }
  }

  // 8. Auto Screen Lock on Web App Launch & Background Resume
  const hasQuickUnlock = biometricAuth.hasEnrolledForEmail(user.email) || biometricAuth.hasPin(user.id);
  const autoLockEnabled = ws.auto_lock_app !== false;
  if (hasQuickUnlock && autoLockEnabled && biometricAuth.isAppLocked()) {
    showAppLockOverlay(user);
  } else {
    biometricAuth.markSessionUnlocked();
  }

  if (!(window as any).__cmBootBound) {
    (window as any).__cmBootBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        localStorage.setItem(APP_HIDDEN_AT_KEY, String(Date.now()));
      } else {
        const hiddenAt = Number(localStorage.getItem(APP_HIDDEN_AT_KEY) || 0);
        const curU = userManager.getCurrentUser();
        const curW = db.getCurrentWorkspace();
        if (hiddenAt && Date.now() - hiddenAt > 30000 && curU && curW?.auto_lock_app !== false) {
          const canUnlock = biometricAuth.hasEnrolledForEmail(curU.email) || biometricAuth.hasPin(curU.id);
          if (canUnlock) {
            biometricAuth.lockApp();
            showAppLockOverlay(curU);
          }
        }
        if (curW?.id) void cloudSync.syncNow(curW.id);
      }
    });
    window.addEventListener('online', () => {
      const curW = db.getCurrentWorkspace();
      if (curW?.id) void cloudSync.syncNow(curW.id);
    });
  }

  const allowedNav = NAV_ITEMS.filter(([h]) => {
    if (isOfficer) {
      if (h === 'dashboard') return false;
      if (h === 'ledger' && !perms.can_view_ledger) return false;
    }
    return true;
  }).map(([h, title]) => [h, isOfficer && h === 'settings' ? 'Security' : title] as [string, string]);

  // Render Top Header (Strictly Client Business UI — Zero Platform Admin Exposure)
  const hh = here === 'plan' ? 'today' : here;
  const isCloud = !!getSupabase();
  const roleLabel = user.role === 'owner'
    ? 'Admin'
    : `Officer${user.staff_code ? ' · ' + user.staff_code : ''}`;
  const dateStr = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

  const svgBrand = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M3 10h18"/><path d="M5 6l7-3 7 3"/><path d="M4 10v11"/><path d="M20 10v11"/><path d="M8 14v3"/><path d="M12 14v3"/><path d="M16 14v3"/></svg>`;
  const svgSync = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;
  const svgLock = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  const svgSignOut = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>`;

  document.querySelector('header.top-header')?.remove();
  document.querySelector('nav.bottom-nav')?.remove();

  const topHeaderHtml = `
    <header class="top-header">
      <div class="brand-wrap">
        <div class="brand-avatar">${svgBrand}</div>
        <div class="brand-info">
          <div style="display: flex; align-items: center; gap: 6px;">
            <h1 class="brand-title">${esc(ws.name)}</h1>
            <span class="tag ${user.role === 'owner' ? 'tag-plan' : 'tag-mode'}" style="font-size: 10px;">${roleLabel}</span>
          </div>
          <div class="brand-meta">
            <span class="badge ${isCloud ? 'badge-cloud' : 'badge-local'}">
              <span style="width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block;"></span>
              ${isCloud ? 'Live Sync' : 'Offline Mode'}
            </span>
            <span class="date-chip">${esc(user.name || user.email)}${perms.assigned_area ? ` · ${esc(perms.assigned_area)}` : ''}</span>
            <span class="date-chip">· ${dateStr}</span>
          </div>
        </div>
      </div>
      <nav class="header-nav">
        ${allowedNav.map(([h, title]) => `
          <a href="${h}.html" class="header-nav-item ${h === hh ? 'active' : ''}">
            <span class="header-nav-icon">${NAV_SVGS[h] || ''}</span>
            <span class="header-nav-label">${title}</span>
          </a>
        `).join('')}
      </nav>

      <div class="header-actions">
        ${isCloud ? `
          <button class="theme-btn" id="btn-sync-now" title="Sync Live Data Now" type="button">${svgSync}</button>
        ` : ''}
        ${hasQuickUnlock ? `
          <button class="theme-btn" id="btn-app-lock" title="Lock App (Face ID / PIN)" type="button">${svgLock}</button>
        ` : ''}
        <button class="theme-btn" id="theme-toggle" title="Toggle Light/Dark Theme" type="button">
          ${document.documentElement.getAttribute('data-theme') === 'light' ? '🌙' : '☀️'}
        </button>
        <button class="btn btn-secondary" id="btn-top-logout" style="font-size: 12px; padding: 6px 11px; min-height: 34px;" type="button" title="Sign Out of Business Workspace">
          <span class="btn-text-desktop" style="display:inline-flex;align-items:center;gap:5px;">${svgSignOut} Sign Out</span>
          <span class="btn-text-mobile" style="display: none; align-items:center;">${svgSignOut}</span>
        </button>
      </div>
    </header>
  `;

  const navHtml = `
    <nav class="bottom-nav">
      ${allowedNav.map(([h, title]) => `
        <a href="${h}.html" class="nav-item ${h === hh ? 'active' : ''}">
          <div class="nav-icon-wrap">${NAV_SVGS[h] || ''}</div>
          <span class="nav-label">${title}</span>
        </a>
      `).join('')}
    </nav>
  `;

  document.body.insertAdjacentHTML('afterbegin', topHeaderHtml);
  document.body.insertAdjacentHTML('beforeend', navHtml);

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const next = toggleTheme();
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = next === 'light' ? '🌙' : '☀️';
  });

  document.getElementById('btn-app-lock')?.addEventListener('click', () => {
    biometricAuth.lockApp();
    showAppLockOverlay(user);
  });

  document.getElementById('btn-sync-now')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-sync-now');
    if (btn) btn.style.opacity = '0.5';
    const ok = await cloudSync.syncNow(ws.id);
    if (btn) btn.style.opacity = '1';
    toast(ok ? 'Live data synced across devices!' : 'Cloud sync skipped (check connection/Supabase setup).', ok ? 'success' : 'info');
  });

  document.getElementById('btn-top-logout')?.addEventListener('click', async () => {
    biometricAuth.unlockApp();
    const wasOfficer = user.role === 'collector';
    userManager.setCurrentUser(null);
    const client = getSupabase();
    if (client) { try { await client.auth.signOut(); } catch {} }
    toast('Signed out from workspace', 'info');
    setTimeout(() => location.href = wasOfficer ? 'officer.html' : 'index.html', 300);
  });

  return ws;
}

export function showAppLockOverlay(user: UserAccount) {
  document.getElementById('cm-lock-overlay')?.remove();
  const hasBio = biometricAuth.hasEnrolledForEmail(user.email);
  const hasPin = biometricAuth.hasPin(user.id);

  const overlay = document.createElement('div');
  overlay.id = 'cm-lock-overlay';
  overlay.className = 'cm-modal-overlay cm-lock-overlay';
  overlay.innerHTML = `
    <div class="cm-modal-card" style="max-width: 380px; text-align: center;">
      <div style="width: 52px; height: 52px; border-radius: 14px; background: var(--primary-light); color: var(--primary); display: flex; align-items: center; justify-content: center; margin: 0 auto 12px; border: 1px solid var(--primary-border); box-shadow: var(--skeuo-bevel), var(--shadow-xs);">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
      </div>
      <h2 style="font-size: 19px; font-weight: 800; color: var(--tx);">Workspace Locked</h2>
      <p style="font-size: 13px; color: var(--mu); margin: 4px 0 18px;">
        ${esc(user.name)} (${esc(user.email)})
      </p>

      ${hasBio ? `
        <button class="btn btn-primary btn-block" id="btn-unlock-bio" type="button" style="padding: 13px; margin-bottom: 12px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/></svg>
          Unlock with Face ID / Fingerprint
        </button>
      ` : ''}

      ${hasPin ? `
        <div class="form-field" style="text-align: left; margin-bottom: 12px;">
          <label for="lock-pin-input">Or Enter 4–6 Digit Quick PIN</label>
          <input id="lock-pin-input" type="password" inputmode="numeric" maxlength="6" placeholder="••••" style="text-align: center; font-size: 22px; letter-spacing: 8px; font-weight: 800;">
        </div>
        <button class="btn btn-secondary btn-block" id="btn-unlock-pin" type="button" style="margin-bottom: 10px;">
          Unlock with PIN
        </button>
      ` : ''}

      <button class="btn btn-outline btn-block" id="btn-lock-signout" type="button" style="font-size: 12px;">
        Sign Out & Switch Account
      </button>
    </div>
  `;
  document.body.appendChild(overlay);

  const triggerBio = async () => {
    const res = await biometricAuth.authenticate(user.email);
    if (res.success) {
      biometricAuth.unlockApp();
      overlay.remove();
      toast('Unlocked with Face ID / Device Lock', 'success');
    } else if (res.error) {
      toast(res.error, 'error');
    }
  };

  document.getElementById('btn-unlock-bio')?.addEventListener('click', triggerBio);

  const checkPin = async (silentOnIncomplete = false) => {
    const rl = rateLimiter.check('pin:' + user.id);
    if (!rl.allowed) {
      toast(`PIN locked for ${rl.waitSeconds}s due to repeated wrong attempts. Use Face ID or Sign Out.`, 'error');
      return;
    }
    const pin = (document.getElementById('lock-pin-input') as HTMLInputElement)?.value.trim() || '';
    if (await biometricAuth.verifyPin(user.id, pin)) {
      biometricAuth.unlockApp();
      overlay.remove();
      toast('Workspace unlocked', 'success');
    } else if (!silentOnIncomplete) {
      const rlAfter = rateLimiter.check('pin:' + user.id);
      if (!rlAfter.allowed) {
        toast(`Too many failed PIN attempts. Locked for ${rlAfter.waitSeconds}s.`, 'error');
      } else {
        toast(`Incorrect 4–6 digit PIN (${5 - rlAfter.attempts} left)`, 'error');
      }
    }
  };

  document.getElementById('btn-unlock-pin')?.addEventListener('click', () => checkPin(false));
  document.getElementById('lock-pin-input')?.addEventListener('input', (e) => {
    const val = ((e.target as HTMLInputElement).value || '').trim();
    if (val.length >= 4) void checkPin(true);
  });
  document.getElementById('lock-pin-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void checkPin(false);
    }
  });
  document.getElementById('btn-lock-signout')?.addEventListener('click', () => {
    biometricAuth.unlockApp();
    const wasOfficer = user.role === 'collector';
    authSession.endSession();
    location.href = wasOfficer ? 'officer.html' : 'index.html';
  });
}

// -------------------------------------------------------------
// Error Fallback UI
// -------------------------------------------------------------
export function renderErrorFallback(errorMsg: string) {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = `
    <div class="error-card card">
      <div class="error-icon">⚠️</div>
      <h2>Something needs attention</h2>
      <p class="error-msg">${esc(errorMsg)}</p>
      <div class="error-actions">
        <button class="btn btn-primary" onclick="location.reload()">🔄 Refresh Page</button>
        <button class="btn btn-secondary" onclick="location.href='dashboard.html'">🏠 Back to Dashboard</button>
      </div>
    </div>
  `;
}

// -------------------------------------------------------------
// Financial Metrics Loader
// -------------------------------------------------------------
export async function load(on = today()) {
  const ws = db.getCurrentWorkspace();
  const customers = db.getCustomers(ws?.id);
  const loans = db.getLoans(ws?.id);
  const payments = db.getPayments(ws?.id);

  const cm = new Map<string, Customer>(customers.map(c => [c.id, c]));
  const loanMap = new Map<string, Loan>(loans.map(l => [l.id, l]));
  const childCountMap = new Map<string, number>();
  loans.forEach(l => {
    if (l.parent_loan_id) {
      childCountMap.set(l.parent_loan_id, (childCountMap.get(l.parent_loan_id) || 0) + 1);
    }
  });

  const paid = new Map<string, number>();
  const paidOn = new Map<string, number>();
  const todayPaymentsMap = new Map<string, Payment[]>();

  payments.forEach(p => {
    paid.set(p.loan_id, (paid.get(p.loan_id) || 0) + Number(p.amount));
    if (p.paid_on === on) {
      paidOn.set(p.loan_id, (paidOn.get(p.loan_id) || 0) + Number(p.amount));
      const arr = todayPaymentsMap.get(p.loan_id) || [];
      arr.push(p);
      todayPaymentsMap.set(p.loan_id, arr);
    }
  });

  const rows: Row[] = loans
    .filter(l => cm.has(l.customer_id))
    .map(l => {
      const customer = cm.get(l.customer_id)!;
      const total = Number(l.total);
      const inst = Number(l.inst);
      const s = stepOf(l);
      const days = dd(l.start_date, on);
      const k = days >= 0 ? Math.min(l.n, Math.floor(days / s) + 1) : 0;
      const p = paid.get(l.id) || 0;
      const cleared = total - p <= 0.5;
      const outstanding = cleared ? 0 : total - p;
      const targetSoFar = Math.min(total, k * inst);
      const pending = Math.min(outstanding, Math.max(0, targetSoFar - p));
      const dueToday = days >= 0 && days % s === 0 && (days / s) < l.n;
      const pOn = paidOn.get(l.id) || 0;
      const isPastEnd = on > endDate(l);
      const risk = outstanding > 0 && (isPastEnd || pending >= 3 * inst);
      const progressPct = total > 0 ? Math.min(100, Math.round((p / total) * 100)) : 0;

      return {
        l,
        c: customer,
        paid: p,
        outstanding,
        pending,
        dueToday,
        cleared,
        paidOn: pOn,
        risk,
        progressPct,
        todayPayments: todayPaymentsMap.get(l.id) || [],
        parentLoan: l.parent_loan_id ? loanMap.get(l.parent_loan_id) : undefined,
        childCount: childCountMap.get(l.id) || 0,
      };
    });

  return { customers, loans, payments, rows };
}

export async function planned(on: string): Promise<Set<string>> {
  const ws = db.getCurrentWorkspace();
  const plans = db.getPlanDays(ws?.id);
  return new Set(plans.filter(p => p.day === on).map(p => p.loan_id));
}

export const todayList = (rows: Row[], pl: Set<string>) =>
  rows.filter(r => (!r.cleared && (r.dueToday || r.pending > 0 || pl.has(r.l.id))) || r.paidOn > 0);

export const dueAmt = (r: Row) => Math.max(r.pending, Math.min(Number(r.l.inst), r.outstanding));

// -------------------------------------------------------------
// Payment Actions
// -------------------------------------------------------------
export async function pay(
  loan_id: string,
  amount: number,
  on: string = today(),
  pay_mode: PaymentMode = 'cash',
  pay_type: PaymentType = 'installment',
  notes = ''
): Promise<void> {
  const saved = db.addPayment(loan_id, amount, on, notes, pay_mode, pay_type);
  auditLog.log('collect_payment', saved.id, { loan_id, amount, pay_mode, pay_type });

  // Attribute collection to active shift & update GPS distance waypoint if available
  let stopCoords: { lat: number; lng: number } | null = null;
  const loan = db.getLoans().find(l => l.id === loan_id);
  const cust = loan ? db.getCustomers().find(c => c.id === loan.customer_id) : null;
  const custCoordMatch = (cust?.loc || '').match(/(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (custCoordMatch) {
    stopCoords = { lat: parseFloat(custCoordMatch[1]), lng: parseFloat(custCoordMatch[2]) };
  }
  shiftManager.recordPaymentToActiveShift(amount, pay_mode, on, stopCoords, cust?.name || 'Collection Stop');
  captureBrowserLocation().then(livePos => {
    const active = shiftManager.getActiveShift(undefined, on);
    if (livePos && active) shiftManager.addWaypoint(active.id, livePos.lat, livePos.lng, cust?.name || 'Live Stop');
  }).catch(() => {});
  void cloudSync.flushQueue();
}

export async function undo(loan_id: string, on: string = today()): Promise<void> {
  const removed = db.undoLastPayment(loan_id, on);
  if (removed) {
    shiftManager.reversePaymentFromActiveShift(removed.amount, removed.pay_mode || 'cash', on, removed.by_user);
    auditLog.log('undo_payment', removed.id, { loan_id, amount: removed.amount, pay_mode: removed.pay_mode });
  }
  void cloudSync.flushQueue();
}

// -------------------------------------------------------------
// Collection Card Component (Popup-Gated — Zero Accidental 1-Tap Clears)
// -------------------------------------------------------------
export function rowHtml(r: Row, isPlanned = false, extraHtml = ''): string {
  const d = Math.round(dueAmt(r));
  const c = r.c;
  const done = r.paidOn > 0;
  const curUser = userManager.getCurrentUser();
  const perms = getUserPermissions(curUser);
  const loanName = r.l.loan_label || (r.l.parent_loan_id ? 'Child Loan' : 'Main Loan');
  const lastPay = r.todayPayments.length ? r.todayPayments[r.todayPayments.length - 1] : null;
  const remMsg = `Hello ${c.name}, collection of ${money(d)} (${loanName}) is due today. Please keep it ready. - ${db.getCurrentWorkspace()?.name || 'Collection Manager'}`;
  const recMsg = `Receipt: Received ${money(r.paidOn)} (${formatPayMode(lastPay?.pay_mode)} · ${formatPayType(lastPay?.pay_type)}) on ${today()} from ${c.name} for ${loanName}. Remaining balance: ${money(r.outstanding)}. Thank you. - ${db.getCurrentWorkspace()?.name || 'Collection Manager'}`;

  const statusTags = [
    `<span class="tag tag-mode">${r.l.mode}</span>`,
    r.l.parent_loan_id
      ? `<span class="tag tag-child">↳ ${esc(loanName)}${r.parentLoan ? ` (${esc(r.parentLoan.loan_label || 'Main')})` : ''}</span>`
      : (r.childCount > 0 ? `<span class="tag tag-plan">${esc(loanName)} · ${r.childCount} Child</span>` : ''),
    r.pending > Number(r.l.inst) && !done ? `<span class="tag tag-overdue">⚠️ Overdue ${money(r.pending)}</span>` : '',
    r.risk ? `<span class="tag tag-risk">🚨 High Risk</span>` : '',
    isPlanned ? `<span class="tag tag-plan">📅 Planned</span>` : '',
    done ? `<span class="tag tag-success">✓ Paid ${money(r.paidOn)}</span>` : '',
  ].filter(Boolean).join(' ');

  const todayReceiptsHtml = done ? `
    <div class="today-receipts-strip">
      ${r.todayPayments.map(tp => `
        <span class="receipt-pill">
          ${formatPayMode(tp.pay_mode)} · <b>${formatPayType(tp.pay_type)}</b> · ${money(tp.amount)}${tp.collected_by_name ? ` · ${esc(tp.collected_by_name)}` : ''}
        </span>
      `).join('')}
    </div>
  ` : '';

  const locationText = [c.village, c.area].filter(Boolean).join(', ');

  return `
    <div class="collect-card ${done ? 'is-collected' : ''} ${r.risk ? 'is-risk' : ''} ${r.l.parent_loan_id ? 'is-child-loan' : ''}">
      <div class="collect-main">
        <div class="collect-header">
          <div class="customer-info">
            <h3 class="customer-name">${esc(c.name)}</h3>
            <div class="tags-row">${statusTags}</div>
          </div>
          <div class="balance-badge">
            <span class="sub-label">Balance</span>
            <span class="balance-num">${money(r.outstanding)}</span>
          </div>
        </div>

        <div class="collect-meta">
          <span class="meta-item">📍 ${esc(locationText || 'No area set')}</span>
          <span class="meta-item">📊 ${r.progressPct}% paid (${money(r.paid)}/${money(r.l.total)})</span>
          <span class="meta-item">🗓️ ${money(r.l.inst)}/${r.l.mode === 'daily' ? 'day' : 'wk'}</span>
        </div>

        ${todayReceiptsHtml}

        <div class="progress-bar">
          <div class="progress-fill ${r.risk ? 'fill-risk' : ''}" style="width: ${r.progressPct}%"></div>
        </div>

        <div class="action-links">
          ${extraHtml}
          ${c.phone ? `<a class="action-chip" href="tel:${esc(c.phone)}">📞 Call</a>` : ''}
          ${c.phone ? `<a class="action-chip" href="${wa(c.phone, remMsg)}" target="_blank" rel="noopener">💬 Remind</a>` : ''}
          ${done && c.phone ? `<a class="action-chip action-chip-success" href="${wa(c.phone, recMsg)}" target="_blank" rel="noopener">🧾 Receipt</a>` : ''}
          ${perms.can_view_ledger ? `<a class="action-chip" href="ledger.html?c=${c.id}&loan=${r.l.id}">📒 Ledger</a>` : ''}
          ${perms.can_add_customer ? `<a class="action-chip" href="customers.html?cust=${c.id}&parent=${r.l.parent_loan_id || r.l.id}">＋ Child Loan</a>` : ''}
          ${done ? `<button class="action-chip action-chip-undo" data-a="undo" data-id="${r.l.id}" type="button">↩ Undo</button>` : ''}
        </div>
      </div>

      ${!r.cleared && perms.can_collect ? (
        done
          ? `<div class="collect-popup-trigger-row">
              <span style="font-size: 12px; color: var(--success-text); font-weight: 600;">✓ Today's collection recorded</span>
              <button class="btn btn-outline collect-popup-btn" data-a="open-collect" data-extra="1" data-id="${r.l.id}" type="button" style="font-size: 12.5px; padding: 7px 14px; min-height: 36px;">
                + Extra / Advance
              </button>
            </div>`
          : `<div class="collect-popup-trigger-row">
              <div style="font-size: 12.5px; color: var(--tx-secondary);">
                Due today: <b style="color: var(--tx); font-size: 14px;">${money(d)}</b>
              </div>
              <button class="btn btn-primary collect-popup-btn" data-a="open-collect" data-extra="0" data-id="${r.l.id}" type="button">
                Collect Payment
              </button>
            </div>`
      ) : (
        r.cleared ? `<div class="cleared-badge">✓ Loan Fully Cleared</div>` : ''
      )}
    </div>
  `;
}

// -------------------------------------------------------------
// Collect Payment Confirmation Popup Modal & Handler
// -------------------------------------------------------------
export function openCollectModal(r: Row, isExtra: boolean, onDate: string, onSuccess: () => void) {
  document.getElementById('cm-pay-modal')?.remove();

  const d = Math.round(dueAmt(r));
  const instRound = Math.round(Number(r.l.inst));
  const outRound = Math.round(r.outstanding);
  const initialAmt = isExtra ? Math.min(instRound, outRound) : d;
  const halfAmt = Math.max(1, Math.round(outRound / 2));
  const loanName = r.l.loan_label || (r.l.parent_loan_id ? 'Child Loan' : 'Main Loan');

  let selectedMode: PaymentMode = db.getCurrentWorkspace()?.default_pay_mode || 'cash';

  const modal = document.createElement('div');
  modal.id = 'cm-pay-modal';
  modal.className = 'cm-modal-overlay';
  modal.innerHTML = `
    <div class="cm-modal-card" role="dialog" aria-modal="true" aria-labelledby="pm-title">
      <div class="cm-modal-header">
        <div>
          <span class="sub-label">${isExtra ? 'Extra / Advance Collection' : 'Record Collection'} · ${esc(loanName)}</span>
          <h3 id="pm-title" style="font-size: 18px; font-weight: 800; color: var(--tx); margin-top: 2px;">
            ${esc(r.c.name)}
          </h3>
        </div>
        <button class="theme-btn" id="pm-close" type="button" aria-label="Close">✕</button>
      </div>

      <div class="cm-modal-summary">
        <div>
          <span class="sub-label">Due Today</span>
          <b style="font-size: 15px; color: var(--tx);">${money(d)}</b>
        </div>
        <div>
          <span class="sub-label">Installment</span>
          <b style="font-size: 15px; color: var(--tx);">${money(instRound)}</b>
        </div>
        <div>
          <span class="sub-label">Balance Left</span>
          <b style="font-size: 15px; color: var(--primary);">${money(outRound)}</b>
        </div>
      </div>

      <div class="form-field" style="margin-top: 12px;">
        <label for="pm-amount">Enter Payment Amount (₹) *</label>
        <input id="pm-amount" type="text" inputmode="decimal" pattern="[0-9]*" value="${initialAmt}" placeholder="Enter amount"
               style="font-size: 22px; font-weight: 800; text-align: center; letter-spacing: -0.01em; padding: 12px;">
        <div class="preset-btns" style="justify-content: space-between; margin-top: 6px; flex-wrap: wrap;">
          <button class="preset-btn" type="button" data-preset="${d}">Due (${money(d)})</button>
          ${instRound !== d ? `<button class="preset-btn" type="button" data-preset="${instRound}">1 Inst (${money(instRound)})</button>` : ''}
          ${halfAmt > 0 && halfAmt < outRound ? `<button class="preset-btn" type="button" data-preset="${halfAmt}">Half (${money(halfAmt)})</button>` : ''}
          <button class="preset-btn" type="button" data-preset="${outRound}">Full (${money(outRound)})</button>
          <button class="preset-btn" type="button" data-preset="">Clear</button>
        </div>
      </div>

      <div class="form-field" style="margin-top: 12px;">
        <label>Payment Mode *</label>
        <div class="pay-mode-group" style="width: 100%;" id="pm-mode-group">
          <button type="button" class="pay-mode-pill ${selectedMode === 'cash' ? 'selected' : ''}" data-modal-pm="cash" style="flex: 1; min-height: 38px;">💵 Cash</button>
          <button type="button" class="pay-mode-pill ${selectedMode === 'upi' ? 'selected' : ''}" data-modal-pm="upi" style="flex: 1; min-height: 38px;">📱 UPI</button>
          <button type="button" class="pay-mode-pill ${selectedMode === 'bank' ? 'selected' : ''}" data-modal-pm="bank" style="flex: 1; min-height: 38px;">🏦 Bank</button>
        </div>
      </div>

      <div class="form-field" style="margin-top: 12px;">
        <label for="pm-type">Payment Type *</label>
        <select id="pm-type">
          ${!isExtra ? '<option value="auto">Auto Detect (Recommended)</option>' : ''}
          <option value="installment">Regular Installment</option>
          <option value="partial">Partial Payment</option>
          <option value="advance" ${isExtra ? 'selected' : ''}>Advance / Extra Payment</option>
          <option value="settlement">Full Settlement (Clear Loan)</option>
          <option value="penalty">Late Fee / Penalty</option>
        </select>
      </div>

      <div class="form-field" style="margin-top: 12px;">
        <label for="pm-note">Receipt Note / UPI Ref (Optional)</label>
        <input id="pm-note" type="text" placeholder="e.g. GPay #4021 or Collected by hand">
      </div>

      <div style="display: flex; gap: 10px; margin-top: 18px;">
        <button class="btn btn-secondary" id="pm-cancel" type="button" style="flex: 1;">Cancel</button>
        <button class="btn btn-primary" id="pm-confirm" type="button" style="flex: 2;">
          ✓ Collect ${money(initialAmt)}
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const amtInput = document.getElementById('pm-amount') as HTMLInputElement;
  const confirmBtn = document.getElementById('pm-confirm') as HTMLButtonElement;
  const noteInput = document.getElementById('pm-note') as HTMLInputElement;
  const typeSelect = document.getElementById('pm-type') as HTMLSelectElement;

  const updateConfirmLabel = () => {
    const val = Number((amtInput.value || '').replace(/[^0-9.]/g, '') || 0);
    const capped = Math.min(val, r.outstanding);
    confirmBtn.textContent = capped > 0 ? `✓ Collect ${money(capped)}` : '✓ Confirm Collection';
  };

  setTimeout(() => {
    amtInput.focus();
    amtInput.select();
  }, 50);

  amtInput.addEventListener('input', updateConfirmLabel);

  modal.querySelectorAll('[data-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      amtInput.value = (btn as HTMLElement).dataset.preset || '';
      updateConfirmLabel();
      amtInput.focus();
    });
  });

  modal.querySelectorAll('[data-modal-pm]').forEach(btn => {
    btn.addEventListener('click', () => {
      modal.querySelectorAll('[data-modal-pm]').forEach(x => x.classList.remove('selected'));
      btn.classList.add('selected');
      selectedMode = ((btn as HTMLElement).dataset.modalPm as PaymentMode) || 'cash';
    });
  });

  const closeModal = () => {
    document.removeEventListener('keydown', onEsc);
    modal.remove();
  };

  const onEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', onEsc);

  document.getElementById('pm-close')?.addEventListener('click', closeModal);
  document.getElementById('pm-cancel')?.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  confirmBtn.addEventListener('click', async () => {
    const cleaned = (amtInput.value || '').replace(/[^0-9.]/g, '');
    const rawVal = Number(cleaned || 0);
    if (!(rawVal > 0) || isNaN(rawVal)) {
      toast('Please enter a valid payment amount', 'error');
      amtInput.focus();
      return;
    }
    const amt = Math.min(rawVal, r.outstanding);

    let payType = (typeSelect.value || 'auto') as PaymentType | 'auto';
    if (payType === 'auto') {
      if (amt >= r.outstanding - 0.5) {
        payType = 'settlement';
      } else if (r.paidOn > 0) {
        payType = 'advance';
      } else if (amt < Math.round(r.l.inst) && amt < r.outstanding) {
        payType = 'partial';
      } else if (amt > Math.round(r.l.inst) && r.pending <= Math.round(r.l.inst)) {
        payType = 'advance';
      } else {
        payType = 'installment';
      }
    }

    confirmBtn.setAttribute('disabled', 'true');
    confirmBtn.textContent = 'Saving...';
    try {
      await pay(r.l.id, amt, onDate, selectedMode, payType, noteInput.value.trim());
      toast(`Collected ${money(amt)} (${formatPayMode(selectedMode)} · ${formatPayType(payType)})`, 'success');
      closeModal();
      onSuccess();
    } catch (err: any) {
      toast('Collection failed: ' + (err.message || 'Error'), 'error');
      confirmBtn.removeAttribute('disabled');
      updateConfirmLabel();
    }
  });
}

export function bindPay(rerender: () => void, getRows: () => Row[], on: () => string) {
  const app = $('#app');
  if (!app) return;

  app.addEventListener('click', async e => {
    const target = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
    if (!target || !target.dataset.id) return;
    e.preventDefault();

    const id = target.dataset.id;
    const action = target.dataset.a;
    const r = getRows().find(x => x.l.id === id);
    if (!r) return;

    if (action === 'open-collect') {
      const isExtra = target.dataset.extra === '1';
      openCollectModal(r, isExtra, on(), rerender);
    } else if (action === 'undo') {
      if (confirm(`Undo last payment registered today for ${r.c.name}?`)) {
        await undo(id, on());
        toast('Last payment undone', 'info');
        rerender();
      }
    }
  });
}
