import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatIdentity, clearLocalChatIdentity, hasUnsavedRecoveryCode } from './e2ee.js';
import { wrapPrivateKey, unwrapPrivateKey } from './keyBackup.js';
import { ensureChatIdentity, registerChatIdentity, resetChatIdentity, loadChatIdentity, revealRecoveryCode, recoverChatIdentityWithPassword, refreshPasswordBackupAfterRestore, PasswordBackupError } from './chatApi.js';

// e2ee.js persists the local chat key in IndexedDB, which Node does not
// have. Install a minimal in-memory stand-in before any chatApi call (the
// import above only defines functions; nothing touches IndexedDB yet).
function installFakeIndexedDB() {
  const databases = new Map();
  class FakeRequest {
    constructor() {
      this.result = undefined; this.error = null;
      this.onsuccess = null; this.onerror = null; this.onupgradeneeded = null;
    }
    succeed(result) {
      this.result = result;
      queueMicrotask(() => { if (this.onsuccess) this.onsuccess(); });
    }
  }
  class FakeObjectStore {
    constructor(transaction, map) { this.transaction = transaction; this.map = map; }
    put(value, key) {
      const request = new FakeRequest();
      this.transaction.enqueue(() => { this.map.set(key, value); request.succeed(key); });
      return request;
    }
    get(key) {
      const request = new FakeRequest();
      this.transaction.enqueue(() => request.succeed(this.map.get(key)));
      return request;
    }
    delete(key) {
      const request = new FakeRequest();
      this.transaction.enqueue(() => {
        for (const name of [...this.map.keys()]) {
          if (key?.lower ? name >= key.lower && name <= key.upper : name === key) this.map.delete(name);
        }
        request.succeed(undefined);
      });
      return request;
    }
  }
  class FakeTransaction {
    constructor(map) {
      this.map = map; this.pending = 0; this.error = null;
      this.oncomplete = null; this.onerror = null; this.onabort = null;
    }
    objectStore() { return new FakeObjectStore(this, this.map); }
    enqueue(work) {
      this.pending += 1;
      queueMicrotask(() => {
        work();
        this.pending -= 1;
        if (this.pending === 0) queueMicrotask(() => { if (this.oncomplete) this.oncomplete(); });
      });
    }
  }
  class FakeDatabase {
    constructor() { this.stores = new Map(); }
    createObjectStore(name) { if (!this.stores.has(name)) this.stores.set(name, new Map()); }
    transaction(name) {
      if (!this.stores.has(name)) this.stores.set(name, new Map());
      return new FakeTransaction(this.stores.get(name));
    }
    close() {}
  }
  globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
  globalThis.indexedDB = {
    open(name) {
      const request = new FakeRequest();
      queueMicrotask(() => {
        let db = databases.get(name);
        const isNew = !db;
        if (isNew) { db = new FakeDatabase(); databases.set(name, db); }
        request.result = db;
        if (isNew && request.onupgradeneeded) request.onupgradeneeded();
        if (request.onsuccess) request.onsuccess();
      });
      return request;
    },
  };
}
installFakeIndexedDB();

// Minimal Supabase stand-in bound to one account (the RPCs key rows by
// auth.uid() server-side, so the fake does the same). Records RPC counts
// so tests can prove exactly one key registration happened.
function createFakeSupabase(userId) {
  const tables = {
    chat_public_keys: new Map(),
    chat_key_backups: new Map(),
    chat_password_backups: new Map(),
  };
  const calls = { register: 0, reset: 0, savePasswordBackup: 0 };
  function from(table) {
    let filterValue;
    const chain = {
      select() { return chain; },
      eq(_column, value) { filterValue = value; return chain; },
      async maybeSingle() {
        const row = tables[table].get(filterValue);
        return { data: row ? { ...row } : null, error: null };
      },
    };
    return chain;
  }
  async function rpc(name, args) {
    if (name === 'register_chat_identity' || name === 'reset_chat_identity') {
      calls[name === 'register_chat_identity' ? 'register' : 'reset'] += 1;
      tables.chat_public_keys.set(userId, { user_id: userId, public_key: args.p_public_key });
      tables.chat_key_backups.set(userId, { user_id: userId, encrypted_private_key: args.p_encrypted_private_key });
      return { error: null };
    }
    if (name === 'save_chat_password_backup') {
      calls.savePasswordBackup += 1;
      tables.chat_password_backups.set(userId, {
        user_id: userId, salt: args.p_salt, iv: args.p_iv, ciphertext: args.p_ciphertext,
        version: args.p_version, public_key_fingerprint: args.p_fingerprint,
      });
      return { error: null };
    }
    return { error: new Error(`Unexpected RPC: ${name}`) };
  }
  return { tables, calls, from, rpc };
}

