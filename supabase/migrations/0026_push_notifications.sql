-- Push notifications (like Facebook/Instagram): a phone or PC gets a notification
-- even when CampConnect is closed.
--
-- How it works:
--   1. A student turns notifications on in their profile. The browser gives us a
--      "push subscription" (an address at Google/Apple/Mozilla's push service),
--      which is saved in push_subscriptions.
--   2. When someone follows them, likes or comments on their post, or sends a
--      message, a trigger below calls our Vercel function (api/push.js) with
--      pg_net. The function sends the notification through the push service.
--
-- Message text is end-to-end encrypted, so the database never has it: a message
-- notification only says who sent it.
--
-- ONE-TIME SETUP after running this file (values are NOT stored in this repo).
-- In the SQL Editor run, with your own values:
--   select vault.create_secret('https://<your-site>/api/push', 'push_webhook_url');
--   select vault.create_secret('<PUSH_WEBHOOK_SECRET>', 'push_webhook_secret');
-- Until both secrets exist, the triggers do nothing (posting still works).

create extension if not exists pg_net with schema extensions;

create table if not exists public.push_subscriptions (
  endpoint text primary key check (char_length(endpoint) between 10 and 1000 and endpoint like 'https://%'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  p256dh text not null check (char_length(p256dh) between 20 and 200),
  auth text not null check (char_length(auth) between 10 and 100),
  lang text not null default 'ja' check (lang ~ '^[a-zA-Z-]{2,10}$'),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- No direct table access from the browser: only the two functions below.
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;

-- Save (or move) this browser's subscription to the signed-in student.
-- A shared PC that changes owner simply moves the endpoint to the new student.
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_lang text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_verified_student(auth.uid()) then
    raise exception 'Verified school account required';
  end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth, lang)
    values (p_endpoint, auth.uid(), p_p256dh, p_auth, coalesce(nullif(p_lang, ''), 'ja'))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh,
        auth = excluded.auth, lang = excluded.lang;
end;
$$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions
    where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- Send one notification to every device of p_recipient. Never raises: a push
-- problem must not stop the like/comment/follow/message from being saved.
create or replace function public.send_push(
  p_recipient uuid, p_actor uuid, p_kind text, p_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
  v_subs jsonb;
  v_name text;
begin
  if p_recipient is null or p_actor is null or p_recipient = p_actor then return; end if;
  -- Blocked in either direction: no notification.
  if exists (select 1 from public.user_blocks b
             where (b.blocker_id = p_recipient and b.blocked_id = p_actor)
                or (b.blocker_id = p_actor and b.blocked_id = p_recipient)) then
    return;
  end if;

  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh,
                                      'auth', s.auth, 'lang', s.lang))
    into v_subs
    from public.push_subscriptions s where s.user_id = p_recipient;
  if v_subs is null then return; end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_webhook_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if v_url is null or v_secret is null then return; end if;

  select display_name into v_name from public.profiles where id = p_actor;

  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('kind', p_kind, 'actor_name', coalesce(v_name, ''),
                               'url', p_url, 'subscriptions', v_subs),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 5000);
exception when others then
  return;
end;
$$;
revoke all on function public.send_push(uuid, uuid, text, text) from public, anon, authenticated;

-- Same rules as the in-app Notifications page:
--   follow: from anyone; message: from anyone (not blocked);
--   like / comment: only from people the post's author follows.
create or replace function public.push_on_follow()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.send_push(new.following_id, new.follower_id, 'follow', '/');
  return null;
end;
$$;

create or replace function public.push_on_like()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_author uuid;
begin
  select author_id into v_author from public.posts where id = new.post_id;
  if exists (select 1 from public.follows where follower_id = v_author and following_id = new.user_id) then
    perform public.send_push(v_author, new.user_id, 'like', '/?post=' || new.post_id);
  end if;
  return null;
end;
$$;

create or replace function public.push_on_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_author uuid;
begin
  select author_id into v_author from public.posts where id = new.post_id;
  if exists (select 1 from public.follows where follower_id = v_author and following_id = new.author_id) then
    perform public.send_push(v_author, new.author_id, 'comment', '/?post=' || new.post_id);
  end if;
  return null;
end;
$$;

create or replace function public.push_on_message()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.send_push(new.recipient_id, new.sender_id, 'message', '/');
  return null;
end;
$$;

revoke all on function public.push_on_follow() from public, anon, authenticated;
revoke all on function public.push_on_like() from public, anon, authenticated;
revoke all on function public.push_on_comment() from public, anon, authenticated;
revoke all on function public.push_on_message() from public, anon, authenticated;

drop trigger if exists push_on_follow on public.follows;
create trigger push_on_follow after insert on public.follows
  for each row execute function public.push_on_follow();
drop trigger if exists push_on_like on public.likes;
create trigger push_on_like after insert on public.likes
  for each row execute function public.push_on_like();
drop trigger if exists push_on_comment on public.comments;
create trigger push_on_comment after insert on public.comments
  for each row execute function public.push_on_comment();
drop trigger if exists push_on_message on public.direct_messages;
create trigger push_on_message after insert on public.direct_messages
  for each row execute function public.push_on_message();
