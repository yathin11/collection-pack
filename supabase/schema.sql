-- =============================================================
-- Collection Manager Enterprise - Bank-Grade Security & Multi-Tenant Schema
-- Enforces Supabase Auth JWTs, Strict Tenant RLS, RBAC & Immutable Audit Logs
-- Run once in Supabase > SQL Editor
-- =============================================================

-- 1. Core Tenant Directory & Role Table (Linked strictly to auth.users)
create table if not exists cm_users (
  id text primary key, -- matches auth.uid()::text
  email text unique not null,
  staff_code text,
  name text not null,
  phone text default '',
  business_name text,
  role text not null default 'owner' check (role in ('admin', 'owner', 'collector')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  workspace_id text,
  permissions jsonb,
  device_id text,
  created_at text default to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  approved_by text,
  approved_at text,
  email_verified boolean default false,
  updated_at timestamptz default now()
);

-- 2. Workspaces Table
create table if not exists cm_workspaces (
  id text primary key,
  name text not null,
  owner_id text not null,
  owner_email text not null,
  daily_on boolean default true,
  weekly_on boolean default true,
  currency text default 'INR',
  default_pay_mode text default 'cash',
  risk_threshold int default 3,
  default_loan_mode text default 'daily',
  default_int_type text default 'pct',
  default_int_val numeric default 10,
  default_installments int default 50,
  round_installment boolean default false,
  auto_lock_app boolean default true,
  created_at text default to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  cloud_sync boolean default true,
  last_cloud_backup text,
  updated_at timestamptz default now()
);

-- 3. Officer Invite Tokens (Server-verified claiming via RPC)
create table if not exists cm_invites (
  id text primary key,
  workspace_id text not null,
  business_name text not null,
  staff_code text not null,
  officer_name text not null,
  invite_hash text not null,
  permissions jsonb,
  created_by text not null,
  claimed_by text,
  used_at timestamptz,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz default now()
);

-- 4. Workspace Data Tables
create table if not exists cm_customers (
  id text primary key,
  workspace_id text not null,
  org_id text,
  name text not null,
  phone text not null,
  area text default '',
  village text default '',
  address text default '',
  loc text default '',
  id_note text default '',
  guarantor text default '',
  notes text default '',
  created_at text,
  updated_at timestamptz default now()
);

create table if not exists cm_loans (
  id text primary key,
  workspace_id text not null,
  org_id text,
  customer_id text not null,
  parent_loan_id text,
  loan_label text default 'Main Loan',
  mode text not null default 'daily',
  principal numeric not null check (principal > 0),
  int_type text not null default 'pct',
  int_val numeric not null default 0,
  total numeric not null check (total >= principal),
  n int not null check (n > 0),
  inst numeric not null check (inst > 0),
  start_date text not null,
  created_at text,
  updated_at timestamptz default now()
);

create table if not exists cm_payments (
  id text primary key,
  workspace_id text not null,
  org_id text,
  loan_id text not null,
  paid_on text not null,
  amount numeric not null check (amount > 0),
  pay_mode text not null default 'cash',
  pay_type text not null default 'installment',
  by_user text,
  collected_by_name text,
  notes text default '',
  created_at text,
  updated_at timestamptz default now()
);

create table if not exists cm_plan_days (
  id text primary key,
  workspace_id text not null,
  org_id text,
  day text not null,
  loan_id text not null,
  updated_at timestamptz default now()
);

create table if not exists cm_shifts (
  id text primary key,
  workspace_id text not null,
  officer_id text not null,
  officer_name text not null,
  officer_code text,
  shift_date text not null,
  status text not null default 'active',
  started_at text not null,
  start_place text not null,
  start_lat double precision,
  start_lng double precision,
  ended_at text,
  end_place text,
  end_lat double precision,
  end_lng double precision,
  waypoints jsonb default '[]'::jsonb,
  travelled_km numeric default 0,
  manual_km numeric,
  total_collected numeric default 0,
  receipt_count int default 0,
  cash_collected numeric default 0,
  upi_collected numeric default 0,
  bank_collected numeric default 0,
  updated_at timestamptz default now()
);

-- 5. Immutable Security & Transaction Audit Log (Insert + Read only, zero Update/Delete)
create table if not exists audit_logs (
  id text primary key,
  workspace_id text,
  actor_id text not null,
  actor_email text,
  actor_role text,
  action text not null,
  target_id text,
  details jsonb,
  created_at timestamptz default now()
);

-- Indexes
create index if not exists idx_cm_users_ws on cm_users (workspace_id);
create index if not exists idx_cm_customers_ws on cm_customers (workspace_id);
create index if not exists idx_cm_loans_ws on cm_loans (workspace_id);
create index if not exists idx_cm_payments_ws on cm_payments (workspace_id, paid_on);
create index if not exists idx_cm_plan_ws on cm_plan_days (workspace_id, day);
create index if not exists idx_cm_shifts_ws on cm_shifts (workspace_id, shift_date);
create index if not exists idx_audit_ws on audit_logs (workspace_id, created_at desc);

-- 6. Server-Verified Identity Helpers (Security Definer)
drop function if exists public.my_org() cascade;
drop function if exists public.create_org(text) cascade;

create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from cm_users
    where id = auth.uid()::text and role = 'admin' and status = 'approved'
  );