// Put an existing key on the "server" for an account whose local device
// copy is gone, i.e. the account loads in 'restore' status.
async function seedRestorable(sb, userId, { withPasswordBackup = false, backupPassword = PASSWORD } = {}) {
  const created = await createChatIdentity(userId);
  sb.tables.chat_public_keys.set(userId, { user_id: userId, public_key: created.publicKey });
  sb.tables.chat_key_backups.set(userId, { user_id: userId, encrypted_private_key: created.encryptedPrivateKey });
  if (withPasswordBackup) {
    const blob = await wrapPrivateKey(created.privateJwk, userId, created.publicKey, backupPassword, created.recoveryCode);
    sb.tables.chat_password_backups.set(userId, { user_id: userId, ...blob });
  }
  return created;
}

const PASSWORD = 'school-password-42';

test('ensure creates and registers an identity for a brand-new account', async () => {
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sb = createFakeSupabase(userId);
  const identity = await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(identity.status, 'ready');
  assert.ok(identity.privateKey);
  assert.equal(sb.calls.register, 1);
  // The public key is on the server, so classmates can encrypt to a
  // student who has never opened the Messages page.
  assert.deepEqual(sb.tables.chat_public_keys.get(userId).public_key, identity.publicKey);
  // A password sign-in also saves the v2 password backup (code included).
  assert.equal(sb.calls.savePasswordBackup, 1);
  const row = sb.tables.chat_password_backups.get(userId);
  assert.equal(row.public_key_fingerprint, identity.fingerprint);
  const { recoveryCode } = await unwrapPrivateKey(row, userId, identity.publicKey, PASSWORD);
  assert.equal(recoveryCode, identity.recoveryCode);
});

test('ensure without a password still enables chat; the backup comes later', async () => {
  const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const sb = createFakeSupabase(userId);
  const identity = await ensureChatIdentity(sb, userId);
  assert.equal(identity.status, 'ready');
  assert.equal(sb.calls.register, 1);
  assert.equal(sb.calls.savePasswordBackup, 0);
});

test('concurrent ensures and the manual setup race into exactly one registration', async () => {
  const userId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const sb = createFakeSupabase(userId);
  const [a, b, manual] = await Promise.all([
    ensureChatIdentity(sb, userId, PASSWORD),
    ensureChatIdentity(sb, userId, PASSWORD),
    registerChatIdentity(sb, userId, PASSWORD),
  ]);
  assert.equal(sb.calls.register, 1);
  assert.deepEqual(a.publicKey, b.publicKey);
  assert.deepEqual(a.publicKey, manual.publicKey);
});

test('ensure is a no-op for an already-ready identity', async () => {
  const userId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const sb = createFakeSupabase(userId);
  const first = await ensureChatIdentity(sb, userId, PASSWORD);
  const second = await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(second.status, 'ready');
  assert.deepEqual(second.publicKey, first.publicKey);
  assert.equal(sb.calls.register, 1);
});

test('ensure never overwrites a restorable identity when no password is available', async () => {
  const userId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const sb = createFakeSupabase(userId);
  const created = await seedRestorable(sb, userId);
  const identity = await ensureChatIdentity(sb, userId);
  assert.equal(identity.status, 'restore');
  assert.deepEqual(identity.publicKey, created.publicKey);
  assert.equal(sb.calls.register, 0);
  assert.equal(sb.calls.reset, 0);
});

test('ensure restores a locked identity with the sign-in password', async () => {
  const userId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  const sb = createFakeSupabase(userId);
  const created = await seedRestorable(sb, userId, { withPasswordBackup: true });
  const identity = await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(identity.status, 'ready');
  assert.deepEqual(identity.publicKey, created.publicKey);
  assert.equal(sb.calls.register, 0);
});

test('ensure with the wrong password leaves the restorable identity untouched', async () => {
  const userId = '12121212-1212-4212-8212-121212121212';
  const sb = createFakeSupabase(userId);
  const created = await seedRestorable(sb, userId, { withPasswordBackup: true });
  const identity = await ensureChatIdentity(sb, userId, 'not-the-password');
  assert.equal(identity.status, 'restore');
  assert.deepEqual(identity.publicKey, created.publicKey);
  assert.equal(sb.calls.register, 0);
  assert.equal(sb.calls.reset, 0);
});

test('ensure with a password but no password backup keeps the restore state', async () => {
  const userId = '34343434-3434-4343-8434-343434343434';
  const sb = createFakeSupabase(userId);
  const created = await seedRestorable(sb, userId);
  const identity = await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(identity.status, 'restore');
  assert.deepEqual(identity.publicKey, created.publicKey);
  assert.equal(sb.calls.register, 0);
});

test('a password sign-in adds the backup missing from an email-link sign-up', async () => {
  const userId = '56565656-5656-4565-8565-565656565656';
  const sb = createFakeSupabase(userId);
  const first = await ensureChatIdentity(sb, userId);
  assert.equal(await hasUnsavedRecoveryCode(userId), true);
  await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(sb.calls.savePasswordBackup, 1);
  assert.equal(await hasUnsavedRecoveryCode(userId), false);
  // Signing out empties the browser; the password alone restores the same key.
  await clearLocalChatIdentity(userId);
  assert.equal((await loadChatIdentity(sb, userId)).status, 'restore');
  const restored = await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(restored.status, 'ready');
  assert.equal(restored.fingerprint, first.fingerprint);
});

