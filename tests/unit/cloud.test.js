import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadApp } from '../helpers/app.js';

const CONFIG = { SUPABASE_URL: 'https://proj.supabase.co/', SUPABASE_ANON_KEY: 'anon' };
const SESSION = { access_token: 'tok', refresh_token: 'ref', expires_at: 9e9, user: { id: 'u1', email: 'sam@test.dev' } };
let env, C, server;

/** A tiny Supabase: one row of data, plus scripted auth replies. */
function fakeServer() {
  const s = { row: null, auth: [], calls: [], pushes: 0 };
  s.fetch = vi.fn(async (url, init = {}) => {
    s.calls.push(url);
    const reply = (status, body) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => body });
    if (url.includes('/rest/v1/user_data')) {
      if (s.fail) return reply(500, 'down');
      if (init.method === 'POST') { s.row = JSON.parse(init.body); s.pushes++; return reply(201, ''); }
      return reply(200, s.row ? [s.row] : []);
    }
    if (url.includes('/logout')) return reply(204, '');
    const next = s.auth.shift();
    if (next instanceof Error) throw next;
    return reply(next?.[0] ?? 200, next?.[1] ?? { access_token: 'new', refresh_token: 'r2', expires_in: 3600, user: SESSION.user });
  });
  return s;
}

