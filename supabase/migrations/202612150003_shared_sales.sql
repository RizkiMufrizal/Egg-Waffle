-- All authenticated accounts in this project share one store.
-- Restrict sign-ups to staff before deploying if the store is private.
begin;

-- Keep own_products for inserts and updates, and delete_own_transactions for deletes.
create policy read_store_products on public.products
  for select to authenticated using (true);

drop policy own_transactions on public.transactions;
create policy read_store_transactions on public.transactions
  for select to authenticated using (true);

drop policy own_details on public.transaction_details;
create policy read_store_details on public.transaction_details
  for select to authenticated using (true);

create index transactions_store_history_idx on public.transactions
  (transaction_date desc, created_at desc, id);
create index products_store_catalog_idx on public.products (name, id) where active;

-- Keep the cashier as owner of the transaction, regardless of product ownership.
create or replace function public.record_sale(sale_date date, method text, items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  sale_id uuid;
  inserted_count integer;
begin
  if auth.uid() is null or coalesce(jsonb_array_length(items),0) = 0 then
    raise exception 'Transaksi tidak valid';
  end if;
  insert into public.transactions(owner_id,transaction_date,payment)
    values(auth.uid(),sale_date,method) returning id into sale_id;
  insert into public.transaction_details(transaction_id,product_id,product_name,price,quantity)
    select sale_id,p.id,p.name,p.price,i.quantity
    from jsonb_to_recordset(items) as i(product_id uuid, quantity integer, price integer)
    join public.products p on p.id = i.product_id and p.price = i.price
    where p.active;
  get diagnostics inserted_count = row_count;
  if inserted_count <> jsonb_array_length(items) then
    raise exception 'Produk atau harga berubah. Muat ulang katalog.';
  end if;
  return sale_id;
end;
$$;
revoke all on function public.record_sale(date,text,jsonb) from public, anon;
grant execute on function public.record_sale(date,text,jsonb) to authenticated;
commit;
