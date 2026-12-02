-- Apply only to a dedicated raspaygana project. No live payouts.
begin;
create table public.ryg_campaign_config (id integer primary key check(id=1), revision integer not null default 0 check(revision>=0), config jsonb not null check(config->>'status'='draft'), updated_at timestamptz not null default now());
create table public.ryg_campaign_audit (id bigint generated always as identity primary key, revision integer not null unique, config jsonb not null, created_at timestamptz not null default now());
alter table public.ryg_campaign_config enable row level security;
alter table public.ryg_campaign_audit enable row level security;
revoke all on public.ryg_campaign_config,public.ryg_campaign_audit from anon,authenticated;
grant select,update on public.ryg_campaign_config to service_role;
grant select,insert on public.ryg_campaign_audit to service_role;
grant usage,select on sequence public.ryg_campaign_audit_id_seq to service_role;
create function public.ryg_audit_config() returns trigger language plpgsql security invoker set search_path='' as $$begin if new.revision<>old.revision+1 then raise exception 'invalid revision'; end if; new.updated_at=now(); insert into public.ryg_campaign_audit(revision,config) values(new.revision,new.config);return new;end$$;
revoke execute on function public.ryg_audit_config() from public,anon,authenticated;
create trigger ryg_config_audit before update on public.ryg_campaign_config for each row execute function public.ryg_audit_config();
insert into public.ryg_campaign_config(id,revision,config) values(1,0,'{"name":"Navidad viene con premios","status":"draft","startsAt":"2026-12-05T09:00:00-03:00","endsAt":"2026-12-24T20:00:00-03:00","claimDays":10,"deliveryBusinessDays":2,"prizes":[{"amount":2000,"quantity":5,"releaseAt":"2026-12-05T12:00:00-03:00"},{"amount":5000,"quantity":4,"releaseAt":"2026-12-08T12:00:00-03:00"},{"amount":10000,"quantity":3,"releaseAt":"2026-12-12T12:00:00-03:00"},{"amount":20000,"quantity":1,"releaseAt":"2026-12-18T12:00:00-03:00"},{"amount":50000,"quantity":1,"releaseAt":"2026-12-23T12:00:00-03:00"}]}'::jsonb);
commit;
