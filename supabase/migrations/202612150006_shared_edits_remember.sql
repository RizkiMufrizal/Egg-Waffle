begin;

-- Preserve the existing login checks and throttling, including for older clients.
alter function public.app_login(text,text) rename to issue_staff_session;
revoke all on function public.issue_staff_session(text,text) from public, anon, authenticated;
create function public.app_login(login_name text, login_password text, remember_me boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  result := public.issue_staff_session(login_name,login_password);
  if result is not null and remember_me then
    update public.app_sessions set expires_at = now() + interval '30 days'
      where token_hash = extensions.digest(result->>'token','sha256');
  end if;
  return result;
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
    update public.products set active=false where id=product_id;
  else
    update public.products set name=product->>'name',price=(product->>'price')::integer,
      image=product->>'image' where id=product_id;
  end if;
  if not found then raise exception 'Produk tidak dapat diubah.'; end if;
end;
$$;

create or replace function public.app_delete_sale(session_key text, sale_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := public.app_actor(session_key);
begin
  delete from public.transactions where id=sale_id;
  if not found then raise exception 'Transaksi tidak dapat dihapus.'; end if;
end;
$$;

-- Only quantities, date and payment can change. Preserve the original cashier and prices.
create function public.app_update_sale(session_key text, sale_id uuid, sale_date date,
  method text, items jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare updated_count integer;
begin
  perform public.app_actor(session_key);
  update public.transactions set transaction_date=sale_date, payment=method where id=sale_id;
  if not found then raise exception 'Transaksi tidak ditemukan.'; end if;
  update public.transaction_details d set quantity=i.quantity
    from jsonb_to_recordset(items) as i(id uuid, quantity integer)
    where d.transaction_id=sale_id and d.id=i.id;
  get diagnostics updated_count = row_count;
  if updated_count=0 or updated_count<>jsonb_array_length(items)
    or updated_count<>(select count(*) from public.transaction_details where transaction_id=sale_id)
  then raise exception 'Detail transaksi tidak sesuai.'; end if;
end;
$$;

revoke all on function public.app_login(text,text,boolean),
  public.app_update_sale(text,uuid,date,text,jsonb) from public, authenticated;
grant execute on function public.app_login(text,text,boolean),
  public.app_update_sale(text,uuid,date,text,jsonb) to anon;
commit;
