-- "Ovanligt antal": underlag för varningen på ordertavlan.
-- RPC:n levererar bara fakta (historik + andra butikers antal samma dag);
-- själva bedömningen görs i src/lib/qtyAnomaly.ts (testad).

-- Antalet backoffice tryckt "Stämmer" på. Varningen tystnar så länge
-- quantity = qty_confirmed; ändras antalet igen gäller varningen på nytt.
alter table order_items add column if not exists qty_confirmed integer;

-- RPC:n slår upp historik per butik + produkt; utan index blir det seq scans
create index if not exists order_items_order_id_idx on order_items (order_id);
create index if not exists order_items_product_id_idx on order_items (product_id);
create index if not exists orders_location_created_idx on orders (location_id, created_at desc);

-- För varje (order, produkt) i p_order_ids:
--   hist_qty / hist_at: butikens senaste p_limit ordrar av produkten före den här
--                       ordern (nyast först), antal summerat per order
--   peers:              andra butikers ordrar av produkten samma dag (Stockholm),
--                       med deras eget vanliga antal (median av deras p_limit senaste)
create or replace function public.order_item_history(p_order_ids uuid[], p_limit int default 8)
returns table (
  order_id uuid,
  product_id uuid,
  hist_qty numeric[],
  hist_at timestamptz[],
  peers jsonb
)
language sql
stable
security invoker
set search_path = public
as $$
  with targets as (
    select distinct o.id as order_id, o.location_id, o.created_at, oi.product_id
    from orders o
    join order_items oi on oi.order_id = o.id
    where o.id = any(p_order_ids)
  )
  select t.order_id, t.product_id, h.hist_qty, h.hist_at, pe.peers
  from targets t
  cross join lateral (
    select coalesce(array_agg(x.qty order by x.created_at desc), '{}') as hist_qty,
           coalesce(array_agg(x.created_at order by x.created_at desc), '{}') as hist_at
    from (
      select o2.created_at, sum(oi2.quantity)::numeric as qty
      from orders o2
      join order_items oi2 on oi2.order_id = o2.id
      where o2.location_id = t.location_id
        and oi2.product_id = t.product_id
        and o2.created_at < t.created_at
        and o2.deleted_at is null
        and o2.status <> 'stopped'
      group by o2.id, o2.created_at
      order by o2.created_at desc
      limit p_limit
    ) x
  ) h
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('qty', p.qty, 'usual', p.usual)), '[]'::jsonb) as peers
    from (
      select sum(oi3.quantity)::numeric as qty,
             (select percentile_cont(0.5) within group (order by hh.qty)
                from (
                  select sum(oi4.quantity) as qty
                  from orders o4
                  join order_items oi4 on oi4.order_id = o4.id
                  where o4.location_id = o3.location_id
                    and oi4.product_id = t.product_id
                    and o4.created_at < o3.created_at
                    and o4.deleted_at is null
                    and o4.status <> 'stopped'
                  group by o4.id, o4.created_at
                  order by o4.created_at desc
                  limit p_limit
                ) hh) as usual
      from orders o3
      join order_items oi3 on oi3.order_id = o3.id
      where oi3.product_id = t.product_id
        and o3.location_id <> t.location_id
        and o3.deleted_at is null
        and o3.status <> 'stopped'
        and (o3.created_at at time zone 'Europe/Stockholm')::date = (t.created_at at time zone 'Europe/Stockholm')::date
      group by o3.id, o3.location_id, o3.created_at
    ) p
  ) pe
$$;

grant execute on function public.order_item_history(uuid[], int) to authenticated;
