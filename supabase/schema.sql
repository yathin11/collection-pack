-- =============================================================
-- Collection Manager - Multi-Tenant Workspace & Approval Schema
-- Run once in Supabase > SQL Editor
-- =============================================================

-- 1. Profiles & Admin Approval System
create table if not exists profiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null,
  name text,
  role text not null default 'owner' check (role in ('admin', 'owner', 'collector')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  workspace_id uuid,
  created_at timestamptz default now(),
  approved_at timestamptz
);

-- 2. Organizations / Workspaces
create table if not exists orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid references auth.users on delete cascade,
  daily_on boolean default true,
  weekly_on boolean default true,
  currency text default 'INR',
  created_at timestamptz default now()
);

-- Link workspace_id FK
alter table profiles add constraint fk_profile_workspace foreign key (workspace_id) references orgs(id) on delete set null;

-- 3. Workspace Membership
create table if not exists members (
  user_id uuid references auth.users on delete cascade,
  org_id uuid references orgs on delete cascade,
  role text not null default 'owner' check (role in ('admin', 'owner', 'collector')),
  primary key (user_id, org_id)
);

-- Helper to check if caller is an approved admin
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profiles where id = auth.uid() and role = 'admin' and status = 'approved'
  );
$$;

-- Helper to retrieve current user's workspace
create or replace function my_org() returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select workspace_id from profiles where id = auth.uid() and status = 'approved' limit 1),
    (select org_id from members where user_id = auth.uid() limit 1)
  );
$$;

-- 4. Business Core Tables
create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default my_org() references orgs on delete cascade,
  name text not null,
  phone text not null,
  area text,
  village text,
  address text,
  loc text,
  id_note text,
  guarantor text,
  notes text,
  created_at timestamptz default now()
);

create table if not exists loans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default my_org() references orgs on delete cascade,
  customer_id uuid not null references customers on delete cascade,
  parent_loan_id uuid references loans on delete set null,
  loan_label text default 'Main Loan',
  mode text not null check (mode in ('daily', 'weekly')),
  principal numeric not null,
  int_type text not null check (int_type in ('pct', 'amt')),
  int_val numeric not null default 0,
  total numeric not null,
  n int not null,
  inst numeric not null,
  start_date date not null,
  created_at timestamptz default now()
);

create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default my_org() references orgs on delete cascade,
  loan_id uuid not null references loans on delete cascade,
  paid_on date not null default current_date,
  amount numeric not null check (amount > 0),
  pay_mode text not null default 'cash' check (pay_mode in ('cash', 'upi', 'bank')),
  pay_type text not null default 'installment' check (pay_type in ('installment', 'partial', 'advance', 'settlement', 'penalty')),
  by_user text,
  collected_by_name text,
  notes text,
  created_at timestamptz default now()
);

-- =============================================================
-- Cross-Device Directory & Workspace Sync Tables (App Engine v3.0+)
-- Text IDs + Workspace-Scoped Sync across Laptop, Owner App & Officer App
-- =============================================================
create table if not exists cm_users (
  id text primary key,
  email text unique not null,
  staff_code text,
  name text not null,
  phone text default '',
  business_name text,
  role text not null default 'owner' check (role in ('admin', 'owner', 'collector')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'active')),
  password_hash text not null,
  workspace_id text,
  permissions jsonb,
  created_at text,
  approved_by text,
  approved_at text,
  email_verified boolean default false,
  updated_at timestamptz default now()
);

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
  created_at text,
  cloud_sync boolean default true,
  last_cloud_backup text,
  updated_at timestamptz default now()
);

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
  principal numeric not null,
  int_type text not null default 'pct',
  int_val numeric not null default 0,
  total numeric not null,
  n int not null,
  inst numeric not null,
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
  amount numeric not null,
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

create index if not exists idx_cm_customers_ws on cm_customers (workspace_id);
create index if not exists idx_cm_loans_ws on cm_loans (workspace_id);
create index if not exists idx_cm_payments_ws on cm_payments (workspace_id, paid_on);
create index if not exists idx_cm_plan_ws on cm_plan_days (workspace_id, day);
create index if not exists idx_cm_shifts_ws on cm_shifts (workspace_id, shift_date);

alter table cm_users enable row level security;
alter table cm_workspaces enable row level security;
alter table cm_customers enable row level security;
alter table cm_loans enable row level security;
alter table cm_payments enable row level security;
alter table cm_plan_days enable row level security;
alter table cm_shifts enable row level security;

create policy "cm_users_public_sync" on cm_users for all using (true) with check (true);
create policy "cm_workspaces_public_sync" on cm_workspaces for all using (true) with check (true);
create policy "cm_customers_public_sync" on cm_customers for all using (true) with check (true);
create policy "cm_loans_public_sync" on cm_loans for all using (true) with check (true);
create policy "cm_payments_public_sync" on cm_payments for all using (true) with check (true);
create policy "cm_plan_days_public_sync" on cm_plan_days for all using (true) with check (true);
create policy "cm_shifts_public_sync" on cm_shifts for all using (true) with check (true);

create table if not exists plan_days (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default my_org() references orgs on delete cascade,
  day date not null,
  loan_id uuid not null references loans on delete cascade,
  unique (day, loan_id)
);

create index if not exists idx_customers_org on customers (org_id);
create index if not exists idx_loans_org on loans (org_id);
create index if not exists idx_loans_customer on loans (customer_id);
create index if not exists idx_payments_loan on payments (loan_id, paid_on);

-- 5. Row Level Security Policies
alter table profiles enable row level security;
alter table orgs enable row level security;
alter table members enable row level security;

-- Profiles: users can read their own profile; admins can read & update all
create policy "own profile" on profiles for select using (id = auth.uid() or is_admin());
create policy "user inserts profile" on profiles for insert with check (id = auth.uid());
create policy "admin updates profiles" on profiles for update using (is_admin() or id = auth.uid());

-- Orgs: members can view their org; admins can view all
create policy "org access" on orgs for select using (id = my_org() or is_admin());
create policy "org insert" on orgs for insert with check (auth.uid() is not null);
create policy "org update" on orgs for update using (id = my_org() or is_admin());

-- Members
create policy "member access" on members for all using (org_id = my_org() or is_admin());

-- Data tables
do $$ declare t text; begin
  foreach t in array array['customers', 'loans', 'payments', 'plan_days'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "%s_access" on %I for all using (org_id = my_org() or is_admin()) with check (org_id = my_org() or is_admin())', t, t);
  end loop;
end $$;
