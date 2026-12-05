-- Role hierarchy: Administrator > Manager > User (client).
-- admin   - everything, including account management; only an admin adds admins and deletes accounts or clients
-- manager - the full work panel (clients, tasks, schedule, files); can invite clients
-- client  - the client portal of their own company
-- ('member' stays in the enum for compatibility; the app treats it as manager)

alter type member_role rename value 'owner' to 'admin';

create or replace function is_admin(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where org_id = org and user_id = auth.uid() and role = 'admin');
$$;

-- The creator of an organization becomes its administrator.
create or replace function create_organization(org_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into organizations (name) values (org_name) returning id into new_id;
  insert into members (org_id, user_id, role) values (new_id, auth.uid(), 'admin');
  return new_id;
end;
$$;

-- Members: an admin manages everyone; a manager can only add a client (portal invitation).
drop policy members_admin on members;
create policy members_admin_all on members for all
  using (is_admin(org_id)) with check (is_admin(org_id));
create policy members_staff_invite_client on members for insert
  with check (role = 'client' and is_staff(org_id));

-- Admin limit, and protection against removing the last admin.
create function check_admins() returns trigger
language plpgsql security definer set search_path = public as $$
declare admin_limit constant int := 5;
begin
  if tg_op in ('INSERT', 'UPDATE') and new.role = 'admin'
     and (select count(*) from members where org_id = new.org_id and role = 'admin' and user_id <> new.user_id) >= admin_limit then
    raise exception 'Limit administratorów (%) został osiągnięty.', admin_limit;
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin')
     and exists (select 1 from organizations where id = old.org_id) -- deleting a whole organization is not blocked
     and not exists (select 1 from members where org_id = old.org_id and role = 'admin' and user_id <> old.user_id) then
    raise exception 'Musi zostać co najmniej jeden administrator.';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger members_check_admins before insert or update or delete on members
  for each row execute function check_admins();

-- Clients: the team works on clients, but only an admin can delete a client with its whole history.
drop policy staff_all on clients;
create policy clients_staff_select on clients for select using (is_staff(org_id));
create policy clients_staff_insert on clients for insert with check (is_staff(org_id));
create policy clients_staff_update on clients for update using (is_staff(org_id)) with check (is_staff(org_id));
create policy clients_admin_delete on clients for delete using (is_admin(org_id));
