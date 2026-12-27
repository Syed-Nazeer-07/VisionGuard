-- Owner-only access.
--
-- Anyone can sign up, and a new account is a Viewer. A Viewer may only see and
-- change their own videos and analysis records. Operators, Supervisors and
-- Admins keep their team-wide access.
--
-- Safe to run more than once. It replaces every access rule on the tables it
-- names, so rules added by hand on those tables are removed too.

-- 1. Roles come from the profiles table, never from what the browser sends.
alter table public.profiles add column if not exists status text default 'Active';

create or replace function public.auth_user_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles
  where id = auth.uid() and coalesce(status, 'Active') <> 'Disabled'
$$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role, email, name, organization)
  values (new.id, 'Viewer', new.email,
          new.raw_user_meta_data->>'full_name',
          new.raw_user_meta_data->>'organization')
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.auth_user_role() in ('Operator', 'Supervisor', 'Admin'), false)
$$;

create or replace function public.owns_video(video uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.video_assets v where v.id = video and v.uploaded_by = auth.uid())
$$;

-- Stored files are kept as "<video id>/..." or "artifacts/<video id>/...".
create or replace function public.video_id_from_path(path text)
returns uuid language sql immutable set search_path = '' as $$
  select substring(path from '^(?:artifacts/)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/')::uuid
$$;

-- 2. Record who created each row. Added without a default first, so that
--    existing rows stay unowned instead of being given to whoever runs this.
alter table public.incidents       add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.violations      add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.alerts          add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.tracked_objects add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.analysis_logs   add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.traffic_stats   add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.analysis_runs   add column if not exists created_by uuid references auth.users(id) on delete set null;

alter table public.incidents       alter column created_by  set default auth.uid();
alter table public.violations      alter column created_by  set default auth.uid();
alter table public.alerts          alter column created_by  set default auth.uid();
alter table public.tracked_objects alter column created_by  set default auth.uid();
alter table public.analysis_logs   alter column created_by  set default auth.uid();
alter table public.traffic_stats   alter column created_by  set default auth.uid();
alter table public.analysis_runs   alter column created_by  set default auth.uid();
alter table public.evidence        alter column uploaded_by set default auth.uid();
alter table public.video_assets    alter column uploaded_by set default auth.uid();

-- Give existing records back to the person who uploaded the video.
update public.analysis_runs t set created_by = v.uploaded_by from public.video_assets v
  where t.video_id = v.id and t.created_by is null;
update public.incidents t set created_by = v.uploaded_by from public.video_assets v
  where t.video_id = v.id and t.created_by is null;
update public.violations t set created_by = v.uploaded_by from public.video_assets v
  where t.video_id = v.id and t.created_by is null;
update public.tracked_objects t set created_by = v.uploaded_by from public.video_assets v
  where t.video_id = v.id and t.created_by is null;
update public.analysis_logs t set created_by = v.uploaded_by from public.video_assets v
  where t.video_id = v.id and t.created_by is null;
update public.evidence t set uploaded_by = p.id from public.video_assets v
  join public.profiles p on p.id = v.uploaded_by
  where t.video_id = v.id and t.uploaded_by is null;

-- 3. Remove every old rule on these tables, then write them again.
do $$
declare
  rule record;
  names text[] := array[
    'video_assets', 'analysis_runs', 'tracked_objects', 'incidents', 'violations',
    'evidence', 'cases', 'case_notes', 'case_events', 'alerts', 'analysis_logs',
    'traffic_stats', 'scene_profiles', 'cameras', 'reports', 'scheduled_reports',
    'report_executions'];
  name text;
begin
  foreach name in array names loop
    execute format('alter table public.%I enable row level security', name);
  end loop;
  for rule in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename = any(names)
  loop
    execute format('drop policy %I on public.%I', rule.policyname, rule.tablename);
  end loop;
end $$;

-- Videos
create policy video_read on public.video_assets for select to authenticated
  using (uploaded_by = (select auth.uid()) or (select public.is_staff()));
create policy video_add on public.video_assets for insert to authenticated
  with check (uploaded_by = (select auth.uid()));
