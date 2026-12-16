begin;
alter table public.transactions add column transaction_time time;
update public.transactions set transaction_time = (created_at at time zone 'Asia/Jakarta')::time;
alter table public.transactions
  alter column transaction_time set default (now() at time zone 'Asia/Jakarta')::time,
  alter column transaction_time set not null;

create index transactions_history_time on public.transactions
  (transaction_date desc, transaction_time desc, created_at desc, id);

-- Keep existing clients and reuse validation in the original functions.
create function public.record_sale(session_key text, sale_date date, method text,
  items jsonb, sale_time time)
returns uuid language plpgsql security definer set search_path = '' as $$
declare receipt uuid;
begin
  receipt := public.record_sale(session_key, sale_date, method, items);
  update public.transactions set transaction_time = sale_time where id = receipt;
  return receipt;
end;
$$;

create function public.app_update_sale(session_key text, sale_id uuid, sale_date date,
  method text, items jsonb, sale_time time)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_update_sale(session_key, sale_id, sale_date, method, items);
  update public.transactions set transaction_time = sale_time where id = sale_id;
end;
$$;

revoke all on function public.record_sale(text,date,text,jsonb,time),
  public.app_update_sale(text,uuid,date,text,jsonb,time) from public, authenticated;
grant execute on function public.record_sale(text,date,text,jsonb,time),
  public.app_update_sale(text,uuid,date,text,jsonb,time) to anon;

create or replace function public.app_history(session_key text, start_date date, end_date date,
  row_offset integer, page_size integer, with_count boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  return (with sales as (
    select id,owner_id,transaction_date,left(t.transaction_time::text,5) as transaction_time,payment,
      (select coalesce(jsonb_agg(d),'[]') from public.transaction_details d
        where d.transaction_id=t.id) as transaction_details
    from public.transactions t where transaction_date between start_date and end_date
    order by transaction_date desc,t.transaction_time desc,created_at desc,id limit least(page_size,100) offset row_offset
  )
  select jsonb_build_object('data',coalesce(jsonb_agg(sales),'[]'),
    'count',case when with_count then (select count(*) from public.transactions
      where transaction_date between start_date and end_date) end) from sales);
end;
$$;
commit;
