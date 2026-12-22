-- Apply after 0025_post_edit_efficiency_and_limits.sql with the Supabase
-- migration role. Safe to re-run.
--
-- 1. Moving a group quote-reply to another audience or group removes the quote,
--    so a member's group message is not shown to people outside the group.
--    Quotes that already left their group are removed too.
-- 2. A post cannot be moved into a group its author joined after writing it.
--    It would disappear for the author, who could then not edit or delete it.
-- 3. Editing a direct message or a comment respects blocks, like sending does.
-- 4. Direct-message edits are rate limited: 30 a minute per student.
--
-- edit_audience_post() was last defined in 0025 and edit_direct_message() in
-- 0023. Start from this file for any future change to either function.
begin;

-- 1-2. Post edits -----------------------------------------------------------------
create or replace function public.edit_audience_post(
  p_post_id uuid,
  p_body text,
  p_audience text,
  p_user_ids uuid[] default null,
  p_group_id uuid default null,
  p_image_paths text[] default '{}'
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_count integer;
  v_body text := coalesce(btrim(p_body), '');
  v_image_paths text[] := coalesce(p_image_paths, '{}');
  v_recipients_changed boolean := false;
  v_post_changed boolean;
  v_moved boolean;
begin
  if not public.is_verified_student(auth.uid()) then
    raise exception 'Verified school account required';
  end if;

  select * into v_post
    from public.posts
    where id = p_post_id and author_id = auth.uid()
    for update;
  if not found or not public.can_view_post(
    v_post.id, v_post.author_id, v_post.audience,
    v_post.group_id, v_post.created_at, auth.uid()
  ) then
    raise exception 'Post not found or edit not allowed';
  end if;

  delete from public.post_edit_events
    where author_id = auth.uid() and created_at < pg_catalog.now() - interval '1 hour';
  insert into public.post_edit_events(author_id) values (auth.uid());

  if char_length(v_body) > 500 or
     (v_body = '' and cardinality(v_image_paths) = 0) then
    raise exception 'Post needs text or an image, with at most 500 text characters';
  end if;
  if cardinality(v_image_paths) > 4 or exists (
    select 1 from unnest(v_image_paths) as image_entry(path)
    where image_entry.path is null or char_length(image_entry.path) > 300
      or image_entry.path not like auth.uid()::text || '/%'
  ) then
    raise exception 'Choose up to four images uploaded to your own folder';
  end if;
  if p_audience is null or p_audience not in ('school', 'selected', 'group') then
    raise exception 'Invalid post audience';
  end if;
  if p_audience <> 'school' and cardinality(v_image_paths) > 0 then
    raise exception 'Selected and group posts must be text-only';
  end if;
  if p_audience = 'school' and (p_group_id is not null or p_user_ids is not null) then
    raise exception 'School posts cannot have recipients or a group';
  end if;
  if p_audience = 'group' then
    if p_group_id is null or p_user_ids is not null or not exists (
      select 1 from public.student_group_members m
      where m.group_id = p_group_id and m.user_id = auth.uid()
    ) then
      raise exception 'Group membership required';
    end if;
    -- can_view_post() hides group posts written before a member joined. Without
    -- this check the author would lose sight of the post and could not undo it.
    if not exists (
      select 1 from public.student_group_members m
      where m.group_id = p_group_id and m.user_id = auth.uid()
        and m.joined_at <= v_post.created_at
    ) then
      raise exception 'This post is older than your membership in that group, so it cannot be moved there.';
    end if;
  end if;
  if p_audience = 'selected' then
    if p_group_id is not null or coalesce(array_length(p_user_ids, 1), 0) = 0
       or array_position(p_user_ids, null) is not null then
      raise exception 'Choose at least one student';
    end if;
    if cardinality(p_user_ids) > 200 then
      raise exception 'Choose at most 200 students';
    end if;
    select count(distinct x.user_id) into v_count
      from unnest(p_user_ids) x(user_id)
      where public.is_verified_student(x.user_id) and x.user_id <> auth.uid();
    if v_count <> (
      select count(distinct x.user_id)
        from unnest(p_user_ids) x(user_id)
    ) then
      raise exception 'Recipients must be other verified students';
    end if;
  end if;

  -- Recipient rows exist only for 'selected' posts. They need rewriting when
  -- the post moves into or out of 'selected', or when the chosen set differs.
  if v_post.audience = 'selected' or p_audience = 'selected' then
    v_recipients_changed :=
      v_post.audience is distinct from p_audience
      or exists (
        select r.user_id from public.post_recipients r where r.post_id = p_post_id
        except
        select x.user_id from unnest(p_user_ids) x(user_id)
      )
      or exists (
        select x.user_id from unnest(p_user_ids) x(user_id)
        except
        select r.user_id from public.post_recipients r where r.post_id = p_post_id
      );
  end if;

  -- A quote is a copy of another member's group post. It must not follow the
  -- reply to a different audience or group.
  v_moved := v_post.audience is distinct from p_audience
    or v_post.group_id is distinct from p_group_id;

  v_post_changed :=
    v_post.body is distinct from v_body
    or v_post.audience is distinct from p_audience
    or v_post.group_id is distinct from p_group_id
    or v_post.image_path is not null
    or v_post.image_paths is distinct from v_image_paths;

  if v_post_changed or v_recipients_changed then
    -- mark_post_edited stamps edited_at when a post column changes. A change
    -- to the recipients alone does not touch a post column, so stamp it here.
    update public.posts
      set body = v_body,
          audience = p_audience,
          group_id = p_group_id,
          image_path = null,
          image_paths = v_image_paths,
          quoted_post_id = case when v_moved then null else quoted_post_id end,
          quoted_body = case when v_moved then null else quoted_body end,
          quoted_author_id = case when v_moved then null else quoted_author_id end,
          edited_at = case when v_recipients_changed then pg_catalog.now()
                           else edited_at end
      where id = p_post_id;
  end if;

  if v_recipients_changed then
    delete from public.post_recipients where post_id = p_post_id;
    if p_audience = 'selected' then
      insert into public.post_recipients(post_id, user_id)
        select p_post_id, x.user_id
          from unnest(p_user_ids) x(user_id)
          group by x.user_id;
    end if;
  end if;

  return p_post_id;
end;
$$;

revoke all on function public.edit_audience_post(uuid,text,text,uuid[],uuid,text[]) from public, anon;
grant execute on function public.edit_audience_post(uuid,text,text,uuid[],uuid,text[]) to authenticated;

-- Remove quotes that were already carried out of their group. If the quoted post
-- was deleted since, its original group is unknown; those quotes are only
-- removed when the reply itself is no longer a group post. Posts shared to a
-- profile (0029) quote a school-wide post, so they are left alone, and so is a
-- share without a caption: it has no other content, and a group reply always does.
update public.posts p
   set quoted_post_id = null, quoted_body = null, quoted_author_id = null
 where (p.quoted_post_id is not null or p.quoted_body is not null or p.quoted_author_id is not null)
   and (btrim(p.body) <> '' or p.image_path is not null or cardinality(p.image_paths) > 0)
   and ((p.audience <> 'group' and p.quoted_post_id is null) or exists (
     select 1 from public.posts q
     where q.id = p.quoted_post_id and q.audience = 'group'
       and q.group_id is distinct from p.group_id
   ));

-- 4. Direct-message edit rate limit -------------------------------------------------
-- Same approach as post_edit_events in 0025.
create table if not exists public.message_edit_events (
  id bigint generated always as identity primary key,
  sender_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now()
);
create index if not exists message_edit_events_sender_idx
  on public.message_edit_events(sender_id, created_at);
alter table public.message_edit_events enable row level security;
revoke all on public.message_edit_events from public, anon, authenticated;

drop trigger if exists rate_limit_message_edits on public.message_edit_events;
create trigger rate_limit_message_edits before insert on public.message_edit_events
  for each row execute function public.enforce_rate_limit('sender_id', '30', '1 minute');

-- 3. Blocks apply to edits ------------------------------------------------------------
create or replace function public.edit_direct_message(
  p_message_id uuid, p_encrypted_payload jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare v_recipient uuid;
begin
  if not public.is_verified_student(auth.uid()) then
    raise exception 'Verified school account required';
  end if;
  if p_encrypted_payload is null or pg_catalog.jsonb_typeof(p_encrypted_payload) <> 'object'
     or pg_catalog.octet_length(p_encrypted_payload::text) > 16384 then
    raise exception 'Invalid encrypted message';
  end if;
  select m.recipient_id into v_recipient
    from public.direct_messages m
   where m.id = p_message_id
     and m.sender_id = auth.uid()
     and m.encryption_version = 1
     for update;
  if not found then
    raise exception 'Only the sender can edit an encrypted message';
  end if;
  if public.users_blocked(auth.uid(), v_recipient) then
    raise exception 'This action is not available for this student.';
  end if;
  delete from public.message_edit_events
    where sender_id = auth.uid() and created_at < pg_catalog.now() - interval '1 hour';
  insert into public.message_edit_events(sender_id) values (auth.uid());
  update public.direct_messages
     set encrypted_payload = p_encrypted_payload,
         edited_at = pg_catalog.now()
   where id = p_message_id;
end;
$$;
revoke all on function public.edit_direct_message(uuid,jsonb) from public, anon;
grant execute on function public.edit_direct_message(uuid,jsonb) to authenticated;

-- 0022 checks blocks when a comment is added. Listing the columns keeps this from
-- running when deleting a quoted comment clears quoted_comment_id.
drop trigger if exists enforce_block_on_comment_edit on public.comments;
create trigger enforce_block_on_comment_edit
  before update of body, image_path, sticker_id on public.comments
  for each row execute function public.enforce_block_on_post_activity('author_id');

commit;