create policy video_change on public.video_assets for update to authenticated
  using (uploaded_by = (select auth.uid()) or (select public.auth_user_role()) in ('Supervisor', 'Admin'))
  with check (uploaded_by = (select auth.uid()) or (select public.auth_user_role()) in ('Supervisor', 'Admin'));
create policy video_remove on public.video_assets for delete to authenticated
  using (uploaded_by = (select auth.uid()) or (select public.auth_user_role()) in ('Supervisor', 'Admin'));

-- Analysis runs
create policy run_read on public.analysis_runs for select to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()) or public.owns_video(video_id));
create policy run_add on public.analysis_runs for insert to authenticated
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy run_change on public.analysis_runs for update to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()))
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy run_remove on public.analysis_runs for delete to authenticated
  using ((select public.is_staff()));

-- Tracked objects
create policy track_read on public.tracked_objects for select to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()) or public.owns_video(video_id));
create policy track_add on public.tracked_objects for insert to authenticated
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy track_change on public.tracked_objects for update to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()))
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy track_remove on public.tracked_objects for delete to authenticated
  using ((select public.is_staff()));

-- Incidents
create policy incident_read on public.incidents for select to authenticated
  using (created_by = (select auth.uid()) or assigned_to = (select auth.uid())
    or (select public.is_staff()) or public.owns_video(video_id));
create policy incident_add on public.incidents for insert to authenticated
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy incident_change on public.incidents for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy incident_remove on public.incidents for delete to authenticated
  using ((select public.is_staff()));

-- Violations
create policy violation_read on public.violations for select to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()) or public.owns_video(video_id));
create policy violation_add on public.violations for insert to authenticated
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy violation_change on public.violations for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy violation_remove on public.violations for delete to authenticated
  using ((select public.is_staff()));

-- Evidence
create policy evidence_read on public.evidence for select to authenticated
  using (uploaded_by = (select auth.uid()) or (select public.is_staff()) or public.owns_video(video_id));
create policy evidence_add on public.evidence for insert to authenticated
  with check ((select public.is_staff())
    or (uploaded_by = (select auth.uid()) and case_id is null
        and (video_id is null or public.owns_video(video_id))));
create policy evidence_change on public.evidence for update to authenticated
  using (uploaded_by = (select auth.uid()) or (select public.is_staff()))
  with check ((select public.is_staff())
    or (uploaded_by = (select auth.uid()) and case_id is null
        and (video_id is null or public.owns_video(video_id))));
create policy evidence_remove on public.evidence for delete to authenticated
  using ((select public.is_staff()));

-- Cases, notes and history. A case is visible when its incident is.
create policy case_read on public.cases for select to authenticated
  using ((select public.is_staff()) or assigned_to = (select auth.uid())
    or exists (select 1 from public.incidents i where i.id = incident_id));
create policy case_manage on public.cases for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy note_read on public.case_notes for select to authenticated
  using ((select public.is_staff()) or exists (select 1 from public.cases c where c.id = case_id));
create policy note_add on public.case_notes for insert to authenticated
  with check ((select public.is_staff()) and author_id = (select auth.uid()));
create policy event_read on public.case_events for select to authenticated
  using ((select public.is_staff()) or exists (select 1 from public.cases c where c.id = case_id));
create policy event_add on public.case_events for insert to authenticated
  with check ((select public.is_staff()) and actor_id = (select auth.uid()));

-- Alerts
create policy alert_read on public.alerts for select to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()));
create policy alert_add on public.alerts for insert to authenticated
  with check (created_by = (select auth.uid()) or (select public.is_staff()));
create policy alert_change on public.alerts for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy alert_remove on public.alerts for delete to authenticated
  using ((select public.auth_user_role()) = 'Admin');

-- Analysis logs
create policy log_read on public.analysis_logs for select to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()) or public.owns_video(video_id));
create policy log_add on public.analysis_logs for insert to authenticated
  with check ((select public.is_staff())
    or (created_by = (select auth.uid()) and (video_id is null or public.owns_video(video_id))));
create policy log_remove on public.analysis_logs for delete to authenticated
  using ((select public.auth_user_role()) in ('Supervisor', 'Admin'));

-- Shared team setup: staff only.
create policy stats_read on public.traffic_stats for select to authenticated
  using (created_by = (select auth.uid()) or (select public.is_staff()));
