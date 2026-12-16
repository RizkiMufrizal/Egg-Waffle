-- Run after all migrations in a test database. All changes roll back.
begin;
insert into public.app_users(username,password,is_active)
values ('test_waffle_a','test-only-password-a',true),
       ('test_waffle_b','test-only-password-b',true);
set local role anon;
do $$
declare
  cashier jsonb;
  colleague jsonb;
  item jsonb;
  topping jsonb;
  receipt uuid;
  lines jsonb;
begin
  if has_table_privilege(current_user,'public.app_users','SELECT') then
    raise exception 'App users must be private';
  end if;
  if public.app_login('test_waffle_a','wrong') is not null then
    raise exception 'Invalid login accepted';
  end if;
  cashier := public.app_login('TEST_WAFFLE_A','test-only-password-a');
  colleague := public.app_login('test_waffle_b','test-only-password-b',true);
  perform public.app_save_product(cashier->>'token',null,'{"name":"Test Waffle","price":10000}');
  perform public.app_save_product(cashier->>'token',null,'{"name":"Test Keju","price":3000,"is_topping":true}');
  select jsonb_build_object('id',id,'name',name,'price',price) into topping
    from jsonb_to_recordset(public.app_products(colleague->>'token',0))
    as p(id uuid,owner_id uuid,name text,price int,is_topping boolean)
    where owner_id=(cashier->>'id')::uuid and is_topping;
  select jsonb_build_object('product_id',id,'quantity',2,'price',price+3000,'toppings',jsonb_build_array(topping)) into item
    from jsonb_to_recordset(public.app_products(colleague->>'token',0))
    as p(id uuid,owner_id uuid,price int,is_topping boolean)
    where owner_id=(cashier->>'id')::uuid and not is_topping;
  if item is null then raise exception 'Shared product missing from test catalog'; end if;
  begin
    perform public.record_sale(colleague->>'token',current_date,'cash',
      jsonb_build_array(jsonb_set(item,'{price}','10000')));
    raise exception 'Unpaid topping accepted';
  exception when raise_exception then
    if sqlerrm <> 'Produk, topping, atau harga berubah. Muat ulang katalog.' then raise; end if;
  end;
  -- Toppings are optional even if the product offers them.
  receipt := public.record_sale(colleague->>'token',current_date,'cash',
    jsonb_build_array(jsonb_set(item - 'toppings','{price}','10000')));
  perform public.app_delete_sale(colleague->>'token',receipt);
  receipt := public.record_sale(colleague->>'token',current_date,'cash',jsonb_build_array(item),time '09:15');
  if receipt is null then raise exception 'Missing receipt'; end if;
  perform public.app_save_product(colleague->>'token',(item->>'product_id')::uuid,
    '{"name":"Changed","price":15000}');
  select sale->'transaction_details' into lines from jsonb_array_elements(
    public.app_history(cashier->>'token',current_date,current_date,0,100,false)->'data') sale
    where sale->>'id'=receipt::text and sale->>'transaction_time'='09:15';
  perform public.app_update_sale(cashier->>'token',receipt,current_date,'qris',
    jsonb_set(lines,'{0,quantity}','3'),time '14:30');
  select sale->'transaction_details' into lines from jsonb_array_elements(
    public.app_history(cashier->>'token',current_date,current_date,0,100,false)->'data') sale
    where sale->>'id'=receipt::text and sale->>'payment'='qris' and sale->>'transaction_time'='14:30';
  if lines->0->>'quantity' is distinct from '3' or lines->0->>'price' is distinct from '13000'
    then raise exception 'Unexpected edit'; end if;
  perform public.app_delete_product(colleague->>'token',(topping->>'id')::uuid);
  perform public.app_delete_product(colleague->>'token',(item->>'product_id')::uuid);
  if not exists (
    select 1 from jsonb_array_elements(
      public.app_history(cashier->>'token',current_date,current_date,0,100,false)->'data') sale
    where sale->>'id'=receipt::text
      and sale->'transaction_details'->0->>'product_id'=item->>'product_id'
      and sale->'transaction_details'->0->>'product_name'='Test Waffle'
      and sale->'transaction_details'->0->>'price'='13000'
      and sale->'transaction_details'->0->'toppings'->0->>'name'='Test Keju'
  ) then raise exception 'Sale lost after deletion'; end if;
  begin
    perform public.record_sale(cashier->>'token',current_date,'cash',
      jsonb_build_array(jsonb_set(item,'{price}','15000')));
    raise exception 'Deleted product sold again';
  exception when raise_exception then
    if sqlerrm <> 'Produk, topping, atau harga berubah. Muat ulang katalog.' then raise; end if;
  end;
  perform public.app_delete_sale(cashier->>'token',receipt);
  perform public.app_logout(cashier->>'token');
  begin
    perform public.app_session(cashier->>'token');
    raise exception 'Revoked session accepted';
  exception when raise_exception then
    if sqlerrm <> 'SESSION_INVALID' then raise; end if;
  end;
end;
$$;
reset role;
do $$
begin
  if exists(select 1 from public.products p join public.app_users u on p.owner_id=u.id
    where u.username='test_waffle_a') then raise exception 'Product still stored'; end if;
  if not exists(select 1 from public.app_sessions s join public.app_users u on u.id=s.user_id
    where u.username='test_waffle_b' and s.expires_at=now()+interval '30 days')
    then raise exception 'Remembered session missing'; end if;
  update public.app_users set is_active=false where username='test_waffle_b';
  if exists(select 1 from public.app_sessions s join public.app_users u on u.id=s.user_id
    where u.username='test_waffle_b') then raise exception 'Session not revoked'; end if;
end;
$$;
rollback;
