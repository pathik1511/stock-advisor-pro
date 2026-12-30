/**
 * Encrypts the app's data file (stock-advisor-pro-data.json). Main process only.
 *
 * Windows and Linux: Electron's safeStorage, i.e. a key the OS keeps for this user.
 *
 * macOS: a random key in a file only this user can read. Not the Keychain,
 * because macOS ties a Keychain key to the app's signature. Ours changes with
 * every build (no paid Apple certificate), so each update asked for a password
 * and the app couldn't start without it. The key sits next to the data, so this
 * protects a copied data file, not one read by other software on the same account.
 *
 * A file that can't be opened is renamed, never overwritten.
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const NAME = 'stock-advisor-pro-data';
const OS_PREFIX = 'enc:v1:';     // safeStorage
const KEY_PREFIX = 'enc:v2:';    // key file

function osBox(safeStorage) {
  return {
    prefix: OS_PREFIX,
    seal: (text) => safeStorage.encryptString(text).toString('base64'),
    open: (b64) => safeStorage.decryptString(Buffer.from(b64, 'base64')),
  };
}

/** The key in `dir`, created on first use. */
function loadKey(dir) {
  const file = path.join(dir, NAME + '.key');
  if (fs.existsSync(file)) {
    const key = fs.readFileSync(file);
    if (key.length === 32) return key;
  }
  const key = crypto.randomBytes(32);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, key, { mode: 0o600 });
  return key;
}

/** AES-256-GCM. Layout: 12-byte nonce, 16-byte tag, data. */
function keyFileBox(dir) {
  const key = loadKey(dir);
  return {
    prefix: KEY_PREFIX,
    seal(text) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
    },
    open(b64) {
      const b = Buffer.from(b64, 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
      d.setAuthTag(b.subarray(12, 28));
      return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

/** Undo safeStorage's macOS format, given the password from the Keychain. */
function openWithKeychainPassword(b64, password) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.subarray(0, 3).toString() !== 'v10') throw new Error('unknown format');
  const key = crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
  const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
  return Buffer.concat([d.update(buf.subarray(3)), d.final()]).toString('utf8');
}

/**
 * Data an older Mac version locked with the Keychain. macOS asks for a password
 * to read it, so this asks first, and again if it fails. null = start fresh.
 */
function unlockOldMacData(b64, { ask, readKeychain }) {
  for (let failed = false; ask(failed); failed = true) {
    try {
      const text = openWithKeychainPassword(b64, readKeychain());
      JSON.parse(text);
      return text;
    } catch (e) {
      console.warn('[store] could not unlock the old data:', e.message);
    }
  }
  return null;
}

/**
 * Get the file on disk ready, and return the options for electron-store.
 *   dir           userData folder
 *   ask(failed)   macOS: true = unlock the old data, false = start fresh
 *   readKeychain  macOS: returns the old Keychain password, or throws
 */
function storeOptions({ platform, dir, safeStorage, ask, readKeychain }) {
  const mac = platform === 'darwin';
  const box = mac ? keyFileBox(dir) : safeStorage.isEncryptionAvailable() ? osBox(safeStorage) : null;
  if (!box) {
    console.warn('[store] no encryption on this computer; saving as plain text.');
    return { name: NAME };
  }

  const serialize = (value) => box.prefix + box.seal(JSON.stringify(value, null, '\t'));
  const deserialize = (raw) => JSON.parse(raw.startsWith(box.prefix) ? box.open(raw.slice(box.prefix.length)) : raw);

  const file = path.join(dir, NAME + '.json');
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (raw && !raw.startsWith(box.prefix) || raw && !opens(raw, deserialize)) {
    const old = mac && raw.startsWith(OS_PREFIX) ? unlockOldMacData(raw.slice(OS_PREFIX.length), { ask, readKeychain }) : raw;
    if (old && opens(old, deserialize)) {
      fs.writeFileSync(file + '.new', serialize(deserialize(old)), { mode: 0o600 });
      fs.renameSync(file + '.new', file);
    } else {
      const aside = path.join(dir, `${NAME}.locked-${Date.now()}.json`);
      fs.renameSync(file, aside);
      console.error('[store] could not open the saved data. Kept as', aside);
    }
  }
  return { name: NAME, serialize, deserialize };
}

function opens(raw, deserialize) {
  try { return !!deserialize(raw); } catch { return false; }
}

module.exports = { NAME, storeOptions };