create policy stats_add on public.traffic_stats for insert to authenticated
  with check ((select public.is_staff()));
create policy scene_manage on public.scene_profiles for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy camera_read on public.cameras for select to authenticated
  using ((is_deleted = false and (select public.is_staff())) or (select public.auth_user_role()) = 'Admin');
create policy camera_add on public.cameras for insert to authenticated
  with check ((select public.is_staff()));
create policy camera_change on public.cameras for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy camera_remove on public.cameras for delete to authenticated
  using ((select public.auth_user_role()) = 'Admin');

-- Reports
create policy report_read on public.reports for select to authenticated
  using (generated_by = (select auth.uid()) or (select public.is_staff()));
create policy report_add on public.reports for insert to authenticated
  with check ((select public.is_staff()));
create policy schedule_manage on public.scheduled_reports for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy execution_read on public.report_executions for select to authenticated
  using ((select public.is_staff()));

-- 4. The duplicate-file helper runs with full rights, so it filters by owner itself.
create or replace function public.video_asset_storage_info()
returns table (
  video_id uuid, object_exists boolean, object_size bigint,
  content_etag text, identical_to_video_id uuid
)
language sql stable security definer set search_path = public, storage as $$
  with obj as (
    select va.id,
           coalesce(va.display_number, 2147483647) as ord,
           case when va.storage_provider = 'supabase' then o.id is not null end as object_exists,
           (o.metadata->>'size')::bigint as object_size,
           o.metadata->>'eTag' as etag
    from public.video_assets va
    left join storage.objects o
           on va.storage_provider = 'supabase' and o.bucket_id = 'videos'
          and va.storage_path <> '' and o.name = va.storage_path
    where va.uploaded_by = auth.uid() or public.is_staff()
  )
  select a.id, a.object_exists, a.object_size, a.etag,
         (select b.id from obj b
           where a.etag is not null and b.etag = a.etag
             and b.object_size = a.object_size and (b.ord, b.id) < (a.ord, a.id)
           order by b.ord, b.id limit 1)
  from obj a;
$$;
revoke all on function public.video_asset_storage_info() from public, anon;
grant execute on function public.video_asset_storage_info() to authenticated;

-- 5. Stored files. No bucket is public; the app asks for short-lived links.
update storage.buckets set public = false where id in ('videos', 'reports', 'evidence');

do $$
declare rule record;
begin
  for rule in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and concat(qual, ' ', with_check) ~ '''(videos|reports|evidence)'''
  loop
    execute format('drop policy %I on storage.objects', rule.policyname);
  end loop;
end $$;

create policy videos_file_read on storage.objects for select to authenticated
  using (bucket_id = 'videos' and (owner_id = (select auth.uid())::text
    or (select public.is_staff()) or public.owns_video(public.video_id_from_path(name))));
create policy videos_file_add on storage.objects for insert to authenticated
  with check (bucket_id = 'videos'
    and ((select public.is_staff()) or public.owns_video(public.video_id_from_path(name))));
create policy videos_file_change on storage.objects for update to authenticated
  using (bucket_id = 'videos' and (owner_id = (select auth.uid())::text
    or (select public.auth_user_role()) in ('Supervisor', 'Admin')));
create policy videos_file_remove on storage.objects for delete to authenticated
  using (bucket_id = 'videos' and (owner_id = (select auth.uid())::text
    or (select public.auth_user_role()) in ('Supervisor', 'Admin')));

create policy evidence_file_read on storage.objects for select to authenticated
  using (bucket_id = 'evidence' and (owner_id = (select auth.uid())::text or (select public.is_staff())));
create policy evidence_file_add on storage.objects for insert to authenticated
  with check (bucket_id = 'evidence');
create policy evidence_file_change on storage.objects for update to authenticated
  using (bucket_id = 'evidence' and (owner_id = (select auth.uid())::text or (select public.is_staff())));
create policy evidence_file_remove on storage.objects for delete to authenticated
  using (bucket_id = 'evidence' and (select public.auth_user_role()) in ('Supervisor', 'Admin'));

create policy reports_file_read on storage.objects for select to authenticated
  using (bucket_id = 'reports' and (select public.is_staff()));

notify pgrst, 'reload schema';
