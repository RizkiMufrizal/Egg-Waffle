begin;

alter table public.products add column is_topping boolean not null default false,
  add constraint paid_topping check (not is_topping or price > 0);

-- A name with different historical prices becomes one option per price.
insert into public.products(owner_id,name,price,is_topping)
select distinct on (lower(t.name), t.price) p.owner_id,t.name,t.price,true
from public.products p cross join lateral jsonb_to_recordset(p.toppings) t(name text,price integer)
order by lower(t.name),t.price,p.id;
alter table public.products drop column toppings;
create unique index unique_topping_price on public.products(lower(name),price) where is_topping;

create or replace function public.app_products(session_key text, row_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  return (select coalesce(jsonb_agg(p),'[]') from (
    select id,owner_id,name,price,image,is_topping from public.products
    order by name,id limit 50 offset row_offset
  ) p);
end;
$$;

create or replace function public.app_save_product(session_key text, product_id uuid, product jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.app_actor(session_key);
  topping boolean := (product->>'is_topping')::boolean;
begin
  if product is null then raise exception 'Data produk tidak valid.'; end if;
  if product_id is null then
    insert into public.products(owner_id,name,price,image,is_topping)
      values(actor,trim(product->>'name'),(product->>'price')::integer,product->>'image',coalesce(topping,false));
  else
    update public.products set name=trim(product->>'name'),price=(product->>'price')::integer,
      image=product->>'image',is_topping=coalesce(topping,is_topping) where id=product_id;
  end if;
  if not found then raise exception 'Produk tidak dapat diubah.'; end if;
exception when unique_violation then
  raise exception 'Topping dengan nama dan harga ini sudah ada.';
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
      select coalesce(jsonb_agg(to_jsonb(t) order by t.name,t.id),'[]') as options,
        coalesce(sum(t.price),0) as extra
      from (
        select id,name,price from public.products
        where is_topping and jsonb_build_object('id',id,'name',name,'price',price)
          in (select jsonb_array_elements(i.toppings))
        order by id for share
      ) t
    ) chosen
    where not p.is_topping and jsonb_array_length(chosen.options)=coalesce(jsonb_array_length(i.toppings),0)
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
