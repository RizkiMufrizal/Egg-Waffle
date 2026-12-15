begin;

alter table public.transaction_details
  drop constraint transaction_details_transaction_id_fkey,
  add constraint transaction_details_transaction_id_fkey
    foreign key (transaction_id) references public.transactions(id) on delete cascade;

create policy delete_own_transactions on public.transactions
  for delete to authenticated using (owner_id = (select auth.uid()));

grant delete on public.transactions to authenticated;

commit;
