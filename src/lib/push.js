// Browser side of push notifications: turn them on/off for this device.
import { VAPID_PUBLIC_KEY } from './pushMessage.js';

export function pushSupported() {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator &&
    'PushManager' in window && 'Notification' in window;
}

// iPhone/iPad only allow push for an app added to the Home Screen.
export function needsHomeScreen() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  return ios && !standalone;
}

function keyBytes(base64url) {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function registration() {
  // The service worker is only registered in production builds (see main.jsx).
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('Service worker is not ready.');
  return reg;
}

async function save(supabase, sub, lang) {
  const json = sub.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: json.endpoint, p_p256dh: json.keys.p256dh, p_auth: json.keys.auth, p_lang: lang,
  });
  if (error) throw error;
}

// 'unsupported' | 'blocked' | 'on' | 'off'
export async function pushState() {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

// Must run from a button click (browsers ask permission only after a tap).
export async function enablePush(supabase, lang) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription() ||
    await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
  await save(supabase, sub, lang);
  return 'on';
}

export async function disablePush(supabase) {
  const reg = pushSupported() && await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (!sub) return 'off';
  await supabase.rpc('delete_push_subscription', { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
  return 'off';
}

// On each visit: keep the saved subscription (and its language) up to date.
export async function refreshPush(supabase, lang) {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (sub) await save(supabase, sub, lang);
}
