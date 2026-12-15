-- Use Table Editor > app_users to set username, password and is_active.
-- Alternatively run ONE of the statements below in SQL Editor.
-- Replace the username first. Copy the generated password from the result once.
-- The trigger stores only its bcrypt hash.
with credentials as (select encode(extensions.gen_random_bytes(16),'hex') as secret),
created as (
  insert into public.app_users(username,password,is_active)
  select 'kasir01',secret,true from credentials returning username
)
select username,secret as initial_password from created cross join credentials;

-- For an existing account, preserve its ID and sales. Replace the email.
-- with credentials as (select encode(extensions.gen_random_bytes(16),'hex') as secret)
-- update public.app_users u set username='kasir01',password=c.secret,is_active=true
-- from credentials c, auth.users a where u.id=a.id and a.email='kasir@example.com'
-- returning u.username,c.secret as initial_password;