$$;

create or replace function my_org() returns text language sql stable security definer set search_path = public as $$
  select workspace_id from cm_users
  where id = auth.uid()::text and status = 'approved'
  limit 1;
$$;

create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select role from cm_users
  where id = auth.uid()::text and status = 'approved'
  limit 1;
$$;

create or replace function is_ws_owner(ws_id text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from cm_users
    where id = auth.uid()::text
      and role = 'owner'
      and status = 'approved'
      and workspace_id = ws_id
  );
$$;

-- 7. Privilege-Escalation Prevention Trigger on cm_users
create or replace function guard_cm_users_privilege() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- SQL Editor / service role / SECURITY DEFINER RPCs have auth.uid() null or bypass via GUC
  if auth.uid() is null or current_setting('app.bypass_user_guard', true) = 'on' then
    return new;
  end if;

  if is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Normal client signup cannot self-approve or become admin
    new.id := auth.uid()::text;
    new.role := 'owner';
    new.status := 'pending';
    new.workspace_id := null;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Owner managing collectors strictly within their own workspace
    if old.role = 'collector' and is_ws_owner(old.workspace_id) then
      new.role := 'collector';
      new.workspace_id := old.workspace_id;
      return new;
    end if;

    -- Self-update: preserve role, status, and only allow owner attaching initial workspace_id
    new.role := old.role;
    new.status := old.status;
    if not (old.role = 'owner' and old.status = 'approved' and old.workspace_id is null and new.workspace_id is not null) then
      new.workspace_id := old.workspace_id;
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_cm_users on cm_users;
create trigger trg_guard_cm_users
  before insert or update on cm_users
  for each row execute function guard_cm_users_privilege();

