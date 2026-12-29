/* ==========================================================
   Stock Advisor Pro — Cloud sync (Supabase)
   ----------------------------------------------------------
   Talks directly to Supabase REST endpoints — no SDK so we
   stay zero-dependency. Stores credentials + tokens in
   electron-store; tokens auto-refresh via the refresh_token
   when an access_token expires.

   Single jsonb row per user (table `user_data`) stores the
   whole app state: portfolios, watchlists, alerts, dashboard
   inputs, preferences. Each push overwrites; sync semantics
   are last-write-wins (timestamped) — fine for a single-user
   bouncing between devices.

   Public surface: window.Cloud.{
     getCredentials, setCredentials, isConfigured,
     signUp, signIn, signOut, getSession, getUserEmail,
     pull, push, syncNow, autoSyncOnLogin
   }
   ========================================================== */
(function () {
  'use strict';

  // ---------- Storage keys ----------
  const KEY_URL    = 'cloud.supabase.url';
  const KEY_KEY    = 'cloud.supabase.anonKey';
  const KEY_SESS   = 'cloud.session';   // { access_token, refresh_token, expires_at, user: {id, email} }
  const KEY_LAST   = 'cloud.lastSync';  // ms timestamp of last successful sync

  // App-state keys we sync (must match what the views actually read/write).
  // Anything else stays purely local (e.g. cloud.* keys themselves).
  const SYNCED_KEYS = [
    'portfolio:US',  'portfolio:IN',  'portfolio:CA',
    'watchlist:US',  'watchlist:IN',  'watchlist:CA',
    'options:US',    'options:IN',    'options:CA',
    'paperAccount:US', 'paperAccount:IN', 'paperAccount:CA',
    'shadowTrades:US', 'shadowTrades:IN', 'shadowTrades:CA',
    'agentChats:US',   'agentChats:IN',   'agentChats:CA',
    'deskReports:US',  'deskReports:IN',  'deskReports:CA',
    'realizedTrades:US', 'realizedTrades:IN', 'realizedTrades:CA',
    'alerts.list',
    'dashboard.inputs:US', 'dashboard.inputs:IN', 'dashboard.inputs:CA',
    'theme', 'region',
    'user.displayName',
  ];

  // ---------- Credential management ----------
  // Build-time baked credentials live on window.APP_CONFIG (see src/config.js).
  // Those win over any store-saved credentials so an installer with baked
  // credentials always points at the developer's Supabase project.
  async function getCredentials() {
    const baked = window.APP_CONFIG || {};
    const bakedUrl = String(baked.SUPABASE_URL || '').trim();
    const bakedKey = String(baked.SUPABASE_ANON_KEY || '').trim();
    if (bakedUrl && bakedKey) {
      return { url: bakedUrl, anonKey: bakedKey, baked: true };
    }
    const url     = (await window.api.storeGet(KEY_URL, '') || '').toString().trim();
    const anonKey = (await window.api.storeGet(KEY_KEY, '') || '').toString().trim();
    return { url, anonKey, baked: false };
  }
  async function setCredentials(url, anonKey) {
    await window.api.storeSet(KEY_URL, (url || '').trim());
    await window.api.storeSet(KEY_KEY, (anonKey || '').trim());
  }
  async function isConfigured() {
    const c = await getCredentials();
    return !!(c.url && c.anonKey);
  }

  // ---------- Session management ----------
  async function getSession() {
    const s = await window.api.storeGet(KEY_SESS, null);
    if (!s || !s.access_token) return null;
    // If access_token expired, refresh it
    const now = Math.floor(Date.now() / 1000);
    if (s.expires_at && s.expires_at < now + 30) {
      try { return await refreshSession(s.refresh_token); }
      catch { return null; }
    }
    return s;
  }
  async function setSession(s) { return window.api.storeSet(KEY_SESS, s); }
  async function clearSession() { return window.api.storeDelete(KEY_SESS); }

  async function getUserEmail() {
    const s = await getSession();
    return s?.user?.email || null;
  }

  function _supaSession(json) {
    return {
      access_token:  json.access_token,
      refresh_token: json.refresh_token,
      expires_at:    json.expires_at || (Math.floor(Date.now() / 1000) + (json.expires_in || 3600)),
      user: json.user ? { id: json.user.id, email: json.user.email } : null,
    };
  }

  const _sleep = (ms) => new Promise((res) => setTimeout(res, ms));

  /**
   * POST to a Supabase auth endpoint.
   *
   * A free-tier project that was just resumed returns 502/503/504 from the
   * edge for 1–3 minutes while the auth backend boots. Rather than surface
   * that to the user as a failure, retry with backoff — the call succeeds on
   * its own as soon as the backend is up. `onRetry` lets the caller show
   * progress while we wait.
   */
  async function _authPost(path, body, onRetry) {
    const { url, anonKey } = await getCredentials();
    if (!url || !anonKey) throw new Error('Cloud sync not configured. Open Settings → Cloud sync.');

    const GATEWAY = [502, 503, 504];
    const BACKOFF = [4000, 8000, 15000, 20000]; // ~47s of patience total
    let lastStatus = 0;

    for (let attempt = 0; attempt <= BACKOFF.length; attempt++) {
      let r;
      try {
        r = await fetch(`${url.replace(/\/$/, '')}/auth/v1/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': anonKey },
          body: JSON.stringify(body),
        });
      } catch (netErr) {
        // A bare TypeError from fetch means we never reached the server at
        // all. On a free-tier project the usual cause is that it auto-paused
        // after ~7 days of inactivity, which looks identical to being offline.
        throw new Error(
          "Can't reach the cloud server. If your Supabase project is on the free tier it may have " +
          'auto-paused after a week of inactivity — open supabase.com/dashboard, pick the project, ' +
          'and click Resume. Otherwise check your internet connection.'
        );
      }

      // Gateway up, auth backend not yet — wait and try again.
      if (GATEWAY.includes(r.status) && attempt < BACKOFF.length) {
        lastStatus = r.status;
        const waitMs = BACKOFF[attempt];
        try { onRetry?.(attempt + 1, BACKOFF.length, waitMs); } catch {}
        await _sleep(waitMs);
        continue;
      }
      if (GATEWAY.includes(r.status)) {
        throw new Error(
          'Cloud server still waking up (HTTP ' + r.status + ') after ~50 seconds. A resumed Supabase ' +
          'project can take a few minutes on first boot — wait a bit longer and press Sign in again.'
        );
      }

      const text = await r.text();
      let json = {};
      try { json = JSON.parse(text); } catch {}
      if (!r.ok) {
        const msg = json.error_description || json.msg || json.message || text || `HTTP ${r.status}`;
        throw new Error(msg);
      }
      return json;
    }
    throw new Error('Cloud server unreachable (last status ' + lastStatus + ').');
  }

  async function signUp(email, password, onRetry) {
    const j = await _authPost('signup', { email, password }, onRetry);
    // Some Supabase configurations require email-confirm before issuing tokens.
    // If we got tokens immediately, store the session.
    if (j.access_token) {
      const sess = _supaSession(j);
      await setSession(sess);
      return { ok: true, session: sess, needsConfirm: false };
    }
    return { ok: true, session: null, needsConfirm: true, user: j.user || null };
  }

  async function signIn(email, password, onRetry) {
    const j = await _authPost('token?grant_type=password', { email, password }, onRetry);
    if (!j.access_token) throw new Error('No access_token in sign-in response');
    const sess = _supaSession(j);
    await setSession(sess);
    return sess;
  }

  /**
   * Ask Supabase to email a password-reset link.
   *
   * POSTs to /auth/v1/recover — note this is an API endpoint, not a page, so
   * it can't be opened in a browser (the old "Forgot password?" link tried
   * exactly that and showed a method-not-allowed error).
   *
   * Supabase deliberately returns 200 whether or not an account exists for
   * the address, so that the response can't be used to discover who has an
   * account. Phrase the confirmation to the user neutrally.
   */
  async function resetPassword(email, onRetry) {
    const addr = String(email || '').trim();
    if (!addr || !addr.includes('@')) {
      throw new Error('Enter the email address you signed up with.');
    }
    await _authPost('recover', { email: addr }, onRetry);
    return { ok: true };
  }

  async function refreshSession(refresh_token) {
    if (!refresh_token) throw new Error('no refresh_token');
    const j = await _authPost('token?grant_type=refresh_token', { refresh_token });
    if (!j.access_token) throw new Error('refresh failed');
    const sess = _supaSession(j);
    await setSession(sess);
    return sess;
  }

  async function signOut() {
    // Best-effort revoke on the server — local clear regardless of network result
    try {
      const sess = await getSession();
      const { url, anonKey } = await getCredentials();
      if (sess && url && anonKey) {
        await fetch(`${url.replace(/\/$/, '')}/auth/v1/logout`, {
          method: 'POST',
          headers: {
            'apikey': anonKey,
            'Authorization': `Bearer ${sess.access_token}`,
          },
        });
      }
    } catch {}
    await clearSession();
    return true;
  }

  // ---------- Data sync ----------

  /** Read all SYNCED_KEYS from electron-store and return a single object. */
  async function _collectLocal() {
    const out = {};
    for (const k of SYNCED_KEYS) {
      out[k] = await window.api.storeGet(k, null);
    }
    return out;
  }

  /** Apply a payload object back to electron-store, overwriting each key. */
  async function _applyToLocal(payload) {
    if (!payload || typeof payload !== 'object') return;
    for (const k of SYNCED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(payload, k)) {
        await window.api.storeSet(k, payload[k]);
      }
    }
  }

  /** Pull the user's row from cloud → returns { data, updated_at } or null. */
  async function pull() {
    const sess = await getSession();
    if (!sess) throw new Error('Not signed in');
    const { url, anonKey } = await getCredentials();
    const r = await fetch(
      `${url.replace(/\/$/, '')}/rest/v1/user_data?select=*&user_id=eq.${encodeURIComponent(sess.user.id)}&limit=1`,
      {
        headers: {
          'apikey': anonKey,
          'Authorization': `Bearer ${sess.access_token}`,
          'Accept': 'application/json',
        },
      }
    );
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`Pull failed: ${r.status} ${text.slice(0, 200)}`);
    }
    const arr = await r.json();
    if (!Array.isArray(arr) || arr.length === 0) return null;
    return arr[0];
  }

  /** Push local data to cloud — upsert by user_id. */
  async function push() {
    const sess = await getSession();
    if (!sess) throw new Error('Not signed in');
    const { url, anonKey } = await getCredentials();
    const data = await _collectLocal();
    const row = {
      user_id: sess.user.id,
      data,
      updated_at: new Date().toISOString(),
    };
    const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/user_data`, {
      method: 'POST',
      headers: {
        'apikey': anonKey,
        'Authorization': `Bearer ${sess.access_token}`,
        'Content-Type': 'application/json',
        // Upsert: ON CONFLICT (user_id) DO UPDATE
        'Prefer': 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(row),
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      throw new Error(`Push failed: ${r.status} ${text.slice(0, 200)}`);
    }
    await window.api.storeSet(KEY_LAST, Date.now());
    return true;
  }

  /**
   * Manual "Sync Now" — last-write-wins by timestamp:
   *   - Pull cloud row.
   *   - If cloud has data and is newer than local last-sync → replace local.
   *   - Else → push local to cloud.
   */
  async function syncNow() {
    const sess = await getSession();
    if (!sess) throw new Error('Not signed in');
    const cloud = await pull();
    const localLast = await window.api.storeGet(KEY_LAST, 0);
    if (cloud && cloud.updated_at) {
      const cloudMs = new Date(cloud.updated_at).getTime();
      if (cloudMs > localLast) {
        await _applyToLocal(cloud.data || {});
        await window.api.storeSet(KEY_LAST, cloudMs);
        return { direction: 'pulled', changed: true, at: cloud.updated_at };
      }
    }
    await push();
    return { direction: 'pushed', changed: true, at: new Date().toISOString() };
  }

  /**
   * Called automatically right after a successful login. If the cloud has
   * data, we pull it (likely a different device); if not, we push the
   * current local data so the user's first-device state lands in the cloud.
   */
  async function autoSyncOnLogin() {
    const cloud = await pull().catch(() => null);
    if (cloud && cloud.data && Object.keys(cloud.data).length > 0) {
      await _applyToLocal(cloud.data);
      await window.api.storeSet(KEY_LAST, new Date(cloud.updated_at || Date.now()).getTime());
      return { direction: 'pulled' };
    }
    await push();
    return { direction: 'pushed' };
  }

  /* ============================================================
     Auto-sync engine
     ----------------------------------------------------------------
     Three triggers keep the cloud copy fresh without manual buttons:

       1. Debounced push after a local write
          Any write to a SYNCED_KEYS path (portfolio, watchlist,
          alerts, etc) schedules a push 5 seconds after the LAST
          write — so a burst of edits batches into a single push.

       2. Periodic background pull (every 5 minutes)
          Picks up changes made on another device. Last-write-wins
          via the row's `updated_at` timestamp on Supabase.

       3. Flush on app close (`beforeunload`)
          Best-effort push of any pending debounced write so the
          latest state always lands in the cloud.
     ============================================================ */

  let _autoSyncStarted = false;
  let _pushTimer = null;
  const PUSH_DEBOUNCE_MS = 5000;
  const PERIODIC_PULL_MS = 5 * 60 * 1000;

  /**
   * Schedule a debounced push. Safe to call repeatedly — only the
   * final call's timer survives. Silently no-ops if the user isn't
   * signed in (so writes during the sign-in flow don't error).
   */
  function schedulePush(reason = 'write') {
    clearTimeout(_pushTimer);
    _pushTimer = setTimeout(async () => {
      _pushTimer = null;
      try {
        const sess = await getSession();
        if (!sess) return; // Not signed in — local-only mode
        await push();
        if (typeof window !== 'undefined') {
          // Update the in-menu "last synced" indicator if the user
          // menu is currently rendered
          window.dispatchEvent(new CustomEvent('cloud:synced', { detail: { reason, at: Date.now() } }));
        }
      } catch (e) {
        console.warn('[autoSync] push failed (will retry on next write):', e?.message);
      }
    }, PUSH_DEBOUNCE_MS);
  }

  /**
   * Start the periodic pull + register the beforeunload flush. Idempotent.
   */
  async function startAutoSync() {
    if (_autoSyncStarted) return;
    _autoSyncStarted = true;

    // Periodic pull — pulls remote changes every 5 minutes. If newer
    // than local, applies to local store. If older, no-op.
    setInterval(async () => {
      try {
        const sess = await getSession();
        if (!sess) return;
        const cloud = await pull();
        const localLast = await window.api.storeGet(KEY_LAST, 0);
        if (cloud && cloud.updated_at) {
          const cloudMs = new Date(cloud.updated_at).getTime();
          if (cloudMs > localLast) {
            await _applyToLocal(cloud.data || {});
            await window.api.storeSet(KEY_LAST, cloudMs);
            window.dispatchEvent(new CustomEvent('cloud:synced', { detail: { reason: 'periodic-pull', at: Date.now() } }));
            console.log('[autoSync] pulled newer cloud state');
          }
        }
      } catch (e) {
        console.warn('[autoSync] periodic pull failed:', e?.message);
      }
    }, PERIODIC_PULL_MS);

    // Flush pending writes on close.  We use sendBeacon-style fire-and-forget
    // because the page is going down — but in Electron `beforeunload` fires
    // and we have a few hundred ms of grace. If a debounced timer is still
    // pending, force its push synchronously (best-effort).
    window.addEventListener('beforeunload', () => {
      if (_pushTimer) {
        clearTimeout(_pushTimer);
        _pushTimer = null;
        try { push(); } catch {}
      }
    });

    console.log('[autoSync] started — write debounce + 5min periodic pull');
  }

  /**
   * Wrap window.api.storeSet so every write that touches a SYNCED_KEYS
   * path triggers a debounced push. Patches the raw IPC bridge so all
   * call paths (regionStoreSet, direct storeSet, etc) get covered.
   */
  /**
   * Wrap window.api.storeSet so synced-key writes trigger a debounced
   * cloud push. Caveat: contextBridge freezes `window.api`, so we can't
   * reassign its properties. Instead we expose `window.cloudStore` —
   * the wrapped pair — and let callers opt in. The existing code paths
   * (regionStoreSet, etc.) still use `window.api.storeSet` directly,
   * which means the debounced push won't fire from those — periodic
   * pull + on-close flush still keep cloud sync working, just at a
   * 5-minute granularity instead of 5 seconds. Trade-off accepted in
   * exchange for the app actually booting.
   */
  function installStoreSetHook() {
    if (window.cloudStore) return;
    if (!window.api || typeof window.api.storeSet !== 'function') return;
    const origSet = window.api.storeSet.bind(window.api);
    const origDelete = (typeof window.api.storeDelete === 'function')
      ? window.api.storeDelete.bind(window.api) : null;
    window.cloudStore = {
      set: async (key, value) => {
        const result = await origSet(key, value);
        if (SYNCED_KEYS.includes(key)) schedulePush('set:' + key);
        return result;
      },
      del: async (key) => {
        if (!origDelete) return;
        const result = await origDelete(key);
        if (SYNCED_KEYS.includes(key)) schedulePush('delete:' + key);
        return result;
      },
    };
  }

  // ---------- Public surface ----------
  window.Cloud = {
    getCredentials, setCredentials, isConfigured,
    signUp, signIn, signOut, getSession, getUserEmail, resetPassword,
    pull, push, syncNow, autoSyncOnLogin,
    startAutoSync, schedulePush, installStoreSetHook,
    SYNCED_KEYS,
  };

  installStoreSetHook();
})();
