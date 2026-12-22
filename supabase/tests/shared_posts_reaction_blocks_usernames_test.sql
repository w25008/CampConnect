-- Tests for 0031_shared_posts_reaction_blocks_usernames.sql.
-- Run the whole file in the Supabase SQL editor (or psql) as the migration
-- role. The test always ends by raising an error, so everything it creates is
-- rolled back. Read the result in the error message: every line should end in
-- "true".
do $test$
declare
  a uuid := '00000000-0000-4000-8000-0000000000a1';
  b uuid := '00000000-0000-4000-8000-0000000000b2';
  p1 uuid := '00000000-0000-4000-8000-00000000b001';  -- A's post, deleted later
  p2 uuid := '00000000-0000-4000-8000-00000000b002';  -- A's post, restricted later
  s1 uuid := '00000000-0000-4000-8000-00000000b003';  -- B's share of p1, no caption
  s2 uuid := '00000000-0000-4000-8000-00000000b004';  -- B's share of p1, caption
  s3 uuid := '00000000-0000-4000-8000-00000000b005';  -- B's share of p2, caption
  s4 uuid := '00000000-0000-4000-8000-00000000b006';  -- A's own share of p2, no caption
  m uuid := '00000000-0000-4000-8000-00000000d001';
  v_ok boolean; v_results text[] := '{}';
begin
  insert into auth.users (id, email, email_confirmed_at, aud, role, raw_user_meta_data) values
    (a, 'zz_test_share@osfl.ac.jp', now(), 'authenticated', 'authenticated', '{}'),
    (b, 'zz_test_share@std.it-college.ac.jp', now(), 'authenticated', 'authenticated', '{}');
  select (select handle from public.profiles where id = a) = 'zz_test_share'
     and (select handle from public.profiles where id = b) = 'zz_test_share_it' into v_ok;
  v_results := v_results || ('1 both schools get a readable username: ' || coalesce(v_ok, false));

  insert into public.posts (id, author_id, body, audience) values
    (p1, a, 'original one', 'school'), (p2, a, 'original two', 'school');
  insert into public.posts (id, author_id, body, audience, quoted_post_id, quoted_body, quoted_author_id) values
    (s1, b, '', 'school', p1, 'original one', a),
    (s2, b, 'my caption', 'school', p1, 'original one', a),
    (s3, b, 'my caption', 'school', p2, 'original two', a),
    (s4, a, '', 'school', p2, 'original two', a);

  delete from public.posts where id = p1;
  select not exists (select 1 from public.posts where id in (p1, s1)) into v_ok;
  v_results := v_results || ('2 original and captionless share deleted: ' || v_ok);
  select body = 'my caption' and quoted_body is null and quoted_author_id is null
    into v_ok from public.posts where id = s2;
  v_results := v_results || ('3 caption kept, quote removed: ' || coalesce(v_ok, false));

  update public.posts set audience = 'selected' where id = p2;
  select quoted_body is null and quoted_post_id is null
     and not exists (select 1 from public.posts where id = s4)
    into v_ok from public.posts where id = s3;
  v_results := v_results || ('4 quote removed when original is restricted: ' || coalesce(v_ok, false));

  insert into public.direct_messages (id, sender_id, recipient_id, encryption_version, encrypted_payload)
    values (m, a, b, 1, '{"n":0}');
  insert into public.message_reactions (direct_message_id, user_id, emoji) values (m, b, '👍');
  insert into public.user_blocks (blocker_id, blocked_id) values (a, b);
  v_ok := false;
  begin
    update public.message_reactions set emoji = '😡' where direct_message_id = m;
  exception when others then v_ok := sqlerrm like 'This action is not available%'; end;
  v_results := v_results || ('5 blocked reaction change rejected: ' || v_ok);
  delete from public.message_reactions where direct_message_id = m;
  v_ok := false;
  begin
    insert into public.message_reactions (direct_message_id, user_id, emoji) values (m, b, '😡');
  exception when others then v_ok := sqlerrm like 'This action is not available%'; end;
  v_results := v_results || ('6 blocked reaction rejected: ' || v_ok);

  -- 7. Deleting an account also deletes its posts, shared or not.
  insert into public.posts (id, author_id, body, audience) values (p1, a, 'original again', 'school');
  insert into public.posts (id, author_id, body, audience, quoted_post_id, quoted_body, quoted_author_id) values
    (s1, b, '', 'school', p1, 'original again', a), (s4, a, '', 'school', p1, 'original again', a);
  delete from auth.users where id = a;
  select not exists (select 1 from public.posts where id in (p1, s1, s4)) into v_ok;
  v_results := v_results || ('7 account deletion works: ' || v_ok);

  raise exception 'TEST RESULTS (rolled back): %', array_to_string(v_results, ' | ');
end
$test$;
