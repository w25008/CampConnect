-- CampConnect: also accept IT College student emails (@std.it-college.ac.jp).
-- Apply after 0029_comment_likes_and_share_to_profile.sql with the Supabase
-- migration role. Safe to re-run. Run this BEFORE deploying the frontend.
--
-- Every other rule calls one of the three functions below, so nothing else has
-- to change. Keep the domain list the same as SCHOOL_DOMAINS in
-- src/schoolEmail.js. The match is exact: other subdomains, such as
-- @it-college.ac.jp or @x.osfl.ac.jp, are still refused.
begin;

create or replace function public.is_school_email(p_email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    pg_catalog.lower(p_email) ~ '^[^@[:space:]]+@(osfl[.]ac[.]jp|std[.]it-college[.]ac[.]jp)$',
    false);
$$;
revoke all on function public.is_school_email(text) from public, anon;
-- is_school_user() runs as the signed-in student, so they need this too.
grant execute on function public.is_school_email(text) to authenticated;

-- From 0002: blocks sign-ups and email changes to any other address.
create or replace function public.enforce_school_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Existing accounts keep working; only new sign-ups and real email changes are checked.
  if tg_op = 'UPDATE' and new.email is not distinct from old.email then
    return new;
  end if;
  if not public.is_school_email(new.email) then
    raise exception 'Only @osfl.ac.jp and @std.it-college.ac.jp school email addresses can sign up.';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_school_email() from public, anon, authenticated;

-- From 0003: only school accounts can read or write anything.
create or replace function public.is_school_user()
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.is_school_email(auth.jwt() ->> 'email');
$$;
revoke all on function public.is_school_user() from public, anon;
grant execute on function public.is_school_user() to authenticated;

-- From 0008: the school inbox must also be confirmed.
create or replace function public.is_verified_student(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    where u.id = p_user_id
      and u.email_confirmed_at is not null
      and public.is_school_email(u.email)
  );
$$;
revoke all on function public.is_verified_student(uuid) from public, anon;
grant execute on function public.is_verified_student(uuid) to authenticated;

commit;