-- 8. Server-Verified Officer Invite Claim RPC
create or replace function claim_officer_invite(
  p_invite_id text,
  p_invite_hash text,
  p_name text default null,
  p_phone text default ''
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid text := auth.uid()::text;
  v_email text;
  v_inv cm_invites%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Authentication required');
  end if;

  select * into v_inv from cm_invites where id = p_invite_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invite not found');
  end if;
  if v_inv.used_at is not null then
    return jsonb_build_object('ok', false, 'error', 'Invite already claimed');
  end if;
  if v_inv.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'Invite expired');
  end if;
  if v_inv.invite_hash <> p_invite_hash then
    return jsonb_build_object('ok', false, 'error', 'Invalid invite code');
  end if;

  select email into v_email from auth.users where id = auth.uid();

  perform set_config('app.bypass_user_guard', 'on', true);

  insert into cm_users (id, email, staff_code, name, phone, business_name, role, status, workspace_id, permissions, approved_by, approved_at, email_verified)
  values (
    v_uid,
    coalesce(v_email, ''),
    v_inv.staff_code,
    coalesce(nullif(trim(p_name), ''), v_inv.officer_name),
    coalesce(p_phone, ''),
    v_inv.business_name,
    'collector',
    'approved',
    v_inv.workspace_id,
    v_inv.permissions,
    v_inv.created_by,
    to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    true
  )
  on conflict (id) do update set
    staff_code = excluded.staff_code,
    role = 'collector',
    status = 'approved',
    workspace_id = excluded.workspace_id,
    permissions = excluded.permissions;

  update cm_invites set used_at = now(), claimed_by = v_uid where id = v_inv.id;

  perform set_config('app.bypass_user_guard', 'off', true);

  return jsonb_build_object('ok', true, 'workspace_id', v_inv.workspace_id, 'staff_code', v_inv.staff_code);
end;
$$;

