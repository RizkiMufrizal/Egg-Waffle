begin;

alter table public.products add column toppings jsonb not null default '[]';
alter table public.transaction_details add column toppings jsonb not null default '[]';
comment on column public.transaction_details.price is
  'Unit price including the selected toppings at checkout.';

create or replace function public.app_products(session_key text, row_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  return (select coalesce(jsonb_agg(p),'[]') from (
    select id,owner_id,name,price,image,toppings from public.products
    order by name,id limit 50 offset row_offset
  ) p);
end;
$$;

create or replace function public.app_save_product(session_key text, product_id uuid, product jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.app_actor(session_key);
  options jsonb := product->'toppings';
  normalized jsonb;
  distinct_names integer;
  extra bigint;
begin
  if product is null then raise exception 'Data produk tidak valid.'; end if;
  if options is not null then
    select coalesce(jsonb_agg(jsonb_build_object('name',trim(t.name),'price',t.price) order by t.ord),'[]'),
      count(distinct lower(trim(t.name))), coalesce(sum(t.price),0)
    into normalized,distinct_names,extra
    from jsonb_array_elements(options) with ordinality as entry(value,ord)
    cross join lateral (select value->>'name' as name, (value->>'price')::integer as price, ord) t
    where length(trim(t.name)) between 1 and 80 and t.price > 0;
    if distinct_names <> jsonb_array_length(options) or extra+(product->>'price')::bigint > 2147483647 then
      raise exception 'Nama topping harus unik dan biaya topping harus valid.';
    end if;
  end if;
  if product_id is null then
    insert into public.products(owner_id,name,price,image,toppings)
      values(actor,product->>'name',(product->>'price')::integer,product->>'image',coalesce(normalized,'[]'));
  else
    update public.products set name=product->>'name',price=(product->>'price')::integer,
      image=product->>'image',toppings=coalesce(normalized,toppings) where id=product_id;
  end if;
  if not found then raise exception 'Produk tidak dapat diubah.'; end if;
end;
$$;

create or replace function public.record_sale(session_key text, sale_date date, method text, items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  sale_id uuid;
  inserted_count integer;
begin
  if coalesce(jsonb_array_length(items),0) = 0 then
    raise exception 'Transaksi tidak valid';
  end if;
  insert into public.transactions(owner_id,transaction_date,payment)
    values(public.app_actor(session_key),sale_date,method) returning id into sale_id;

  -- Build the receipt from catalog entries, rejecting duplicates and stale prices.
  insert into public.transaction_details(transaction_id,product_id,product_name,price,quantity,toppings)
    select sale_id,p.id,p.name,p.price+chosen.extra,i.quantity,chosen.options
    from jsonb_to_recordset(items) as i(product_id uuid, quantity integer, price integer, toppings jsonb)
    join public.products p on p.id=i.product_id
    cross join lateral (
      select coalesce(jsonb_agg(option.value order by option.ord),'[]') as options,
        coalesce(sum((option.value->>'price')::integer),0) as extra
      from jsonb_array_elements(p.toppings) with ordinality as option(value,ord)
      where option.value in (select jsonb_array_elements(i.toppings))
    ) chosen
    where jsonb_array_length(chosen.options)=coalesce(jsonb_array_length(i.toppings),0)
      and p.price+chosen.extra=i.price
    order by p.id for share of p;
  get diagnostics inserted_count = row_count;
  if inserted_count <> jsonb_array_length(items) then
    raise exception 'Produk, topping, atau harga berubah. Muat ulang katalog.';
  end if;
  return sale_id;
end;
$$;
commit;
