create table public.products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users,
  name text not null check (length(trim(name)) between 1 and 120),
  price integer not null check (price >= 0),
  image text check (length(image) <= 240000 and image like 'data:image/jpeg;base64,%'),
  active boolean not null default true
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users,
  transaction_date date not null,
  created_at timestamptz not null default now(),
  payment text not null check (payment in ('cash','transfer','qris'))
);

create table public.transaction_details (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions,
  product_id uuid not null references public.products,
  product_name text not null,
  price integer not null check (price >= 0),
  quantity integer not null check (quantity between 1 and 9999),
  unique (transaction_id, product_id)
);

create index on public.products(owner_id, active, name);
create index on public.transactions(owner_id, transaction_date desc, created_at desc);

alter table public.products enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_details enable row level security;

revoke all on public.products, public.transactions, public.transaction_details from public, anon, authenticated;
grant select on public.products, public.transactions, public.transaction_details to authenticated;
grant insert(name,price,image), update(name,price,image,active) on public.products to authenticated;

create policy own_products on public.products for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy own_transactions on public.transactions for select to authenticated
  using (owner_id = (select auth.uid()));
create policy own_details on public.transaction_details for select to authenticated
  using (exists (select 1 from public.transactions t where t.id = transaction_id));

-- One database call commits the header and every line together.
create function public.record_sale(sale_date date, method text, items jsonb)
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
    where p.active and p.owner_id = auth.uid();
  get diagnostics inserted_count = row_count;
  if inserted_count <> jsonb_array_length(items) then
    raise exception 'Produk atau harga berubah. Muat ulang katalog.';
  end if;
  return sale_id;
end;
$$;
revoke all on function public.record_sale(date,text,jsonb) from public, anon;
grant execute on function public.record_sale(date,text,jsonb) to authenticated;
