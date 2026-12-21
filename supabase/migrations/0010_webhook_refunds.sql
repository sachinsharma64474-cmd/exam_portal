-- 0010_webhook_refunds.sql
-- Payment webhook idempotency + refund records.
-- All writes happen via the FastAPI backend (service role); authenticated
-- users get read-only admin visibility.

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null,
  payload jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete cascade,
  razorpay_refund_id text not null unique,
  amount_paise int not null,
  currency text not null default 'INR',
  status text not null default 'processed',
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists refunds_payment_idx on public.refunds (payment_id);

alter table public.webhook_events enable row level security;
alter table public.refunds enable row level security;

drop policy if exists webhook_events_admin_read on public.webhook_events;
create policy webhook_events_admin_read on public.webhook_events for select
  using (public.is_admin());

drop policy if exists refunds_admin_read on public.refunds;
create policy refunds_admin_read on public.refunds for select
  using (public.is_admin());
