/** The encrypted data file: it must open after every update, and never be overwritten when it can't be read. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import local from '../../src/main/local-store.js';

const DATA = { 'portfolio:US': [{ ticker: 'AAPL', shares: 3 }], note: 'café ✓' };
let dir, file;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sap-')); file = path.join(dir, local.NAME + '.json'); for (const m of ['warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {}); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Stand-in for Windows: a key that belongs to one user. */
const windows = (user = 'me', on = true) => ({
  isEncryptionAvailable: () => on,
  encryptString: (s) => Buffer.from(user + '|' + s),
  decryptString: (b) => { const [u, ...rest] = b.toString().split('|'); if (u !== user) throw new Error('wrong user'); return rest.join('|'); },
});
/** What Electron's safeStorage writes on a Mac (AES-128-CBC, key from the Keychain password). */
const oldMac = (value, password) => { const c = crypto.createCipheriv('aes-128-cbc', crypto.pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1'), Buffer.alloc(16, ' ')); return 'enc:v1:' + Buffer.concat([Buffer.from('v10'), c.update(JSON.stringify(value)), c.final()]).toString('base64'); };
const no = () => { throw new Error('must not be used'); };
const mac = (o = {}) => local.storeOptions({ platform: 'darwin', dir, safeStorage: { isEncryptionAvailable: no }, ask: no, readKeychain: no, ...o });
const win = (s = windows()) => local.storeOptions({ platform: 'win32', dir, safeStorage: s, ask: no, readKeychain: no });
const read = (opts) => opts.deserialize(fs.readFileSync(file, 'utf8'));
const kept = () => fs.readdirSync(dir).filter((f) => f.includes('.locked-'));

test('Mac: saves and reopens without the Keychain, and the file is not readable text', () => {
  const o = mac(); fs.writeFileSync(file, o.serialize(DATA)); expect(fs.readFileSync(file, 'utf8')).toMatch(/^enc:v2:/); expect(fs.readFileSync(file, 'utf8')).not.toContain('AAPL');
  expect(read(mac())).toEqual(DATA); expect(kept()).toEqual([]); if (process.platform !== 'win32') expect(fs.statSync(path.join(dir, local.NAME + '.key')).mode & 0o777).toBe(0o600);
});
test('Mac: old data is unlocked once, after asking, and never asks again', () => {
  fs.writeFileSync(file, oldMac(DATA, 'secret')); const ask = vi.fn(() => true);
  const readKeychain = vi.fn().mockImplementationOnce(() => { throw new Error('denied'); }).mockReturnValueOnce('wrong').mockReturnValue('secret');
  expect(read(mac({ ask, readKeychain }))).toEqual(DATA); expect(ask.mock.calls).toEqual([[false], [true], [true]]); expect(read(mac())).toEqual(DATA); expect(kept()).toEqual([]);
});
test('Mac: starting fresh keeps the old file untouched', () => {
  const before = oldMac(DATA, 'secret'); fs.writeFileSync(file, before); mac({ ask: () => false }); expect(fs.existsSync(file)).toBe(false); expect(kept()).toHaveLength(1); expect(fs.readFileSync(path.join(dir, kept()[0]), 'utf8')).toBe(before);
});
test('Mac: an unknown old format counts as a failed unlock', () => {
  fs.writeFileSync(file, 'enc:v1:' + Buffer.from('v99junk').toString('base64')); const ask = vi.fn().mockReturnValueOnce(true).mockReturnValue(false); mac({ ask, readKeychain: () => 'x' }); expect(ask).toHaveBeenLastCalledWith(true); expect(kept()).toHaveLength(1);
});
test('Mac: a lost or damaged key keeps the data file aside', () => {
  fs.writeFileSync(file, mac().serialize(DATA)); fs.writeFileSync(path.join(dir, local.NAME + '.key'), 'short'); mac(); expect(kept()).toHaveLength(1); expect(fs.existsSync(file)).toBe(false);
});
test('Windows: files from earlier versions open unchanged', () => {
  const before = 'enc:v1:' + windows().encryptString(JSON.stringify(DATA)).toString('base64'); fs.writeFileSync(file, before); const o = win(); expect(read(o)).toEqual(DATA); expect(fs.readFileSync(file, 'utf8')).toBe(before); expect(o.deserialize(o.serialize(DATA))).toEqual(DATA); expect(fs.readdirSync(dir)).toEqual([local.NAME + '.json']);
});
test('Windows: data that can’t be decrypted is kept, not overwritten', () => {
  const before = win(windows('someone else')).serialize(DATA); fs.writeFileSync(file, before); win(); expect(fs.readFileSync(path.join(dir, kept()[0]), 'utf8')).toBe(before);
});
test('plain text from the first versions is encrypted; a damaged file is kept', () => {
  fs.writeFileSync(file, JSON.stringify(DATA)); const o = win(); expect(fs.readFileSync(file, 'utf8')).toMatch(/^enc:v1:/); expect(read(o)).toEqual(DATA); fs.writeFileSync(file, '{"cut off'); win(); expect(kept()).toHaveLength(1);
});
test('no encryption available: plain text, and an existing file is left alone', () => { fs.writeFileSync(file, 'enc:v1:abc'); expect(win(windows('me', false))).toEqual({ name: local.NAME }); expect(fs.readFileSync(file, 'utf8')).toBe('enc:v1:abc'); });
test('works with the real electron-store engine', async () => {
  const { default: Conf } = await import('conf'); const make = () => { const { name, ...o } = mac(); return new Conf({ cwd: dir, configName: name, projectName: 'x', ...o }); };
  const s = make(); expect(s.get('a', 1)).toBe(1); s.set('cloud.session', { t: 1 }); expect(make().get('cloud.session')).toEqual({ t: 1 }); expect(kept()).toEqual([]);
});
