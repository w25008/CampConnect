-- Emoji reactions on chat messages (Facebook-style), for both encrypted
-- direct messages and group board posts. Apply after
-- 0027_edit_privacy_and_blocks.sql with the Supabase migration role.
-- Safe to re-run (IF NOT EXISTS / drop policy if exists).
--
-- A reaction row points at exactly one message: a direct_messages row
-- (personal chat) or a posts row with audience='group' (group chat).
-- Only the emoji itself is stored, in plaintext, as metadata; message
-- content stays end-to-end encrypted for DMs exactly as before.
-- One reaction per user per message is enforced by the two partial
-- unique indexes; the client deletes on re-tap and updates the emoji
-- column to replace, so no upsert inference is needed.
begin;

create table if not exists public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  direct_message_id uuid references public.direct_messages(id) on delete cascade,
  group_post_id uuid references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('❤️', '👍', '😂', '😮', '😢', '😡')),
  created_at timestamptz not null default now(),
  constraint message_reactions_one_target check (
    (direct_message_id is not null) <> (group_post_id is not null)
  )
);
create unique index if not exists message_reactions_dm_user_idx
  on public.message_reactions(direct_message_id, user_id)
  where direct_message_id is not null;
create unique index if not exists message_reactions_group_user_idx
  on public.message_reactions(group_post_id, user_id)
  where group_post_id is not null;
create index if not exists message_reactions_user_idx
  on public.message_reactions(user_id);

-- Who may see / add a reaction: the two participants of a DM, or anyone
-- who may view the group post (can_view_post_id already checks verified
-- student + group membership + joined-before-post). Security definer so
-- the policy can look across tables without recursion, mirroring
-- can_view_post_id / is_blocked_pair.
create or replace function public.can_react_to_message(
  p_direct_message_id uuid, p_group_post_id uuid, p_user_id uuid
) returns boolean language sql stable security definer set search_path = '' as $$
  select p_user_id = auth.uid()
    and public.is_verified_student(p_user_id)
    and (
      (p_direct_message_id is not null and exists (
        select 1 from public.direct_messages m
        where m.id = p_direct_message_id
          and (m.sender_id = p_user_id or m.recipient_id = p_user_id)
      ))
      or (p_group_post_id is not null
          and public.can_view_post_id(p_group_post_id, p_user_id)
          and exists (
            select 1 from public.posts p
            where p.id = p_group_post_id and p.audience = 'group'
          ))
    );
$$;
revoke all on function public.can_react_to_message(uuid,uuid,uuid) from public, anon;
grant execute on function public.can_react_to_message(uuid,uuid,uuid) to authenticated;

alter table public.message_reactions enable row level security;
revoke all on public.message_reactions from public, anon, authenticated;
grant select on public.message_reactions to authenticated;
grant insert (direct_message_id, group_post_id, user_id, emoji)
  on public.message_reactions to authenticated;
grant update (emoji) on public.message_reactions to authenticated;
grant delete on public.message_reactions to authenticated;

drop policy if exists message_reactions_read on public.message_reactions;
create policy message_reactions_read on public.message_reactions
  for select to authenticated using (
    public.can_react_to_message(direct_message_id, group_post_id, (select auth.uid()))
  );
drop policy if exists message_reactions_insert_own on public.message_reactions;
create policy message_reactions_insert_own on public.message_reactions
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and public.can_react_to_message(direct_message_id, group_post_id, (select auth.uid()))
  );
drop policy if exists message_reactions_update_own on public.message_reactions;
create policy message_reactions_update_own on public.message_reactions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and public.can_react_to_message(direct_message_id, group_post_id, (select auth.uid()))
  );
drop policy if exists message_reactions_delete_own on public.message_reactions;
create policy message_reactions_delete_own on public.message_reactions
  for delete to authenticated using (
    user_id = (select auth.uid())
    and public.is_verified_student((select auth.uid()))
  );

commit;
