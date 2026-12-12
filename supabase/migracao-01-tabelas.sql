-- Execute no projeto NOVO e vazio.
-- Reproduz as permissoes informadas do projeto antigo: usuarios e PINs
-- ficam acessiveis pela chave publica. Confirme esse risco antes de executar.
begin;

create table public.app_state (
    id text primary key,
    data jsonb not null,
    updated_at timestamptz not null default now()
);

create table public.online_orders (
    id uuid primary key default gen_random_uuid(),
    client_request_id uuid not null unique,
    tracking_hash text not null,
    status text not null default 'pending'
        check (status in ('pending', 'accepted', 'rejected')),
    payload jsonb not null,
    rejection_reason text,
    pos_imported boolean not null default false,
    created_at timestamptz not null default now()
);

create table public.table_order_requests (
    request_id uuid primary key,
    employee_id text not null,
    request jsonb not null,
    order_data jsonb not null,
    created_at timestamptz not null default now()
);

create table public.table_preview_print_jobs (
    id uuid primary key default gen_random_uuid(),
    requested_by text not null,
    target_id text not null,
    bill jsonb not null,
    status text not null default 'pending'
        check (status in ('pending', 'printing', 'printed', 'failed')),
    created_at timestamptz not null default now()
);

create table public.usuarios (
    id integer primary key,
    name text not null,
    role text not null,
    pin text,
    active boolean not null default true,
    delivery_driver_id text,
    constraint usuarios_delivery_driver_no_pin
        check (role <> 'ENTREGADOR' or (pin is null and nullif(btrim(delivery_driver_id), '') is not null))
);

create table public.whatsapp_order_requests (
    request_id uuid primary key,
    employee_id text not null,
    request jsonb not null,
    order_data jsonb not null,
    created_at timestamptz not null default now()
);

revoke all on public.app_state, public.online_orders, public.table_order_requests,
    public.table_preview_print_jobs, public.usuarios, public.whatsapp_order_requests
    from public, anon, authenticated, service_role;

grant all on public.app_state, public.usuarios to anon, authenticated;
grant references, trigger, truncate on public.app_state, public.table_order_requests,
    public.table_preview_print_jobs, public.whatsapp_order_requests to service_role;
grant references, select, trigger, truncate on public.usuarios to service_role;
grant all on public.online_orders, public.table_preview_print_jobs to service_role;

alter table public.app_state enable row level security;
alter table public.table_order_requests enable row level security;
alter table public.usuarios enable row level security;
alter table public.whatsapp_order_requests enable row level security;

create policy app_state_public_access on public.app_state
    for all to anon, authenticated
    using (id = 'gp_state') with check (id = 'gp_state');

create policy usuarios_public_access on public.usuarios
    for all to anon, authenticated
    using (true) with check (true);

commit;
