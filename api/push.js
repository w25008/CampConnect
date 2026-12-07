// Vercel function: sends push notifications. Called only by the database
// (supabase/migrations/0026_push_notifications.sql) with a shared secret.
//
// Vercel environment variables (Project → Settings → Environment Variables):
//   VAPID_PRIVATE_KEY    private half of the VAPID key pair
//   PUSH_WEBHOOK_SECRET  same value as the 'push_webhook_secret' in Supabase Vault
import { timingSafeEqual } from 'node:crypto';
import webpush from 'web-push';
import { buildPushMessage, VAPID_PUBLIC_KEY } from '../src/lib/pushMessage.js';

function sameSecret(given, expected) {
  if (typeof given !== 'string' || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { VAPID_PRIVATE_KEY, PUSH_WEBHOOK_SECRET } = process.env;
  if (!VAPID_PRIVATE_KEY || !PUSH_WEBHOOK_SECRET) return res.status(500).json({ error: 'Push is not configured' });
  if (!sameSecret(req.headers['x-push-secret'], PUSH_WEBHOOK_SECRET)) return res.status(401).json({ error: 'Unauthorized' });

  const { kind, actor_name: actorName, url, subscriptions } = req.body || {};
  if (!Array.isArray(subscriptions) || subscriptions.length === 0) return res.status(200).json({ sent: 0 });

  webpush.setVapidDetails('mailto:campconnect@osfl.ac.jp', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  const results = await Promise.allSettled(subscriptions.slice(0, 20).map(sub => {
    const message = buildPushMessage({ kind, actorName, url, lang: sub.lang });
    if (!message) return Promise.resolve();
    return webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(message),
      { TTL: 60 * 60 * 24, urgency: kind === 'message' ? 'high' : 'normal' });
  }));
  const sent = results.filter(r => r.status === 'fulfilled').length;
  return res.status(200).json({ sent, failed: results.length - sent });
}
