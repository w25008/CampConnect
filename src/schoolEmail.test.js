import test from 'node:test';
import assert from 'node:assert/strict';
import { isSchoolEmail } from './schoolEmail.js';

test('accepts both school domains, ignoring case and outer spaces', () => {
  for (const email of ['w25009@osfl.ac.jp', 'student@std.it-college.ac.jp', ' Student@STD.IT-College.ac.jp ']) {
    assert.equal(isSchoolEmail(email), true, email);
  }
});

test('refuses other domains and look-alikes', () => {
  for (const email of ['', undefined, '@osfl.ac.jp', 'a@gmail.com', 'a@it-college.ac.jp', 'a@x.std.it-college.ac.jp',
    'a@std.it-college.ac.jp.evil.com', 'a@evilstd.it-college.ac.jp', 'a@stdxit-college.ac.jp', 'a@b@osfl.ac.jp', 'a b@osfl.ac.jp']) {
    assert.equal(isSchoolEmail(email), false, String(email));
  }
});
