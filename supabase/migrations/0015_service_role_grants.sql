-- 0015_service_role_grants.sql — restore backend access after 0005
--
-- BUG FIX: migration 0005_column_privileges revoked table privileges and the
-- re-grants did not include service_role. The FastAPI backend connects as
-- service_role, so EVERY endpoint failed with "permission denied".
-- service_role also has BYPASSRLS, so table grants are the only requirement.
--
-- Also adds research_jobs.locked_at/locked_by columns expected by jobs.py
-- recover_stale() (schema drift — column was referenced but never migrated).
--
-- Apply AFTER 0013. Additive/safe — grants only widen backend access, RLS
-- policies on anon/authenticated roles are unchanged.

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;

-- Future tables created by postgres role also get service_role access.
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

alter table public.research_jobs
  add column if not exists locked_at timestamptz,
  add column if not exists locked_by text;
