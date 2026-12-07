import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPushMessage } from './pushMessage.js';

test('builds a Japanese like notification that opens the post', () => {
  const m = buildPushMessage({ kind: 'like', actorName: 'ミン', url: '/?post=abc-123', lang: 'ja' });
  assert.equal(m.title, 'ミンさんがあなたの投稿にいいねしました');
  assert.equal(m.url, '/?post=abc-123');
  assert.equal(m.tag, 'campconnect-like');
});

test('message notifications never contain message text', () => {
  const m = buildPushMessage({ kind: 'message', actorName: 'Hoang', url: '/', lang: 'en' });
  assert.equal(m.title, 'New message from Hoang');
  assert.equal(m.body, 'Open CampConnect to read it.');
});

test('languages without push strings fall back to English', () => {
  assert.equal(buildPushMessage({ kind: 'follow', actorName: 'A', url: '/', lang: 'ko' }).title, 'A started following you');
});

test('only same-site links are allowed', () => {
  for (const url of ['https://evil.example', '//evil.example', 'javascript:alert(1)', 42]) {
    assert.equal(buildPushMessage({ kind: 'comment', actorName: 'A', url, lang: 'en' }).url, '/');
  }
});

test('unknown kinds send nothing', () => {
  assert.equal(buildPushMessage({ kind: 'hack', actorName: 'A', url: '/', lang: 'en' }), null);
});
