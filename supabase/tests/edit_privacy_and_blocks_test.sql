-- Tests for 0026_edit_privacy_and_blocks.sql.
-- Run the whole file in the Supabase SQL editor (or psql) as the migration
-- role. The test always ends by raising an error, so everything it creates is
-- rolled back. Read the result in the error message: every line should end in
-- "true".
do $test$
declare
  a uuid := '00000000-0000-4000-8000-0000000000a1';  -- group owner, blocks B later
  b uuid := '00000000-0000-4000-8000-0000000000b2';  -- member who edits
  g uuid := '00000000-0000-4000-8000-00000000a001';
  pa uuid := '00000000-0000-4000-8000-00000000b001';   -- A's group post
  pb uuid := '00000000-0000-4000-8000-00000000b002';   -- B's quote-reply
  pold uuid := '00000000-0000-4000-8000-00000000b003'; -- B's post from before joining
  ps uuid := '00000000-0000-4000-8000-00000000b004';   -- A's school post
  c uuid := '00000000-0000-4000-8000-00000000c001';    -- B's comment on it
  m uuid := '00000000-0000-4000-8000-00000000d001';    -- B's message to A
  v_ok boolean; v_calls integer := 0; v_results text[] := '{}';
begin
  insert into auth.users (id, email, email_confirmed_at, aud, role, raw_user_meta_data) values
    (a, 'zz_test_owner@osfl.ac.jp', now(), 'authenticated', 'authenticated', '{}'),
    (b, 'zz_test_member@osfl.ac.jp', now(), 'authenticated', 'authenticated', '{}');
  insert into public.student_groups (id, name, owner_id) values (g, 'Test group', a);
  insert into public.student_group_members (group_id, user_id, joined_at) values
    (g, a, now() - interval '1 hour'), (g, b, now() - interval '1 hour');
  insert into public.posts (id, author_id, body, audience, group_id, created_at) values
    (pa, a, 'private group text', 'group', g, now()),
    (pold, b, 'older post', 'school', null, now() - interval '1 day'),
    (ps, a, 'school post', 'school', null, now());
  insert into public.posts (id, author_id, body, audience, group_id, quoted_post_id, quoted_body, quoted_author_id)
    values (pb, b, 'reply', 'group', g, pa, 'private group text', a);
  insert into public.comments (id, post_id, author_id, body) values (c, ps, b, 'comment');
  insert into public.direct_messages (id, sender_id, recipient_id, encryption_version, encrypted_payload)
    values (m, b, a, 1, '{"n":0}');

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', b, 'role', 'authenticated', 'email', 'zz_test_member@osfl.ac.jp')::text, true);

  -- 1. Editing the text inside the group keeps the quote.
  perform public.edit_audience_post(pb, 'reply edited', 'group', null, g, '{}');
  select quoted_body = 'private group text' into v_ok from public.posts where id = pb;
  v_results := v_results || ('1 quote kept in group: ' || coalesce(v_ok, false));

  -- 2. Moving the reply out of the group removes the quote.
  perform public.edit_audience_post(pb, 'reply edited', 'school', null, null, '{}');
  select quoted_body is null and quoted_author_id is null and quoted_post_id is null
    into v_ok from public.posts where id = pb;
  v_results := v_results || ('2 quote removed outside group: ' || coalesce(v_ok, false));

  -- 3. A post written before joining cannot be moved into the group.
  v_ok := false;
  begin
    perform public.edit_audience_post(pold, 'older post', 'group', null, g, '{}');
  exception when others then v_ok := sqlerrm like 'This post is older than%'; end;
  v_results := v_results || ('3 older post rejected: ' || v_ok);

  -- 4. Message edits work, up to 30 a minute.
  v_ok := false;
  while v_calls < 40 and not v_ok loop
    begin
      perform public.edit_direct_message(m, jsonb_build_object('n', v_calls));
      v_calls := v_calls + 1;
    exception when others then
      if sqlerrm like 'You are doing that too often%' then v_ok := true; else raise; end if;
    end;
  end loop;
  v_results := v_results || ('4 message edits limited at 30: ' || (v_ok and v_calls = 30));

  -- 5. Comment edits work before the block.
  update public.comments set body = 'comment edited' where id = c;
  select body = 'comment edited' into v_ok from public.comments where id = c;
  v_results := v_results || ('5 comment edit allowed: ' || coalesce(v_ok, false));

  execute 'reset role';
  delete from public.message_edit_events where sender_id = b;
  insert into public.user_blocks (blocker_id, blocked_id) values (a, b);
  execute 'set local role authenticated';

  -- 6-7. After A blocks B, B cannot edit the message or the comment.
  v_ok := false;
  begin
    perform public.edit_direct_message(m, '{"n":99}');
  exception when others then v_ok := sqlerrm like 'This action is not available%'; end;
  v_results := v_results || ('6 blocked message edit rejected: ' || v_ok);
  v_ok := false;
  begin
    update public.comments set body = 'abuse' where id = c;
  exception when others then v_ok := sqlerrm like 'This action is not available%'; end;
  v_results := v_results || ('7 blocked comment edit rejected: ' || v_ok);

  execute 'reset role';
  raise exception 'TEST RESULTS (rolled back): %', array_to_string(v_results, ' | ');
end
$test$;