test('a backup locked by an old password is rebuilt under the new one', async () => {
  const userId = '67676767-6767-4676-8676-676767676767';
  const sb = createFakeSupabase(userId);
  const identity = await ensureChatIdentity(sb, userId, 'old-password');
  await ensureChatIdentity(sb, userId, PASSWORD);
  const row = sb.tables.chat_password_backups.get(userId);
  const opened = await unwrapPrivateKey(row, userId, identity.publicKey, PASSWORD);
  assert.equal(opened.recoveryCode, identity.recoveryCode);
  // An unchanged password does not rewrite the backup.
  const saves = sb.calls.savePasswordBackup;
  await ensureChatIdentity(sb, userId, PASSWORD);
  assert.equal(sb.calls.savePasswordBackup, saves);
});

test('restoring with the pre-change password re-wraps the backup under the new one', async () => {
  const userId = '56565656-5656-4565-8565-565656565657';
  const sb = createFakeSupabase(userId);
  const created = await seedRestorable(sb, userId, { withPasswordBackup: true, backupPassword: 'old-password' });
  // New device after an account-password change: the new password cannot
  // open the backup yet, the previous one can — and must hand back the
  // recovery code so the caller can re-wrap under the current password.
  await assert.rejects(recoverChatIdentityWithPassword(sb, userId, PASSWORD), PasswordBackupError);
  const identity = await recoverChatIdentityWithPassword(sb, userId, 'old-password');
  assert.equal(identity.status, 'ready');
  assert.equal(identity.recoveryCode, created.recoveryCode);
  assert.equal(await refreshPasswordBackupAfterRestore(
    sb, userId, identity, PASSWORD, identity.recoveryCode), true);
  // The next device now restores with the new password; the old one is done.
  await clearLocalChatIdentity(userId);
  const restored = await recoverChatIdentityWithPassword(sb, userId, PASSWORD);
  assert.equal(restored.status, 'ready');
  assert.equal(restored.fingerprint, identity.fingerprint);
  await clearLocalChatIdentity(userId);
  await assert.rejects(recoverChatIdentityWithPassword(sb, userId, 'old-password'), PasswordBackupError);
});

test('revealing the code works when the backup has an old password', async () => {
  const userId = '78787878-7878-4787-8787-787878787878';
  const sb = createFakeSupabase(userId);
  const identity = await ensureChatIdentity(sb, userId, 'old-password');
  assert.deepEqual(await revealRecoveryCode(sb, userId, PASSWORD),
    { status: 'ok', recoveryCode: identity.recoveryCode });
  await clearLocalChatIdentity(userId);
  assert.equal((await ensureChatIdentity(sb, userId, PASSWORD)).status, 'ready');
});

test('losing a registration race keeps the key of the winning tab', async () => {
  const userId = '89898989-8989-4898-8898-898989898989';
  const sb = createFakeSupabase(userId);
  let winner;
  // The other tab registers while this tab's request is on its way. Calling the
  // fake with its own lock-free client stands in for a browser without Web Locks.
  const locks = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  try {
    const otherTab = await import('./chatApi.js?other-tab');
    const losing = { ...sb, rpc: async () => {
      winner = await otherTab.registerChatIdentity(sb, userId);
      return { error: { code: 'P0001', message: 'Chat identity already exists' } };
    } };
    const result = await registerChatIdentity(losing, userId);
    assert.equal(result.status, 'ready');
    assert.equal(result.fingerprint, winner.fingerprint);
    assert.equal(result.recoveryCode, winner.recoveryCode);
    assert.equal((await loadChatIdentity(sb, userId)).status, 'ready');
  } finally {
    if (locks) Object.defineProperty(globalThis, 'navigator', locks);
    else delete globalThis.navigator;
  }
});

test('a rejected reset keeps the working key; a lost response still recovers', async () => {
  const userId = '90909090-9090-4909-8909-909090909090';
  const sb = createFakeSupabase(userId);
  const before = await ensureChatIdentity(sb, userId);
  const rejected = { ...sb, rpc: async () => ({ error: { code: 'P0001', message: 'no' } }) };
  await assert.rejects(resetChatIdentity(rejected, userId));
  const kept = await loadChatIdentity(sb, userId);
  assert.equal(kept.status, 'ready');
  assert.equal(kept.recoveryCode, before.recoveryCode);
  // The server applies the reset but the reply never arrives.
  const dropped = { ...sb, rpc: async (...args) => { await sb.rpc(...args); return { error: { code: '', message: 'Failed to fetch' } }; } };
  await assert.rejects(resetChatIdentity(dropped, userId));
  const recovered = await loadChatIdentity(sb, userId);
  assert.equal(recovered.status, 'ready');
  assert.notEqual(recovered.fingerprint, before.fingerprint);
});
