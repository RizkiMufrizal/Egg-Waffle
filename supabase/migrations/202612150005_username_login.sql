begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- Preserve owner IDs, including Auth users added after the staff migration.
alter table public.app_users drop constraint app_users_id_fkey;
insert into public.app_users(id)
  select id from auth.users on conflict (id) do nothing;
alter table public.app_users rename column active to is_active;
alter table public.app_users
  alter column id set default gen_random_uuid(),
  add column username text,
  add column password text,
  add column failed_attempts integer not null default 0,
  add column retry_after timestamptz;

update public.app_users set username = 'legacy_' || id::text,
  password = 'disabled', is_active = false;
alter table public.app_users
  alter column username set not null, alter column password set not null,
  add constraint valid_username check (username ~ '^[a-z0-9_.-]{3,64}$');
create unique index app_users_username on public.app_users(username);

alter table public.products drop constraint products_owner_id_fkey,
  alter column owner_id drop default,
  add foreign key(owner_id) references public.app_users(id);
alter table public.transactions drop constraint transactions_owner_id_fkey,
  alter column owner_id drop default,
  add foreign key(owner_id) references public.app_users(id);

-- Application clients use the functions below only. Retire old Auth access.
revoke all on public.app_users, public.products, public.transactions,
  public.transaction_details from public, anon, authenticated;
revoke insert(name,price,image), update(name,price,image,active)
  on public.products from authenticated;
drop function public.record_sale(date,text,jsonb);
drop policy staff_products on public.products;
drop policy staff_sales on public.transactions;
drop policy staff_details on public.transaction_details;
drop policy read_own_membership on public.app_users;
drop policy own_products on public.products;
drop policy read_store_products on public.products;
drop policy read_store_transactions on public.transactions;
drop policy read_store_details on public.transaction_details;
drop policy delete_own_transactions on public.transactions;
drop function public.is_active_staff();

create table public.app_sessions (
  token_hash bytea primary key,
  user_id uuid not null references public.app_users on delete cascade,
  expires_at timestamptz not null
);
alter table public.app_sessions enable row level security;
revoke all on public.app_sessions from public, anon, authenticated;
create index app_sessions_owner on public.app_sessions(user_id);

create function public.prepare_app_user() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.username := lower(trim(new.username));
  if tg_op = 'INSERT' or new.password is distinct from old.password then
    if length(new.password) < 10 or octet_length(new.password) > 72 then
      raise exception 'Password minimal 10 karakter dan maksimal 72 byte.';
    end if;
    new.password := extensions.crypt(new.password, extensions.gen_salt('bf', 12));
    new.failed_attempts := 0;
    new.retry_after := null;
  end if;
  if tg_op = 'UPDATE' then
    delete from public.app_sessions where user_id = old.id;
  end if;
  return new;
end;
$$;
create trigger prepare_app_user before insert or update of username,password,is_active
on public.app_users for each row execute function public.prepare_app_user();

create function public.app_login(login_name text, login_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u public.app_users;
  session_key text;
begin
  select * into u from public.app_users where username = lower(trim(login_name)) for update;
  if not found or not u.is_active or u.retry_after > now() or u.password = 'disabled'
     or login_password is null or octet_length(login_password) > 72 then
    return null;
  end if;
  if extensions.crypt(login_password,u.password) is distinct from u.password then
    update public.app_users set
      retry_after = case when failed_attempts >= 4 then now() + interval '5 minutes' end,
      failed_attempts = (failed_attempts + 1) % 5
      where id = u.id;
    return null;
  end if;
  update public.app_users set failed_attempts=0, retry_after=null where id=u.id;
  delete from public.app_sessions where expires_at <= now();
  session_key := encode(extensions.gen_random_bytes(32),'hex');
  insert into public.app_sessions values
    (extensions.digest(session_key,'sha256'),u.id,now()+interval '12 hours');
  return jsonb_build_object('id',u.id,'username',u.username,'token',session_key);
end;
$$;

create function public.app_actor(session_key text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid;
begin
  select u.id into actor from public.app_sessions s
    join public.app_users u on u.id=s.user_id
    where s.token_hash=extensions.digest(session_key,'sha256')
      and s.expires_at > now() and u.is_active;
  if actor is null then raise exception 'SESSION_INVALID'; end if;
  return actor;
end;
$$;
revoke all on function public.app_actor(text) from public, anon, authenticated;

create function public.app_session(session_key text) returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object('id',id,'username',username) from public.app_users
  where id = public.app_actor(session_key);
$$;
create function public.app_logout(session_key text) returns void
language sql security definer set search_path = '' as $$
  delete from public.app_sessions where token_hash=extensions.digest(session_key,'sha256');
$$;

create function public.app_products(session_key text, row_offset integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  return (select coalesce(jsonb_agg(p),'[]') from (
    select id,owner_id,name,price,image from public.products where active
    order by name,id limit 50 offset row_offset
  ) p);
end;
$$;

create function public.app_save_product(session_key text, product_id uuid, product jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.app_actor(session_key);
begin
  if product_id is null then
    insert into public.products(owner_id,name,price,image)
      values(actor,product->>'name',(product->>'price')::integer,product->>'image');
  elsif product is null then
    update public.products set active=false where id=product_id and owner_id=actor;
  else
    update public.products set name=product->>'name',price=(product->>'price')::integer,
      image=product->>'image' where id=product_id and owner_id=actor;
  end if;
  if not found then raise exception 'Produk tidak dapat diubah.'; end if;
end;
$$;

create function public.app_delete_sale(session_key text, sale_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.app_actor(session_key);
begin
  delete from public.transactions where id=sale_id and owner_id=actor;
  if not found then raise exception 'Transaksi tidak dapat dihapus.'; end if;
end;
$$;

create function public.app_history(session_key text, start_date date, end_date date,
  row_offset integer, page_size integer, with_count boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform public.app_actor(session_key);
  return (with sales as (
    select id,owner_id,transaction_date,payment,
      (select coalesce(jsonb_agg(d),'[]') from public.transaction_details d
        where d.transaction_id=t.id) as transaction_details
    from public.transactions t where transaction_date between start_date and end_date
    order by transaction_date desc,created_at desc,id limit least(page_size,100) offset row_offset
  )
  select jsonb_build_object('data',coalesce(jsonb_agg(sales),'[]'),
    'count',case when with_count then (select count(*) from public.transactions
      where transaction_date between start_date and end_date) end) from sales);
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

revoke all on function public.app_login(text,text), public.app_session(text),
  public.app_logout(text), public.app_products(text,integer),
  public.app_save_product(text,uuid,jsonb), public.app_delete_sale(text,uuid),
  public.app_history(text,date,date,integer,integer,boolean),
  public.record_sale(text,date,text,jsonb) from public, authenticated;
grant execute on function public.app_login(text,text), public.app_session(text),
  public.app_logout(text), public.app_products(text,integer),
  public.app_save_product(text,uuid,jsonb), public.app_delete_sale(text,uuid),
  public.app_history(text,date,date,integer,integer,boolean),
  public.record_sale(text,date,text,jsonb) to anon;
commit;
