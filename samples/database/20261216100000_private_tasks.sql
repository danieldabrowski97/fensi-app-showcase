-- Private tasks: a personal board that only the author can see.
-- The database enforces it (RLS), including the task's comments, watchers and history.
alter table tasks add column is_private boolean not null default false;

drop policy staff_all on tasks;
create policy staff_all on tasks for all
  using (is_staff(org_id) and (not is_private or created_by = auth.uid()))
  with check (is_staff(org_id) and (not is_private or created_by = auth.uid()));

-- Child rows are visible only together with their task (the subquery goes through the tasks RLS policy).
drop policy staff_all on task_comments;
create policy staff_all on task_comments for all
  using (is_staff(org_id) and exists (select 1 from tasks t where t.id = task_id))
  with check (is_staff(org_id) and exists (select 1 from tasks t where t.id = task_id));
drop policy task_watchers_staff on task_watchers;
create policy task_watchers_staff on task_watchers for all
  using (is_staff(org_id) and exists (select 1 from tasks t where t.id = task_id))
  with check (is_staff(org_id) and exists (select 1 from tasks t where t.id = task_id));
drop policy task_events_staff_read on task_events;
create policy task_events_staff_read on task_events for select
  using (is_staff(org_id) and exists (select 1 from tasks t where t.id = task_id));

-- A private task never reaches anyone else: the assignee is the author (or nobody),
-- no approver, no watchers, hidden from the client.
create function tasks_check_private() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_private then
    if new.assignee_id is not null and new.assignee_id is distinct from new.created_by then
      raise exception 'Prywatne zadanie może mieć tylko Ciebie jako osobę odpowiedzialną.';
    end if;
    new.approver_id := null;
    new.visible_to_client := false;
    delete from task_watchers where task_id = new.id;
  end if;
  return new;
end; $$;
create trigger tasks_check_private before insert or update on tasks
  for each row execute function tasks_check_private();

create or replace function task_watchers_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from members where org_id = new.org_id and user_id = new.user_id and role <> 'client') then
    raise exception 'Obserwować może tylko Administrator albo Manager tej firmy.';
  end if;
  if exists (select 1 from tasks where id = new.task_id and is_private) then
    raise exception 'Prywatnego zadania nikt nie obserwuje.';
  end if;
  return new;
end; $$;

revoke execute on function tasks_check_private() from public, anon, authenticated;