beforeEach(async () => {
  vi.resetModules();
  server = fakeServer(); vi.stubGlobal('fetch', server.fetch);
  env = await loadApp({ only: ['config.js', 'cloud.js'], config: CONFIG, store: { 'cloud.session': SESSION } });
  C = window.Cloud;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const portfolio = () => env.store['portfolio:US']?.[0]?.ticker;
const edit = (ticker) => window.api.storeSet('portfolio:US', [{ ticker }]);

describe('your edits are never overwritten by an older cloud copy', () => {
  test('the reported loss: edit, close the app before it uploads, sign in again', async () => {
    server.row = { updated_at: '2026-01-01T00:00:00Z', data: { 'portfolio:US': [{ ticker: 'OLD' }] } };
    await C.autoSyncOnLogin(); expect(portfolio()).toBe('OLD');
    await edit('NEW');                                            // never uploaded
    expect(await C.autoSyncOnLogin()).toMatchObject({ direction: 'pushed' });
    expect(portfolio()).toBe('NEW'); expect(server.row.data['portfolio:US'][0].ticker).toBe('NEW');
  });
  test('a newer change from another computer is downloaded, and the old copy backed up', async () => {
    await edit('MINE'); await C.push();
    server.row = { updated_at: new Date(Date.now() + 60_000).toISOString(), data: { 'portfolio:US': [{ ticker: 'THEIRS' }] } };
    expect(await C.syncNow()).toMatchObject({ direction: 'pulled' });
    expect(portfolio()).toBe('THEIRS'); expect(env.store['cloud.backup'].data['portfolio:US'][0].ticker).toBe('MINE');
    expect(env.store['cloud.editedAt']).toBe(0);                  // downloading isn't an edit
  });
  test('a different person signing in gets their own data', async () => {
    await edit('MINE'); await C.push(); await edit('MINE2');
    env.store['cloud.session'] = { ...SESSION, user: { id: 'u2', email: 'b@test.dev' } };
    server.row = { updated_at: '2020-01-01T00:00:00Z', data: { 'portfolio:US': [{ ticker: 'HERS' }] } };
    await C.autoSyncOnLogin(); expect(portfolio()).toBe('HERS');
  });
  test('if the cloud can’t be read, nothing local is touched or uploaded', async () => {
    await edit('MINE'); server.fail = true;
    await expect(C.autoSyncOnLogin()).rejects.toThrow('Pull failed: 500'); await expect(C.push()).rejects.toThrow('Push failed: 500');
    expect(portfolio()).toBe('MINE'); expect(server.pushes).toBe(0);
  });
  test('an empty cloud receives this computer’s data', async () => {
    await edit('FIRST'); await C.autoSyncOnLogin(); expect(server.row.data['portfolio:US'][0].ticker).toBe('FIRST');
  });
  test('an edit made during an upload is still marked as waiting', async () => {
    await edit('A'); const real = server.fetch.getMockImplementation();
    server.fetch.mockImplementationOnce(async (...a) => { await new Promise((r) => setTimeout(r, 5)); await edit('B'); return real(...a); });
    await C.push(); expect(env.store['cloud.editedAt']).toBeGreaterThan(0);
  });
});

describe('automatic upload', () => {
  test('waits 5 seconds after the last edit, uploads once, and announces it', async () => {
    vi.useFakeTimers(); const synced = vi.fn(); window.addEventListener('cloud:synced', synced);
    await edit('A'); await edit('B'); await window.api.storeSet('not.synced', 1);
    expect(server.pushes).toBe(0); await vi.advanceTimersByTimeAsync(5100);
    expect(server.pushes).toBe(1); expect(synced).toHaveBeenCalledTimes(1);
  });
  test('signed out, or offline: no upload, no crash, edit stays marked', async () => {
    vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    server.fail = true; await edit('A'); await vi.advanceTimersByTimeAsync(5100); expect(env.store['cloud.editedAt']).toBeGreaterThan(0);
    delete env.store['cloud.session']; server.fail = false; await edit('B'); await vi.advanceTimersByTimeAsync(5100); expect(server.pushes).toBe(0);
  });
  test('checks every 5 minutes, uploading only when something changed', async () => {
    vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {});
    await C.startAutoSync(); await C.startAutoSync(); const FIVE = 300_000;
    await vi.advanceTimersByTimeAsync(FIVE + 10); expect(server.pushes).toBe(0);
    server.row = { updated_at: new Date(Date.now()).toISOString(), data: { 'portfolio:US': [{ ticker: 'REMOTE' }] } };
    await vi.advanceTimersByTimeAsync(FIVE); expect(portfolio()).toBe('REMOTE');
    server.fail = true; await vi.advanceTimersByTimeAsync(FIVE); server.fail = false;
    delete env.store['cloud.session']; await vi.advanceTimersByTimeAsync(FIVE); expect(server.pushes).toBe(0);
  });
  test('uploads a waiting edit when the window closes', async () => {
    vi.useFakeTimers(); await C.startAutoSync(); await edit('LAST');
    window.dispatchEvent(new Event('beforeunload')); await vi.advanceTimersByTimeAsync(50); expect(server.pushes).toBe(1);
    server.fail = true; await edit('X'); window.dispatchEvent(new Event('beforeunload')); await vi.advanceTimersByTimeAsync(50);
  });
});

describe('accounts', () => {
  test('built-in credentials win over saved ones', async () => {
    expect(await C.getCredentials()).toMatchObject({ baked: true }); expect(await C.isConfigured()).toBe(true);
    window.APP_CONFIG = {}; expect(await C.isConfigured()).toBe(false); await C.setCredentials(' https://x.co ', ' k ');
    expect(await C.getCredentials()).toEqual({ url: 'https://x.co', anonKey: 'k', baked: false }); window.APP_CONFIG = CONFIG;
  });
  test('sign in, sign up, reset password, sign out', async () => {
    expect((await C.signIn('a@b.c', 'pw')).user.id).toBe('u1'); expect(await C.getUserEmail()).toBe('sam@test.dev');
    expect((await C.signUp('a@b.c', 'pw')).needsConfirm).toBe(false);
    server.auth.push([200, { user: { id: 'z' } }]); expect((await C.signUp('a@b.c', 'pw')).needsConfirm).toBe(true);
    server.auth.push([200, {}]); await expect(C.signIn('a', 'b')).rejects.toThrow('No access_token');
    server.auth.push([200, {}]); expect(await C.resetPassword(' a@b.c ')).toEqual({ ok: true }); await expect(C.resetPassword('nope')).rejects.toThrow('email');
    await C.signOut(); expect(await C.getSession()).toBeNull(); expect(await C.getUserEmail()).toBeNull();
    server.fetch.mockRejectedValueOnce(new Error('offline')); env.store['cloud.session'] = SESSION; expect(await C.signOut()).toBe(true);
  });
  test('an expired session renews itself, or counts as signed out', async () => {
    env.store['cloud.session'] = { ...SESSION, expires_at: 1 }; expect((await C.getSession()).access_token).toBe('new');
    env.store['cloud.session'] = { ...SESSION, expires_at: 1, refresh_token: '' }; expect(await C.getSession()).toBeNull();
    env.store['cloud.session'] = { ...SESSION, expires_at: 1 }; server.auth.push([200, {}]); expect(await C.getSession()).toBeNull();
  });
  test('sync needs a sign-in', async () => {
    delete env.store['cloud.session'];
    for (const f of [C.pull, C.push, C.syncNow]) await expect(f()).rejects.toThrow('Not signed in');
  });
  test('waits for a waking server, then gives a clear message', async () => {
    vi.useFakeTimers(); const onRetry = vi.fn();
    server.auth.push([503, ''], [502, '']); const p = C.signIn('a@b.c', 'x', onRetry); await vi.advanceTimersByTimeAsync(13_000);
    expect((await p).access_token).toBe('new'); expect(onRetry).toHaveBeenCalledTimes(2);
    server.auth.push(...Array(5).fill([504, ''])); const q = C.signIn('a@b.c', 'x').catch((e) => e.message); await vi.advanceTimersByTimeAsync(60_000);
    expect(await q).toMatch(/waking up/);
  });
  test('explains errors in words', async () => {
    server.auth.push([400, { error_description: 'Invalid login' }]); await expect(C.signIn('a', 'b')).rejects.toThrow('Invalid login');
    server.auth.push([500, 'boom']); await expect(C.signIn('a', 'b')).rejects.toThrow('boom');
    server.auth.push(new TypeError('fetch')); await expect(C.signIn('a', 'b')).rejects.toThrow(/Can't reach/);
    window.APP_CONFIG = {}; await expect(C.signIn('a', 'b')).rejects.toThrow('not configured'); window.APP_CONFIG = CONFIG;
  });
});
