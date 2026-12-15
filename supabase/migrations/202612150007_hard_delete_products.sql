begin;

-- Sales snapshot product identity, name and price even after catalog deletion.
alter table public.transaction_details
  drop constraint transaction_details_product_id_fkey;
comment on column public.transaction_details.product_id is
  'Product UUID at checkout, retained for historical reporting after catalog deletion.';

-- Permanently remove products previously deleted by the soft-delete workflow.
delete from public.products where not active;
alter table public.products drop column active;
create index products_catalog_idx on public.products(name,id);

create or replace function public.app_products(session_key text, row_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  return (select coalesce(jsonb_agg(p),'[]') from (
    select id,owner_id,name,price,image from public.products
    order by name,id limit 50 offset row_offset
  ) p);
end;
$$;

create or replace function public.app_save_product(session_key text, product_id uuid, product jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.app_actor(session_key);
begin
  if product_id is null then
    insert into public.products(owner_id,name,price,image)
      values(actor,product->>'name',(product->>'price')::integer,product->>'image');
  elsif product is null then
    raise exception 'Gunakan aplikasi terbaru untuk menghapus produk.';
  else
    update public.products set name=product->>'name',price=(product->>'price')::integer,
      image=product->>'image' where id=product_id;
  end if;
  if not found then raise exception 'Produk tidak dapat diubah.'; end if;
end;
$$;

create function public.app_delete_product(session_key text, product_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  delete from public.products where id=product_id;
  if not found then raise exception 'Produk tidak ditemukan.'; end if;
end;
$$;
revoke all on function public.app_delete_product(text,uuid) from public, authenticated;
grant execute on function public.app_delete_product(text,uuid) to anon;

-- Lock matched products until checkout finishes, keeping checkout and deletion ordered.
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
  insert into public.transaction_details(transaction_id,product_id,product_name,price,quantity)
    select sale_id,p.id,p.name,p.price,i.quantity
    from jsonb_to_recordset(items) as i(product_id uuid, quantity integer, price integer)
    join public.products p on p.id = i.product_id and p.price = i.price
    order by p.id for share of p;
  get diagnostics inserted_count = row_count;
  if inserted_count <> jsonb_array_length(items) then
    raise exception 'Produk atau harga berubah. Muat ulang katalog.';
  end if;
  return sale_id;
end;
$$;

commit;