-- 8b. Owner-Verified Direct Officer Provisioning & Safe Staff-Code Login Lookup
create or replace function provision_workspace_officer(
  p_workspace_id text,
  p_officer_email text,
  p_staff_code text,
  p_name text,
  p_phone text default '',
  p_permissions jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_owner_uid text := auth.uid()::text;
  v_officer_uid uuid;
  v_biz text;
  v_clean_email text := lower(trim(coalesce(p_officer_email, '')));
  v_clean_code text := upper(trim(coalesce(p_staff_code, '')));
begin
  if v_owner_uid is null or not is_ws_owner(p_workspace_id) then
    return jsonb_build_object('ok', false, 'error', 'Only the workspace Owner can provision collection officers.');
  end if;
  if v_clean_email = '' or v_clean_code = '' then
    return jsonb_build_object('ok', false, 'error', 'Officer email and staff code are required.');
  end if;

  select name into v_biz from cm_workspaces where id = p_workspace_id;

  select id into v_officer_uid from auth.users where lower(email) = v_clean_email limit 1;
  if v_officer_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Officer auth account not found yet. Ensure signup succeeded first.');
  end if;
  if v_officer_uid::text = v_owner_uid then
    return jsonb_build_object('ok', false, 'error', 'Officer email cannot match the Business Owner email.');
  end if;

  perform set_config('app.bypass_user_guard', 'on', true);

  insert into cm_users (
    id, email, staff_code, name, phone, business_name,
    role, status, workspace_id, permissions, approved_by, approved_at, email_verified
  )
  values (
    v_officer_uid::text,
    v_clean_email,
    v_clean_code,
    coalesce(nullif(trim(p_name), ''), split_part(v_clean_email, '@', 1)),
    coalesce(p_phone, ''),
    coalesce(v_biz, 'Collection Business'),
    'collector',
    'approved',
    p_workspace_id,
    coalesce(p_permissions, '{"can_collect":true,"can_add_customer":true,"can_view_ledger":true,"can_delete":false}'::jsonb),
    v_owner_uid,
    to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    true
  )
  on conflict (id) do update set
    staff_code = excluded.staff_code,
    name = excluded.name,
    phone = excluded.phone,
    business_name = excluded.business_name,
    role = 'collector',
    status = 'approved',
    workspace_id = excluded.workspace_id,
    permissions = excluded.permissions,
    approved_by = excluded.approved_by,
    approved_at = excluded.approved_at,
    email_verified = true;

  perform set_config('app.bypass_user_guard', 'off', true);

  return jsonb_build_object('ok', true, 'id', v_officer_uid::text, 'staff_code', v_clean_code, 'email', v_clean_email);
end;
$$;

create or replace function resolve_officer_login_email(
  p_staff_code text,
  p_workspace_id text default null
) returns text language sql stable security definer set search_path = public as $$
  select email from cm_users
  where role = 'collector'
    and status = 'approved'
    and upper(coalesce(staff_code, '')) = upper(trim(coalesce(p_staff_code, '')))
    and (p_workspace_id is null or p_workspace_id = '' or workspace_id = p_workspace_id)
  order by updated_at desc
  limit 1;
$$;

-- 9. Strict Row-Level Security Policies & Table Grants (Zero Anonymous Access)
grant usage on schema public to authenticated;
revoke all on cm_users, cm_workspaces, cm_invites, cm_customers, cm_loans, cm_payments, cm_plan_days, cm_shifts, audit_logs from public, anon;
grant select, insert, update, delete on cm_users, cm_workspaces, cm_invites, cm_customers, cm_loans, cm_payments, cm_plan_days, cm_shifts to authenticated;
grant select, insert on audit_logs to authenticated;

alter table cm_users enable row level security;
alter table cm_workspaces enable row level security;
alter table cm_invites enable row level security;
alter table cm_customers enable row level security;
alter table cm_loans enable row level security;
alter table cm_payments enable row level security;
alter table cm_plan_days enable row level security;
alter table cm_shifts enable row level security;
alter table audit_logs enable row level security;

-- Drop any legacy permissive policies if re-running script
do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and (tablename like 'cm_%' or tablename = 'audit_logs') loop
    execute format('drop policy if exists %I on %I', r.policyname, r.tablename);
  end loop;
end $$;

-- cm_users policies
create policy "users_select" on cm_users for select to authenticated using (
  id = (select auth.uid())::text or is_admin() or is_ws_owner(workspace_id)
);
create policy "users_insert" on cm_users for insert to authenticated with check (
  id = (select auth.uid())::text or is_admin()
);
create policy "users_update" on cm_users for update to authenticated using (
  id = (select auth.uid())::text or is_admin() or (role = 'collector' and is_ws_owner(workspace_id))
) with check (
  id = (select auth.uid())::text or is_admin() or (role = 'collector' and is_ws_owner(workspace_id))
);
create policy "users_delete" on cm_users for delete to authenticated using (
  is_admin() or (role = 'collector' and is_ws_owner(workspace_id))
);

-- cm_workspaces policies
create policy "ws_select" on cm_workspaces for select to authenticated using (
  id = my_org() or owner_id = (select auth.uid())::text or is_admin()
);
create policy "ws_insert" on cm_workspaces for insert to authenticated with check (
  (select auth.uid()) is not null and (owner_id = (select auth.uid())::text or is_admin())
);
create policy "ws_update" on cm_workspaces for update to authenticated using (
  is_ws_owner(id) or is_admin()
) with check (
  is_ws_owner(id) or is_admin()
);
create policy "ws_delete" on cm_workspaces for delete to authenticated using (is_admin());

-- cm_invites policies (strictly Owner of workspace only)
create policy "invites_owner" on cm_invites for all to authenticated using (
  is_ws_owner(workspace_id) or is_admin()
) with check (
  is_ws_owner(workspace_id) or is_admin()
);

-- Workspace business tables (Authenticated approved members only; Collectors cannot delete customers/loans)
create policy "cust_select" on cm_customers for select to authenticated using (workspace_id = my_org() or is_admin());
create policy "cust_write" on cm_customers for insert to authenticated with check (workspace_id = my_org());
create policy "cust_update" on cm_customers for update to authenticated using (workspace_id = my_org()) with check (workspace_id = my_org());
create policy "cust_delete" on cm_customers for delete to authenticated using (is_ws_owner(workspace_id) or is_admin());

create policy "loan_select" on cm_loans for select to authenticated using (workspace_id = my_org() or is_admin());
create policy "loan_write" on cm_loans for insert to authenticated with check (workspace_id = my_org());
create policy "loan_update" on cm_loans for update to authenticated using (workspace_id = my_org()) with check (workspace_id = my_org());
create policy "loan_delete" on cm_loans for delete to authenticated using (is_ws_owner(workspace_id) or is_admin());

create policy "pay_select" on cm_payments for select to authenticated using (workspace_id = my_org() or is_admin());
create policy "pay_write" on cm_payments for insert to authenticated with check (workspace_id = my_org());
create policy "pay_update" on cm_payments for update to authenticated using (workspace_id = my_org()) with check (workspace_id = my_org());
create policy "pay_delete" on cm_payments for delete to authenticated using (workspace_id = my_org());

create policy "plan_all" on cm_plan_days for all to authenticated using (workspace_id = my_org() or is_admin()) with check (workspace_id = my_org());

create policy "shift_select" on cm_shifts for select to authenticated using (workspace_id = my_org() or is_admin());
create policy "shift_write" on cm_shifts for insert to authenticated with check (workspace_id = my_org() and officer_id = (select auth.uid())::text);
create policy "shift_update" on cm_shifts for update to authenticated using (workspace_id = my_org() and (officer_id = (select auth.uid())::text or is_ws_owner(workspace_id))) with check (workspace_id = my_org() and (officer_id = (select auth.uid())::text or is_ws_owner(workspace_id)));

-- Immutable audit_logs (Insert + Read only; zero Update/Delete policies)
create policy "audit_insert" on audit_logs for insert to authenticated with check (
  (select auth.uid()) is not null and actor_id = (select auth.uid())::text
);
create policy "audit_select" on audit_logs for select to authenticated using (
  is_admin() or is_ws_owner(workspace_id)
);

-- Auto-sync new Supabase Auth signups into cm_users even before email confirmation
create or replace function handle_new_auth_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.bypass_user_guard', 'on', true);
  insert into cm_users (id, email, name, phone, business_name, role, status, email_verified)
  values (
    new.id::text,
    lower(coalesce(new.email, '')),
    coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(coalesce(new.email, 'user'), '@', 1)),
    coalesce(new.raw_user_meta_data->>'phone', ''),
    coalesce(new.raw_user_meta_data->>'business_name', 'My Collection Business'),
    'owner',
    'pending',
    new.email_confirmed_at is not null
  )
  on conflict (id) do update set
    email_verified = excluded.email_verified;
  perform set_config('app.bypass_user_guard', 'off', true);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email_confirmed_at on auth.users
  for each row execute function handle_new_auth_user();

