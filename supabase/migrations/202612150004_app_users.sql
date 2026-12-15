begin;

-- Only the store administrator manages these rows via the Supabase dashboard.
create table public.app_users (
  id uuid primary key references auth.users(id) on delete cascade,
  active boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.app_users enable row level security;
revoke all on public.app_users from public, anon, authenticated;
grant select on public.app_users to authenticated;
create policy read_own_membership on public.app_users for select to authenticated
  using (id = (select auth.uid()));

-- Existing signups may include non-staff. Approve staff explicitly.
insert into public.app_users(id) select id from auth.users;

create function public.is_active_staff()
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.app_users where id = auth.uid() and active
  );
$$;
revoke all on function public.is_active_staff() from public, anon;
grant execute on function public.is_active_staff() to authenticated;

-- Restrictive policies also apply to the owner's existing write policies.
create policy staff_products on public.products as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy staff_sales on public.transactions as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));
create policy staff_details on public.transaction_details as restrictive for all to authenticated
  using ((select public.is_active_staff())) with check ((select public.is_active_staff()));

-- The checkout function runs as its owner and must enforce membership itself.
create or replace function public.record_sale(sale_date date, method text, items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  sale_id uuid;
  inserted_count integer;
begin
  if not public.is_active_staff() or coalesce(jsonb_array_length(items),0) = 0 then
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
