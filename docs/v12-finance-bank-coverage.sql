create function public.cr_v12_bank_coverage(p_year integer) returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
with bounds as (select make_date(p_year,1,1) first_day,least(make_date(p_year,12,31),(now() at time zone 'America/Sao_Paulo')::date) last_day where p_year between 2024 and 2027),
months as(select d::date start,least((d+interval '1 month - 1 day')::date,last_day) finish from bounds cross join lateral generate_series(first_day,last_day,'1 month') d),
cache as materialized(select start,finish,to_jsonb(cr_cora_cache_dashboard(start,finish)) j from months),
items as(select start,x from cache cross join lateral jsonb_array_elements(j->'movements') x),
m as(select distinct on(x->>'source_id') start,x from items where coalesce(x->>'source_id','')<>'' order by x->>'source_id',start),
classified as(select m.start,x,exists(select 1 from cr_finance_v12_operations o where o.payload->>'reference'=x->>'source_id' and o.status='COMMITTED' and o.payload->>'amount_cents'=x->>'amount_centavos' and o.payload->>'date'=left(x->>'occurred_at',10) and o.payload->>'direction'=case x->>'direction' when 'debit' then 'OUT' when 'credit' then 'IN' end) matched from m),
monthly as(select start,count(*) total,count(*) filter(where matched) confirmed,count(*) filter(where not matched) needs_review from classified group by 1),
totals as(select count(*) total,count(*) filter(where matched) confirmed,count(*) filter(where not matched) needs_review from classified)
select jsonb_build_object('year',p_year,'source','CORA_CACHE_MONTHLY','total',totals.total,'confirmed',totals.confirmed,'needs_review',totals.needs_review,'raw_count',(select count(*) from items),'months',coalesce((select jsonb_agg(jsonb_build_object('start',c.start,'end',c.finish,'count',coalesce(m.total,0),'confirmed',coalesce(m.confirmed,0),'review',coalesce(m.needs_review,0),'import_summary',c.j->'summary') order by c.start) from cache c left join monthly m using(start)),'[]'::jsonb)) from totals
$$;
revoke execute on function public.cr_v12_bank_coverage(integer) from public,anon,authenticated;
grant execute on function public.cr_v12_bank_coverage(integer) to service_role;