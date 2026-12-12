-- MILKIFY V0.1 core schema. All tables have RLS enabled with NO policies for
-- anon/authenticated: browsers never read them directly. The backend uses a
-- dedicated least-privilege role (milkify_backend) and enforces membership.

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.devices (
  id text primary key check (id ~ '^MLK-[0-9A-F]{6}$'),
  name text not null check (char_length(name) between 1 and 60),
  secret_hash text not null,              -- scrypt hash of the per-device MQTT credential
  revoked boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen timestamptz,
  fw_version text
);

create table if not exists public.memberships (
  device_id text not null references public.devices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('engineer', 'operator', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (device_id, user_id)
);
create index if not exists memberships_user_idx on public.memberships(user_id);

create table if not exists public.operations (
  command_id text primary key check (command_id ~ '^[0-9a-f]{16,32}$'),
  device_id text not null references public.devices(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  transport text not null check (transport in ('mqtt', 'ble')),
  op text not null,
  channel text,
  mode text,
  target double precision,
  ack_code text,
  state text,
  why text,
  elapsed_ms integer,
  estimate double precision,
  estimate_unit text,
  measured double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists operations_device_time_idx on public.operations(device_id, created_at desc);

create table if not exists public.device_events (
  id bigint generated always as identity primary key,
  device_id text not null references public.devices(id) on delete cascade,
  level text not null check (level in ('info', 'warn', 'error')),
  code text not null,
  message text not null,
  device_uptime_ms bigint,
  created_at timestamptz not null default now()
);
create index if not exists device_events_device_time_idx on public.device_events(device_id, created_at desc);

create table if not exists public.calibration_records (
  id bigint generated always as identity primary key,
  device_id text not null references public.devices(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  channel text not null check (channel in ('water1', 'water2', 'powder_gpr', 'powder_rpm', 'temperature', 'load_cell')),
  value double precision not null,
  unit text not null,
  trials jsonb not null default '[]'::jsonb,
  stats jsonb,
  device_cal_version integer,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists calibration_records_device_idx on public.calibration_records(device_id, created_at desc);

alter table public.app_admins enable row level security;
alter table public.devices enable row level security;
alter table public.memberships enable row level security;
alter table public.operations enable row level security;
alter table public.device_events enable row level security;
alter table public.calibration_records enable row level security;

revoke all on public.app_admins, public.devices, public.memberships, public.operations, public.device_events, public.calibration_records from anon, authenticated;