-- Lock down SECURITY DEFINER functions from anonymous REST RPC invocation
revoke all on function is_admin() from public, anon;
revoke all on function my_org() from public, anon;
revoke all on function my_role() from public, anon;
revoke all on function is_ws_owner(text) from public, anon;
revoke all on function claim_officer_invite(text, text, text, text) from public, anon;
revoke all on function provision_workspace_officer(text, text, text, text, text, jsonb) from public, anon;
revoke all on function resolve_officer_login_email(text, text) from public;
revoke all on function guard_cm_users_privilege() from public, anon, authenticated;
revoke all on function handle_new_auth_user() from public, anon, authenticated;

grant execute on function is_admin() to authenticated;
grant execute on function my_org() to authenticated;
grant execute on function my_role() to authenticated;
grant execute on function is_ws_owner(text) to authenticated;
grant execute on function claim_officer_invite(text, text, text, text) to authenticated;
grant execute on function provision_workspace_officer(text, text, text, text, text, jsonb) to authenticated;
grant execute on function resolve_officer_login_email(text, text) to anon, authenticated;

-- =============================================================
-- ADMIN BOOTSTRAP STEP (Run ONCE manually with your admin email):
-- After signing up your admin user via Supabase Auth or login page:
-- update cm_users set role = 'admin', status = 'approved', email_verified = true
-- where email = 'YOUR_ADMIN_EMAIL@domain.com';
-- =============================================================
