-- Execute no projeto ANTIGO. Copie a celula gerada para o SQL Editor
-- do projeto NOVO. Nao execute novamente depois de iniciar o sistema.
with funcoes as (
    select p.oid, p.proname, p.proowner, p.proacl
    from pg_proc p
    where p.oid in (
        'public.consolidate_open_table_orders(jsonb,integer,numeric)'::regprocedure,
        'public.guard_pos_state_revision()'::regprocedure,
        'public.submit_table_order(uuid,bigint,text,text,integer,jsonb,boolean)'::regprocedure,
        'public.submit_whatsapp_order(uuid,text,text,jsonb)'::regprocedure
    )
),
definicoes as (
    select string_agg(pg_get_functiondef(oid) || ';', E'\n' order by proname) as sql
    from funcoes
),
revogacoes as (
    select string_agg(
        format('revoke all on function %s from public, anon, authenticated, service_role;', oid::regprocedure),
        E'\n' order by proname
    ) as sql
    from funcoes
),
permissoes as (
    select string_agg(
        format(
            'grant %s on function %s to %s%s;',
            a.privilege_type,
            f.oid::regprocedure,
            case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end,
            case when a.is_grantable then ' with grant option' else '' end
        ),
        E'\n' order by f.proname, a.grantee
    ) as sql
    from funcoes f
    cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
    where a.grantee <> f.proowner
),
gatilho as (
    select pg_get_triggerdef(t.oid) || ';' as sql
    from pg_trigger t
    where t.tgrelid = 'public.app_state'::regclass
      and t.tgname = 'gp_state_revision_guard'
      and not t.tgisinternal
)
select 'begin;' || E'\n' || d.sql || E'\n' || r.sql || E'\n' ||
       coalesce(p.sql, '') || E'\n' || g.sql || E'\ncommit;' as sql_para_projeto_novo
from definicoes d cross join revogacoes r cross join permissoes p cross join gatilho g;
