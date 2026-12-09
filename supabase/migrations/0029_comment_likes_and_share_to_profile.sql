-- Comment heart likes (Instagram-style) and sharing a post to your own
-- profile/feed as a quote-repost. Apply after
-- 0028_message_reactions.sql with the Supabase migration role.
-- Safe to re-run (IF NOT EXISTS / drop policy if exists).
--
-- comment_likes mirrors post likes: one heart per student per comment,
-- visible only to students who may view the comment's post, and a block
-- between the liker and the comment author stops the like (same rule as
-- likes/comments in 0022).
--
-- create_shared_post() copies the quoted body/author server-side (never
-- from the request) and only allows school-audience posts, so sharing can
-- never widen a post's visibility beyond its original audience. The new
-- post itself is school-audience and appears in the feed and on the
-- sharer's profile. The caption is optional: a share with no caption is
-- allowed by relaxing posts_body_or_image to accept a quoted post.
begin;

create table if not exists public.comment_likes (
  comment_id uuid not null references public.comments(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index if not exists comment_likes_user_id_idx
  on public.comment_likes (user_id);

alter table public.comment_likes enable row level security;
revoke all on public.comment_likes from public, anon, authenticated;
grant select on public.comment_likes to authenticated;
grant insert (comment_id, user_id) on public.comment_likes to authenticated;
grant delete on public.comment_likes to authenticated;

-- A comment like is visible exactly when its post is visible.
create or replace function public.can_view_comment_id(
  p_comment_id uuid, p_viewer_id uuid
) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.can_view_post_id(c.post_id, p_viewer_id)
    from public.comments c where c.id = p_comment_id
  ), false);
$$;
revoke all on function public.can_view_comment_id(uuid,uuid) from public, anon;
grant execute on function public.can_view_comment_id(uuid,uuid) to authenticated;

drop policy if exists comment_likes_read on public.comment_likes;
create policy comment_likes_read on public.comment_likes
  for select to authenticated
  using (public.can_view_comment_id(comment_id, (select auth.uid())));
drop policy if exists comment_likes_insert_self on public.comment_likes;
create policy comment_likes_insert_self on public.comment_likes
  for insert to authenticated
  with check (user_id = (select auth.uid())
    and public.can_view_comment_id(comment_id, (select auth.uid())));
drop policy if exists comment_likes_delete_self on public.comment_likes;
create policy comment_likes_delete_self on public.comment_likes
  for delete to authenticated
  using (user_id = (select auth.uid())
    and public.can_view_comment_id(comment_id, (select auth.uid())));

-- Block rule, mirroring enforce_block_on_post_activity (0022) but keyed
-- on the comment's author instead of the post's author.
create or replace function public.enforce_block_on_comment_like()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_author uuid;
begin
  select c.author_id into v_author
    from public.comments c where c.id = new.comment_id;
  if v_author is not null and v_author <> new.user_id
     and public.users_blocked(new.user_id, v_author) then
    raise exception 'This action is not available for this student.';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_block_on_comment_like()
  from public, anon, authenticated;
drop trigger if exists enforce_block_on_comment_like on public.comment_likes;
create trigger enforce_block_on_comment_like
  before insert on public.comment_likes
  for each row execute function public.enforce_block_on_comment_like();

-- A shared post may have no caption of its own; the quote is its content.
alter table public.posts drop constraint if exists posts_body_or_image;
alter table public.posts add constraint posts_body_or_image check (
  char_length(body) <= 500
  and (char_length(btrim(body)) >= 1
       or image_path is not null
       or cardinality(image_paths) > 0
       or quoted_post_id is not null)
);

-- Share a school-audience post to your own profile/feed. Selected-student
-- and group posts cannot be shared this way, so visibility never widens.
create or replace function public.create_shared_post(
  p_body text, p_quoted_post_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_body text := coalesce(btrim(p_body), '');
        v_quoted_body text; v_quoted_author uuid;
begin
  if not public.is_verified_student(auth.uid()) then
    raise exception 'Verified school account required';
  end if;
  if char_length(v_body) > 500 then
    raise exception 'Post needs at most 500 characters';
  end if;
  select q.body, q.author_id into v_quoted_body, v_quoted_author
    from public.posts q
   where q.id = p_quoted_post_id
     and q.audience = 'school';
  if not found then
    raise exception 'Only school-wide posts can be shared to your profile';
  end if;
  if v_quoted_author <> auth.uid()
     and public.users_blocked(auth.uid(), v_quoted_author) then
    raise exception 'This action is not available for this student.';
  end if;
  insert into public.posts(author_id, body, audience, group_id, image_paths,
                           quoted_post_id, quoted_body, quoted_author_id)
    values (auth.uid(), v_body, 'school', null, '{}',
            p_quoted_post_id, v_quoted_body, v_quoted_author)
    returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_shared_post(text,uuid) from public, anon;
grant execute on function public.create_shared_post(text,uuid) to authenticated;

commit;
