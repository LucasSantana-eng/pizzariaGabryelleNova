-- Execute no projeto ANTIGO. Copie a unica celula retornada para o SQL Editor
-- do projeto novo depois de criar as tabelas. Nao compartilhe o resultado:
-- ele contem dados privados e PINs.
-- Execute somente com o sistema parado e confira se o resultado esta completo.
with registros as (
    select 'app_state' as tabela, to_jsonb(t) as registro from public.app_state t
    union all
    select 'online_orders', to_jsonb(t) from public.online_orders t
    union all
    select 'table_order_requests', to_jsonb(t) from public.table_order_requests t
    union all
    select 'table_preview_print_jobs', to_jsonb(t) from public.table_preview_print_jobs t
    union all
    select 'usuarios', to_jsonb(t) from public.usuarios t
    union all
    select 'whatsapp_order_requests', to_jsonb(t) from public.whatsapp_order_requests t
)
select 'begin;' || E'\n' ||
    coalesce(
        string_agg(
            format(
                'insert into public.%1$I select (jsonb_populate_record(null::public.%1$I, %2$L::jsonb)).*;',
                tabela, registro::text
            ),
            E'\n' order by tabela
        ),
        ''
    ) || E'\ncommit;' as sql_para_projeto_novo
from registros;
