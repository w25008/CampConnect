// Builds the text of a push notification (used by api/push.js on the server).
// Kept separate so it can be unit-tested without sending anything.
import { translate } from '../i18n.js';

// The VAPID public key is safe to publish: browsers need it to subscribe.
// Its private half lives only in Vercel (env VAPID_PRIVATE_KEY).
export const VAPID_PUBLIC_KEY = 'BGGqWtzF1O-Pbc_Jpt7Ui_lF-cxa_D87X-EuyvhZ4BAN-k8wZYrU3zyoxYVu3x95BPpodiLCN-pyafWOmpTnND4';

const KINDS = { follow: 'pushFollow', like: 'pushLike', comment: 'pushComment', message: 'pushMessage' };

// Only same-site paths: a notification must never open another website.
function safeUrl(url) {
  return typeof url === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(url) ? url : '/';
}

export function buildPushMessage({ kind, actorName, url, lang }) {
  const key = KINDS[kind];
  if (!key) return null;
  const name = String(actorName || 'CampConnect').slice(0, 60);
  return {
    title: translate(lang, key, { name }),
    body: kind === 'message' ? translate(lang, 'pushMessageBody') : '',
    url: safeUrl(url),
    // Same tag = a newer notification replaces the older one of that kind.
    tag: `campconnect-${kind}`,
  };
}
