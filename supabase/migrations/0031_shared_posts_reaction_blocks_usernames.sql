-- Apply after 0029_comment_likes_and_share_to_profile.sql and
-- 0030_allow_it_college_email.sql with the Supabase migration role.
-- Safe to re-run.
--
-- 1. When a post that was shared to a profile is deleted, or is no longer
--    school-wide, its copies go too: a share with a caption keeps only the
--    caption, and a share without one is deleted. Before this, a share without
--    a caption also stopped the original from being deleted.
-- 2. Blocked students cannot add or change reactions on each other's direct
--    messages. Removing your own reaction still works.
-- 3. IT College usernames end in _it, so w25009@std.it-college.ac.jp is
--    @w25009_it and never clashes with w25009@osfl.ac.jp.
begin;

-- 1. Shared copies -----------------------------------------------------------
-- A share is a school-wide post with a quote (create_shared_post in 0029).
-- Quote-replies inside groups are left as they were.
create or replace function public.clear_shared_copies()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.posts p
   where p.quoted_post_id = old.id and p.audience = 'school'
     and btrim(p.body) = '' and p.image_path is null
     and cardinality(p.image_paths) = 0;
  update public.posts p
     set quoted_post_id = null, quoted_body = null, quoted_author_id = null
   where p.quoted_post_id = old.id and p.audience = 'school';
  return null;
end;
$$;
revoke all on function public.clear_shared_copies() from public, anon, authenticated;

-- Triggers fire in name order. The capital "A_" puts this one before the
-- foreign key's own "RI_..." trigger, which sets quoted_post_id to null: after
-- that the copies could no longer be found. Keep the name.
drop trigger if exists "A_clear_shared_copies_on_delete" on public.posts;
create trigger "A_clear_shared_copies_on_delete"
  after delete on public.posts
  for each row execute function public.clear_shared_copies();

drop trigger if exists clear_shared_copies_on_audience_change on public.posts;
create trigger clear_shared_copies_on_audience_change
  after update of audience on public.posts
  for each row when (old.audience = 'school' and new.audience <> 'school')
  execute function public.clear_shared_copies();

create index if not exists posts_quoted_post_id_idx
  on public.posts(quoted_post_id) where quoted_post_id is not null;

-- Copies whose original was already deleted or restricted.
delete from public.posts p
 using public.posts q
 where q.id = p.quoted_post_id and p.audience = 'school' and q.audience <> 'school'
   and btrim(p.body) = '' and p.image_path is null
   and cardinality(p.image_paths) = 0;
update public.posts p
   set quoted_post_id = null, quoted_body = null, quoted_author_id = null
 where p.audience = 'school'
   and (p.quoted_post_id is not null or p.quoted_body is not null or p.quoted_author_id is not null)
   and not exists (
     select 1 from public.posts q
     where q.id = p.quoted_post_id and q.audience = 'school'
   );

-- 2. Blocks and direct-message reactions -------------------------------------
create or replace function public.enforce_block_on_message_reaction()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.direct_messages m
    where m.id = new.direct_message_id
      and public.users_blocked(m.sender_id, m.recipient_id)
  ) then
    raise exception 'This action is not available for this student.';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_block_on_message_reaction()
  from public, anon, authenticated;
drop trigger if exists enforce_block_on_message_reaction on public.message_reactions;
create trigger enforce_block_on_message_reaction
  before insert or update on public.message_reactions
  for each row execute function public.enforce_block_on_message_reaction();

-- 3. Usernames ---------------------------------------------------------------
-- Replaces the version in 0018. Same rule as handleFromEmail() in src/username.js.
create or replace function public.handle_from_email(email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  h text;
  suffix text := '';
begin
  if pg_catalog.lower(pg_catalog.split_part(coalesce(email, ''), '@', 2)) = 'std.it-college.ac.jp' then
    suffix := '_it';
  end if;
  h := pg_catalog.lower(pg_catalog.split_part(coalesce(email, ''), '@', 1));
  h := pg_catalog.regexp_replace(h, '[^a-z0-9_]', '_', 'g');
  if h !~ '^[a-z]' then
    h := 'u_' || h;
  end if;
  h := pg_catalog.left(h, 34 - pg_catalog.char_length(suffix)) || suffix;
  if pg_catalog.char_length(h) < 3 then
    h := pg_catalog.rpad(h, 3, '_');
  end if;
  return h;
end;
$$;
revoke all on function public.handle_from_email(text) from public, anon, authenticated;

-- IT College students who already signed up, renamed the way 0018 did it.
with wanted as (
  select p.id, public.handle_from_email(u.email) as new_handle
  from public.profiles p
  join auth.users u on u.id = p.id
  where u.email ilike '%@std.it-college.ac.jp'
)
update public.profiles p
   set handle = w.new_handle
  from wanted w
 where p.id = w.id
   and p.handle <> w.new_handle
   and w.new_handle ~ '^[a-z][a-z0-9_]{2,33}$'
   and (select count(*) from wanted w2 where w2.new_handle = w.new_handle) = 1
   and not exists (select 1 from public.profiles other where other.handle = w.new_handle and other.id <> p.id);

commit;
