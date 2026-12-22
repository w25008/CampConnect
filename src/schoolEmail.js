// Only school accounts may join. The database enforces this too
// (public.is_school_email in supabase/migrations/0030_allow_it_college_email.sql),
// so change both lists together.
export const SCHOOL_DOMAINS = ['osfl.ac.jp', 'std.it-college.ac.jp'];
export const isSchoolEmail = value => {
  const [name, domain, ...rest] = (value || '').trim().toLowerCase().split('@');
  return Boolean(name) && !/\s/.test(name) && rest.length === 0 && SCHOOL_DOMAINS.includes(domain);
};
