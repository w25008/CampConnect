// Every username (@handle) is the school email ID, e.g. w25009@osfl.ac.jp -> w25009.
// IT College IDs get _it at the end, because the same ID can exist at both schools.
// The database applies the same rule (public.handle_from_email in
// supabase/migrations/0031_shared_posts_reaction_blocks_usernames.sql); this copy is for showing a preview.
export function handleFromEmail(email) {
  const [name, domain] = (email || '').trim().toLowerCase().split('@');
  const suffix = domain === 'std.it-college.ac.jp' ? '_it' : '';
  let handle = name.replace(/[^a-z0-9_]/g, '_');
  if (!/^[a-z]/.test(handle)) handle = `u_${handle}`;
  handle = handle.slice(0, 34 - suffix.length) + suffix;
  return handle.length < 3 ? handle.padEnd(3, '_') : handle;
}
