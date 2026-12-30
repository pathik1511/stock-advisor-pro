/**
 * Settings view — manage real-time data keys and preferences.
 */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};

  async function render(root) {
    const currentKey = await window.api.finnhubGetKey();
    const status = await window.api.finnhubStatus();
    const masked = currentKey ? currentKey.slice(0, 4) + '…' + currentKey.slice(-4) : '';
    const auto = window.api.appGetAutoStart ? await window.api.appGetAutoStart() : { enabled: false, hidden: true, isPackaged: false, platform: '' };
    const displayName = await window.api.storeGet('user.displayName', '');
    const theme = await window.api.storeGet('theme', 'system');
    const region = (await window.api.storeGet('region', 'US')) || 'US';
    const newsAlertsEnabled = await window.api.storeGet('newsAlerts.enabled', false);

    root.innerHTML = `
      <section class="card" style="margin-bottom:16px">
        <h2>Market region</h2>
        <div class="sub" style="margin-bottom:16px">
          Pick the market you trade in. The whole app re-tunes — universe, currency, default tickers, news region, market hours.
        </div>
        <div class="theme-picker" style="grid-template-columns:repeat(3, 1fr);max-width:760px">
          <button class="theme-opt ${region === 'US' ? 'active' : ''}" data-region="US">
            <span style="font-size:var(--fs-3);line-height:var(--lh-3)">🇺🇸</span>
            <div><strong>United States</strong><span class="sub">NYSE · NASDAQ · USD</span></div>
          </button>
          <button class="theme-opt ${region === 'IN' ? 'active' : ''}" data-region="IN">
            <span style="font-size:var(--fs-3);line-height:var(--lh-3)">🇮🇳</span>
            <div><strong>India</strong><span class="sub">NSE · BSE · INR</span></div>
          </button>
          <button class="theme-opt ${region === 'CA' ? 'active' : ''}" data-region="CA">
            <span style="font-size:var(--fs-3);line-height:var(--lh-3)">🇨🇦</span>
            <div><strong>Canada</strong><span class="sub">TSX · TSXV · CAD</span></div>
          </button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Display scale</h2>
        <div class="sub" style="margin-bottom:16px">
          The app picks a sensible zoom level based on your screen size on first launch. Drag the slider or press <strong>Ctrl + / Ctrl &minus; / Ctrl 0</strong> any time to adjust. Useful if text feels too small on a 4K monitor or too cramped on a small laptop.
        </div>
        <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
          <button class="btn ghost" id="s-zoom-out" title="Ctrl −">−</button>
          <input type="range" id="s-zoom-slider" min="60" max="180" step="5" style="flex:1;min-width:200px;max-width:360px" />
          <button class="btn ghost" id="s-zoom-in"  title="Ctrl =">+</button>
          <span class="sub" id="s-zoom-value" style="font-family:var(--font-mono);font-size:var(--fs-2);line-height:var(--lh-2);min-width:50px;text-align:right">100%</span>
          <button class="btn ghost" id="s-zoom-reset" title="Ctrl 0">Reset</button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Appearance</h2>
        <div class="sub" style="margin-bottom:16px">Choose a theme. <strong>System</strong> matches your OS setting and switches automatically when you toggle dark mode there.</div>
        <div class="theme-picker">
          <button class="theme-opt ${theme === 'system' ? 'active' : ''}" data-theme="system">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>
            <div><strong>System</strong><span class="sub">Follow OS preference</span></div>
          </button>
          <button class="theme-opt ${theme === 'dark' ? 'active' : ''}" data-theme="dark">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:18px;height:18px"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
            <div><strong>Dark</strong><span class="sub">Always dark</span></div>
          </button>
          <button class="theme-opt ${theme === 'light' ? 'active' : ''}" data-theme="light">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"  style="width:18px;height:18px"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
            <div><strong>Light</strong><span class="sub">Always light</span></div>
          </button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Account &amp; cloud sync</h2>
        <div class="sub" style="margin-bottom:16px">
          Your account syncs your portfolio, watchlist, alerts, and settings across devices.
        </div>
        <div id="cloud-signed-block" style="display:none">
          <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:16px;background:rgba(0,208,156,0.06);border:1px solid rgba(0,208,156,0.30);border-radius:8px">
            <svg viewBox="0 0 24 24" fill="none" stroke="var(--green-2)" stroke-width="2" style="width:20px;height:20px;flex-shrink:0"><path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><path d="M22 4 12 14.1l-3-3"/></svg>
            <div style="flex:1;min-width:200px">
              <div style="font-weight:600;font-size:var(--fs-2);line-height:var(--lh-2)">Signed in as <span id="cloud-email-display">—</span></div>
              <div class="sub" id="cloud-last-sync" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:4px">never synced</div>
            </div>
            <button class="btn" id="cloud-sync-now">Sync now</button>
            <button class="btn ghost" id="cloud-signout">Sign out</button>
          </div>
          <div class="sub" id="cloud-sync-msg" style="margin-top:8px;font-size:var(--fs-1);line-height:var(--lh-1)"></div>
        </div>
        <div id="cloud-not-signed" style="display:none">
          <div class="sub" style="padding:16px;background:rgba(255,181,71,0.06);border:1px solid rgba(255,181,71,0.30);border-radius:8px;font-size:var(--fs-1);line-height:var(--lh-1)">
            You're not signed in. Local data won't sync to the cloud. Restart the app to see the sign-in screen.
          </div>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>AI summaries</h2>
        <div class="sub" style="margin-bottom:16px">
          When enabled, every news article gets a <strong>✨ AI summary</strong> button. Click it and the app fetches the full article, sends it to your AI, and shows a plain-English 4–6 bullet summary inline — no need to leave the app or read the whole piece.
          <br><br>
          <strong>Recommended: Google Gemini</strong> — free tier with no credit card (60 requests/min). Get a key at <a href="#" id="s-ai-link" style="color:var(--accent)">aistudio.google.com</a> in 2 minutes.
        </div>
        <div class="form-row" style="margin-bottom:8px">
          <div>
            <label>Provider</label>
            <select id="s-ai-provider">
              <option value="gemini">Google Gemini (free tier)</option>
              <option value="openai">OpenAI (paid)</option>
              <option value="anthropic">Anthropic Claude (paid)</option>
              <option value="bedrock">Amazon Bedrock (Claude on AWS)</option>
              <option value="grok">xAI Grok (paid)</option>
            </select>
          </div>
          <div>
            <label>Model (optional)</label>
            <input id="s-ai-model" type="text" placeholder="auto-pick if blank" style="font-family:var(--font-mono)" />
          </div>
        </div>
        <div id="s-bedrock-region-wrap" style="display:none;margin-bottom:8px">
          <label>AWS Region</label>
          <select id="s-bedrock-region" style="max-width:280px">
            <option value="us-east-1">us-east-1 (N. Virginia)</option>
            <option value="us-west-2">us-west-2 (Oregon)</option>
            <option value="eu-central-1">eu-central-1 (Frankfurt)</option>
            <option value="ap-south-1">ap-south-1 (Mumbai)</option>
            <option value="ap-northeast-1">ap-northeast-1 (Tokyo)</option>
          </select>
          <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:4px">
            Endpoint used: <code>bedrock-runtime.&lt;region&gt;.amazonaws.com</code>. Default model
            <code>anthropic.claude-3-5-haiku-20241022-v1:0</code>. Use a Bedrock <em>API key</em>
            (Bearer token) from AWS console — SigV4 signing is not required.
          </div>
        </div>
        <label>API key</label>
        <input id="s-ai-key" type="text" placeholder="paste your API key (AIza... / sk-... / sk-ant-... / ABSK...)" style="font-family:var(--font-mono);max-width:640px" />
        <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="s-ai-save">Save</button>
          <span class="sub" id="s-ai-status" style="align-self:center;font-size:var(--fs-1);line-height:var(--lh-1)"></span>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Brand logos</h2>
        <div class="sub" style="margin-bottom:16px">
          By default we pull ticker logos from a couple of free image services. Coverage is decent for major US stocks but spotty for ETFs, Indian stocks, and small caps — those fall back to a colored letter circle.
          <br><br>
          For <strong>full coverage of every ticker</strong> (including NSE/BSE), get a free <a href="#" id="s-logodev-link" style="color:var(--accent)">Logo.dev API token</a> — 10,000 logo loads/month free, no credit card. Paste it below.
        </div>
        <label>Logo.dev API token (optional)</label>
        <input id="s-logodev" type="text" placeholder="pk_..." value="${(await window.api.storeGet('logodev.token','')).replace(/"/g,'&quot;')}" style="font-family:var(--font-mono);max-width:520px" />
        <div style="margin-top:16px"><button class="btn" id="s-logodev-save">Save token</button></div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Updates</h2>
        <div class="sub" style="margin-bottom:16px">
          The app checks for new versions automatically every 4 hours and downloads them in the background. When an update is ready, you'll get a Windows notification and can restart to install.
        </div>
        <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
          <div style="flex:1;min-width:200px">
            <div style="font-size:var(--fs-2);line-height:var(--lh-2);font-weight:600">Current version: <span id="upd-current">—</span></div>
            <div class="sub" id="upd-status" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:4px">checking…</div>
            <div class="sub" id="upd-progress" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:4px;display:none"></div>
          </div>
          <button class="btn" id="upd-install" style="display:none">Restart &amp; install update</button>
          <button class="btn ghost" id="upd-check">Check for updates</button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Diagnostics</h2>
        <div class="sub" style="margin-bottom:16px">
          If something looks off (e.g. a holding you added isn't showing up), click below to see exactly what's stored.
          Press <strong>F12</strong> any time to open DevTools.
        </div>
        <button class="btn ghost" id="s-diag-storage">Show storage state</button>
        <pre id="s-diag-out" style="display:none;margin-top:16px;padding:16px;background:rgba(0,0,0,.3);border:1px solid var(--border-soft);border-radius:8px;font-family:var(--font-mono);font-size:var(--fs-1);line-height:var(--lh-1);max-height:360px;overflow:auto;white-space:pre-wrap;color:var(--text-2)"></pre>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Personalize</h2>
        <div class="sub" style="margin-bottom:16px">Your display name shows up in the Dashboard greeting.</div>
        <label>Your name</label>
        <input id="s-name" type="text" placeholder="Jay" value="${(displayName || '').replace(/"/g, '&quot;')}" style="max-width:340px" />
        <div style="margin-top:16px"><button class="btn" id="s-name-save">Save name</button></div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>News alerts</h2>
        <div class="sub" style="margin-bottom:16px">
          Surface major headlines for stocks in your portfolio — earnings, M&amp;A, downgrades, FDA approvals,
          dividend changes, layoffs. Runs every 30 minutes in the background, even when the app is in the tray.
          Articles older than 12 hours are skipped. Each headline is alerted only once.
        </div>
        <label style="display:flex;align-items:center;gap:16px;cursor:pointer">
          <input type="checkbox" id="s-news-alerts" ${newsAlertsEnabled ? 'checked' : ''} />
          <div>
            <div style="font-weight:600">Alert me to major portfolio news</div>
            <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">Desktop notification + entry on the Alerts tab whenever something material breaks.</div>
          </div>
        </label>
        <div style="margin-top:16px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn ghost" id="s-news-check">Check for major news now</button>
          <button class="btn secondary" id="s-news-clear">Clear all news alerts</button>
          <span class="sub" id="s-news-msg" style="font-size:var(--fs-1);line-height:var(--lh-1)"></span>
        </div>
        <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1);margin-top:8px;color:var(--muted)">
          Clearing removes only auto-generated news alerts — price alerts you armed yourself are kept.
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Startup &amp; background</h2>
        <div class="sub" style="margin-bottom:16px">
          When enabled, Stock Advisor Pro launches automatically every time you sign in to your computer
          and runs silently in the system tray. Your price alerts will keep firing in the background — close
          the window any time, you'll still get notifications.
        </div>

        <div style="display:flex;flex-direction:column;gap:16px">
          <label style="display:flex;align-items:center;gap:16px;cursor:pointer">
            <input type="checkbox" id="s-autostart" ${auto.enabled ? 'checked' : ''} />
            <div>
              <div style="font-weight:600">Start with system</div>
              <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">
                ${auto.platform === 'darwin'
                  ? 'Adds the app to System Settings → General → Login Items.'
                  : auto.platform === 'win32'
                    ? 'Adds an entry to the Windows Startup registry for the current user.'
                    : 'Auto-launch on Linux requires a manual systemd/autostart entry.'}
              </div>
            </div>
          </label>

          <label style="display:flex;align-items:center;gap:16px;cursor:pointer;padding-left:32px">
            <input type="checkbox" id="s-autostart-hidden" ${auto.hidden ? 'checked' : ''} ${!auto.enabled ? 'disabled' : ''} />
            <div>
              <div style="font-weight:600">Start hidden in system tray</div>
              <div class="sub" style="font-size:var(--fs-1);line-height:var(--lh-1)">No window pops up at login — just the tray icon. Click the tray icon (or open via the Start menu) when you want to see the dashboard.</div>
            </div>
          </label>
        </div>

        <div class="sub" id="s-autostart-msg" style="margin-top:16px;font-size:var(--fs-1);line-height:var(--lh-1);display:none"></div>

        ${!auto.isPackaged ? `
          <div class="callout warn" style="background:var(--amber-soft);border-left:3px solid var(--amber);padding:8px 16px;border-radius:8px;margin-top:16px;font-size:var(--fs-1);line-height:var(--lh-1);color:#ffd580">
            <strong>Heads-up:</strong> auto-start has no effect when running via <code>npm start</code>. Build the installer
            (<code>npm run build:win</code> on Windows, <code>npm run build:mac</code> on Mac) and install the produced
            app — the toggle takes effect after that.
          </div>` : ''}
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>Real-time data (Finnhub)</h2>
        <div class="sub" style="margin-bottom:16px">
          Yahoo Finance prices are <strong>15–20 minutes delayed</strong> per SEC rules. To get real-time
          ticks (like Robinhood / SoFi), connect a <strong>free Finnhub API key</strong>. The app will
          open a WebSocket to Finnhub and stream live trades to the Dashboard, Portfolio and Watchlist.
        </div>

        <div class="grid g-2" style="gap:16px;margin-bottom:16px">
          <div class="stat">
            <div class="k">Connection</div>
            <div class="v" id="s-conn">${status.connected ? '<span class="pill green">LIVE</span>' : '<span class="pill">Disconnected</span>'}</div>
          </div>
          <div class="stat">
            <div class="k">Key on file</div>
            <div class="v" id="s-key-masked" style="font-size:var(--fs-2);line-height:var(--lh-2)">${masked || '<span class="pill red">none</span>'}</div>
          </div>
        </div>

        <label>Finnhub API key</label>
        <input id="s-key" type="text" placeholder="paste your finnhub.io API key here" value="${currentKey || ''}" style="font-family:monospace" />
        <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
          <button class="btn" id="s-save">Save & connect</button>
          <button class="btn secondary" id="s-clear">Clear key</button>
          <button class="btn ghost" id="s-get-key">Get a free key →</button>
        </div>
      </section>

      <section class="card" style="margin-bottom:16px">
        <h2>How to get a free Finnhub key (2 minutes)</h2>
        <ol style="color:var(--muted);font-size:var(--fs-2);line-height:var(--lh-2);padding-left:24px">
          <li>Go to <a href="#" id="s-fh-link" style="color:var(--accent)">finnhub.io/register</a></li>
          <li>Sign up with email — no credit card needed</li>
          <li>On your dashboard, copy the <strong>API key</strong></li>
          <li>Paste it above and click <em>Save &amp; connect</em></li>
        </ol>
        <div class="sub" style="margin-top:8px">
          The free tier includes real-time US equity trades via WebSocket (soft limit ~60 REST calls/min).
          For heavier use or international markets, upgrade at finnhub.io.
        </div>
      </section>

      <section class="card">
        <h2>What's real-time?</h2>
        <ul style="color:var(--muted);font-size:var(--fs-2);line-height:var(--lh-2);list-style:square inside;padding-left:8px">
          <li><strong>Finnhub (free):</strong> Real-time US equity trades via WebSocket — used for Dashboard / Portfolio / Watchlist price tiles.</li>
          <li><strong>Yahoo Finance:</strong> Still used for 5-year history, fundamentals (P/E, Debt/Equity, etc.), Monte-Carlo, MPT, Screener, Technicals and News.</li>
          <li><strong>Market hours only:</strong> Ticks only flow when US markets are open (9:30am–4pm ET, Mon–Fri). Outside hours you'll see the last trade price.</li>
          <li><strong>Professional parity:</strong> For full SIP consolidated feed (what brokers like Robinhood use), upgrade to Polygon.io Advanced ($199/mo) — swap it in <code>main.js</code>.</li>
        </ul>
      </section>
    `;

    // Auto-start toggles
    const tEnable = document.getElementById('s-autostart');
    const tHidden = document.getElementById('s-autostart-hidden');
    const tMsg    = document.getElementById('s-autostart-msg');
    function flashMsg(text, color) {
      if (!tMsg) return;
      tMsg.textContent = text;
      tMsg.style.color = color === 'red' ? 'var(--red)' : color === 'green' ? 'var(--green)' : 'var(--muted)';
      tMsg.style.display = 'block';
      clearTimeout(flashMsg._t);
      flashMsg._t = setTimeout(() => { tMsg.style.display = 'none'; }, 4000);
    }
    if (tEnable && window.api.appSetAutoStart) {
      tEnable.addEventListener('change', async () => {
        const enabled = tEnable.checked;
        const hidden = tHidden ? !!tHidden.checked : true;
        if (tHidden) tHidden.disabled = !enabled;
        const res = await window.api.appSetAutoStart(enabled, hidden);
        flashMsg(
          enabled
            ? `Auto-start enabled${hidden ? ' (silent boot to tray)' : ''}.`
            : 'Auto-start disabled.',
          'green',
        );
      });
    }
    if (tHidden && window.api.appSetAutoStart) {
      tHidden.addEventListener('change', async () => {
        if (!tEnable || !tEnable.checked) return;
        await window.api.appSetAutoStart(true, !!tHidden.checked);
        flashMsg(tHidden.checked ? 'Will start hidden in tray.' : 'Will start with window visible.', 'green');
      });
    }

    // Region picker — switches market, currency, news region, default tickers
    document.querySelectorAll('.theme-opt[data-region]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const newRegion = btn.dataset.region;
        if (window.UI?.setRegion) await window.UI.setRegion(newRegion);
        document.querySelectorAll('.theme-opt[data-region]').forEach((b) => b.classList.toggle('active', b === btn));
        const picked = window.UI.REGIONS[newRegion];
        toast(`Switched to ${picked.flag} ${picked.label}`, 'success');
        // Re-render anything that depends on region by going home — easier than
        // patching every cached number across the app.
        if (window.navigate) window.navigate('dashboard');
      });
    });

    // ---------- Cloud sync wiring (signed-in only — credentials are baked in) ----------
    async function refreshCloudUI() {
      if (!window.Cloud) return;
      const signedBlock  = document.getElementById('cloud-signed-block');
      const notSigned    = document.getElementById('cloud-not-signed');
      const lastSyncEl   = document.getElementById('cloud-last-sync');
      const emailDispEl  = document.getElementById('cloud-email-display');
      const session = await window.Cloud.getSession().catch(() => null);
      if (!signedBlock || !notSigned) return;      // left Settings meanwhile
      if (session) {
        signedBlock.style.display = 'block';
        notSigned.style.display   = 'none';
        if (emailDispEl) emailDispEl.textContent = session.user?.email || '(unknown)';
        const lastMs = await window.api.storeGet('cloud.lastSync', 0);
        if (lastSyncEl) {
          if (lastMs) {
            const ago = Math.round((Date.now() - lastMs) / 60000);
            lastSyncEl.textContent = ago < 1 ? 'synced just now' : ago < 60 ? `synced ${ago} min ago` : `synced ${new Date(lastMs).toLocaleString()}`;
          } else {
            lastSyncEl.textContent = 'never synced — click Sync now';
          }
        }
      } else {
        signedBlock.style.display = 'none';
        notSigned.style.display   = 'block';
      }
    }
    refreshCloudUI();

    document.getElementById('cloud-sync-now')?.addEventListener('click', async () => {
      const msg = document.getElementById('cloud-sync-msg');
      try {
        if (msg) { msg.textContent = 'Syncing…'; msg.style.color = 'var(--muted)'; }
        const res = await window.Cloud.syncNow();
        if (msg) { msg.textContent = res.direction === 'pulled' ? '✓ Pulled cloud data into this device.' : '✓ Pushed local data to cloud.'; msg.style.color = 'var(--green-2)'; }
        toast(`Sync complete — ${res.direction === 'pulled' ? 'pulled from cloud' : 'pushed to cloud'}.`, 'success');
        refreshCloudUI();
      } catch (e) {
        if (msg) { msg.textContent = 'Sync failed: ' + e.message; msg.style.color = 'var(--red-2)'; }
        toast('Sync failed: ' + e.message, 'error');
      }
    });

    document.getElementById('cloud-signout')?.addEventListener('click', async () => {
      if (!confirm('Sign out? Your local data stays on this device.')) return;
      await window.Cloud.signOut();
      toast('Signed out.', 'success');
      // Immediately re-show the auth gate (no need to restart the app)
      if (typeof window.showAuthGate === 'function') {
        window.showAuthGate();
      } else {
        refreshCloudUI();
      }
    });

    // AI summaries config — provider + key + model
    const aiCfg = await window.api.aiGetConfig();
    const aiProvSel = document.getElementById('s-ai-provider');
    const aiKeyEl   = document.getElementById('s-ai-key');
    const aiModelEl = document.getElementById('s-ai-model');
    const aiStatus  = document.getElementById('s-ai-status');
    if (aiProvSel) aiProvSel.value = aiCfg.provider || 'gemini';
    // Don't echo back the actual key — show a masked indicator instead
    if (aiKeyEl)   aiKeyEl.placeholder = aiCfg.hasKey ? '•••• key on file (paste new to replace)' : 'paste your API key';
    if (aiModelEl) aiModelEl.value = aiCfg.model || '';
    if (aiStatus)  aiStatus.textContent = aiCfg.hasKey ? `key saved for ${aiCfg.provider}` : 'no key on file';

    // Bedrock region row
    const bedrockWrap = document.getElementById('s-bedrock-region-wrap');
    const bedrockReg  = document.getElementById('s-bedrock-region');
    if (bedrockReg) bedrockReg.value = aiCfg.bedrockRegion || 'us-east-1';
    function toggleBedrockRow() {
      if (bedrockWrap) bedrockWrap.style.display = aiProvSel.value === 'bedrock' ? 'block' : 'none';
      // Hint model default
      if (aiProvSel.value === 'bedrock' && aiModelEl && !aiModelEl.value) {
        aiModelEl.placeholder = 'anthropic.claude-3-5-haiku-20241022-v1:0';
      } else if (aiModelEl) {
        aiModelEl.placeholder = 'auto-pick if blank';
      }
    }
    toggleBedrockRow();

    document.getElementById('s-ai-save')?.addEventListener('click', async () => {
      const provider = aiProvSel.value;
      const apiKey   = (aiKeyEl.value || '').trim();
      const model    = (aiModelEl.value || '').trim();
      if (!apiKey && !aiCfg.hasKey) {
        toast('Paste your API key first.', 'error');
        return;
      }
      // Only update key if user typed one (don't wipe a saved key by saving model)
      const cfg = { provider, model };
      if (apiKey) cfg.apiKey = apiKey;
      if (provider === 'bedrock' && bedrockReg) cfg.bedrockRegion = bedrockReg.value;
      await window.api.aiSetConfig(cfg);
      toast('AI settings saved.', 'success');
      aiKeyEl.value = '';
      aiKeyEl.placeholder = '•••• key on file (paste new to replace)';
      if (aiStatus) aiStatus.textContent = `key saved for ${provider}`;
    });

    aiProvSel?.addEventListener('change', async () => {
      // When provider switches, fetch the saved config for it
      const provider = aiProvSel.value;
      await window.api.aiSetConfig({ provider });
      const c = await window.api.aiGetConfig();
      aiKeyEl.value = '';
      aiKeyEl.placeholder = c.hasKey ? '•••• key on file (paste new to replace)' : 'paste your API key';
      aiModelEl.value = c.model || '';
      if (aiStatus) aiStatus.textContent = c.hasKey ? `key saved for ${provider}` : 'no key on file';
      if (bedrockReg) bedrockReg.value = c.bedrockRegion || 'us-east-1';
      toggleBedrockRow();
    });

    document.getElementById('s-ai-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      const provider = aiProvSel.value;
      const url = provider === 'openai'    ? 'https://platform.openai.com/api-keys' :
                  provider === 'anthropic' ? 'https://console.anthropic.com/settings/keys' :
                  provider === 'bedrock'   ? 'https://console.aws.amazon.com/bedrock/home?#/api-keys' :
                  provider === 'grok'      ? 'https://console.x.ai/' :
                                             'https://aistudio.google.com/app/apikey';
      window.api.openExternal(url);
    });

    // Logo.dev token save
    const lvSave = document.getElementById('s-logodev-save');
    if (lvSave) lvSave.addEventListener('click', async () => {
      const t = (document.getElementById('s-logodev').value || '').trim();
      await window.api.storeSet('logodev.token', t);
      if (window.UI?.setLogoDevToken) window.UI.setLogoDevToken(t);
      toast(t ? 'Logo.dev token saved. Reopen any view to refresh logos.' : 'Token cleared.', 'success');
    });
    const lvLink = document.getElementById('s-logodev-link');
    if (lvLink) lvLink.addEventListener('click', (e) => {
      e.preventDefault();
      window.api.openExternal('https://www.logo.dev/');
    });

    // ---------- Updater ----------
    const updCurrent  = document.getElementById('upd-current');
    const updStatus   = document.getElementById('upd-status');
    const updProgress = document.getElementById('upd-progress');
    const updInstall  = document.getElementById('upd-install');
    const updCheck    = document.getElementById('upd-check');

    if (window.api?.appGetVersion) {
      window.api.appGetVersion().then((v) => { if (updCurrent) updCurrent.textContent = v || '—'; });
    }
    if (updCheck) updCheck.addEventListener('click', async () => {
      if (updStatus) updStatus.textContent = 'Checking…';
      const r = await window.api.updaterCheck();

      // macOS path: the app is unsigned, so Squirrel can't self-install.
      // updater:check still returns a real answer plus a .dmg link, so turn
      // that into a working download rather than an error.
      if (r && r.manualDownload) {
        // Version strings come from a fetched YAML file, so escape before
        // putting them anywhere near innerHTML.
        const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) =>
          ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

        if (r.updateAvailable) {
          if (updStatus) {
            updStatus.innerHTML =
              `Version <strong>${esc(r.info.version)}</strong> is available (you have ${esc(r.current)}). ` +
              `macOS can't install it in place because this build isn't Apple-signed — ` +
              `download it and drag it to Applications.`;
          }
          if (updInstall) {
            updInstall.style.display = 'inline-flex';
            updInstall.textContent = `Download ${r.info.version}`;
            updInstall.dataset.mode = 'download';
            updInstall.onclick = () => window.api.openExternal(r.downloadUrl);
          }
        } else if (r.upToDate) {
          if (updStatus) updStatus.textContent = `You're on the latest version (v${r.info.version}).`;
          if (updInstall) updInstall.style.display = 'none';
        } else {
          if (updStatus) updStatus.textContent = r.error || 'Check failed';
          if (updInstall) {
            updInstall.style.display = 'inline-flex';
            updInstall.textContent = 'Open Releases page';
            updInstall.dataset.mode = 'download';
            updInstall.onclick = () => window.api.openExternal(r.downloadUrl);
          }
        }
        return;
      }

      if (!r.ok && updStatus) updStatus.textContent = r.error || 'Check failed';
    });
    if (updInstall) updInstall.addEventListener('click', () => {
      // On macOS this same button is repurposed as a download link (the app
      // is unsigned, so there's nothing to restart into). The Mac path sets
      // dataset.mode and its own onclick — bail so we don't also fire
      // quitAndInstall, which is the signature error we're avoiding.
      if (updInstall.dataset.mode === 'download') return;
      if (confirm('Restart Stock Advisor Pro now to install the update?')) {
        window.api.updaterInstallNow();
      }
    });

    if (window.api?.onUpdaterEvent) {
      window.api.onUpdaterEvent((event, payload) => {
        switch (event) {
          case 'checking':
            if (updStatus) updStatus.textContent = 'Checking for updates…';
            break;
          case 'available':
            if (updStatus) updStatus.textContent = `Update available: v${payload.version} — downloading…`;
            if (updProgress) updProgress.style.display = 'block';
            break;
          case 'up-to-date':
            if (updStatus) updStatus.textContent = `You're on the latest version (v${payload.version}).`;
            if (updProgress) updProgress.style.display = 'none';
            if (updInstall) updInstall.style.display = 'none';
            break;
          case 'progress':
            if (updProgress) {
              const mb = (n) => (n / 1_048_576).toFixed(1);
              updProgress.style.display = 'block';
              updProgress.textContent = `Downloading — ${payload.percent}% (${mb(payload.transferred)} / ${mb(payload.total)} MB)`;
            }
            break;
          case 'downloaded':
            if (updStatus) updStatus.textContent = `v${payload.version} ready to install — click "Restart & install update" to apply now.`;
            if (updProgress) updProgress.style.display = 'none';
            if (updInstall) updInstall.style.display = 'inline-flex';
            break;
          case 'error':
            if (updStatus) updStatus.textContent = `Update failed: ${payload.message}`;
            if (updProgress) updProgress.style.display = 'none';
            break;
        }
      });
    }

    // Storage diagnostics
    const diagBtn = document.getElementById('s-diag-storage');
    const diagOut = document.getElementById('s-diag-out');
    if (diagBtn && diagOut) {
      diagBtn.addEventListener('click', async () => {
        const region    = window.UI?.getRegion?.()?.key || '?';
        const migrated  = await window.api.storeGet('storage:migratedToColon', false);
        const portUS    = await window.api.storeGet('portfolio:US', null);
        const portIN    = await window.api.storeGet('portfolio:IN', null);
        const portFlat  = await window.api.storeGet('portfolio', null);
        const portDotUS = await window.api.storeGet('portfolio.US', null);
        const wlUS      = await window.api.storeGet('watchlist:US', null);
        const wlIN      = await window.api.storeGet('watchlist:IN', null);
        const wlFlat    = await window.api.storeGet('watchlist', null);
        const alerts    = await window.api.storeGet('alerts.list', null);
        const fmtList = (label, v) => {
          if (v == null) return `${label}: (empty)`;
          if (Array.isArray(v)) {
            if (v.length === 0) return `${label}: 0 entries`;
            return `${label}: ${v.length} entries\n` + v.map((x, i) =>
              '   [' + i + '] ' + JSON.stringify(x)
            ).join('\n');
          }
          return `${label}: ${JSON.stringify(v)}`;
        };
        diagOut.style.display = 'block';
        diagOut.textContent = [
          `Active region:        ${region}`,
          `Migration complete:   ${migrated ? 'yes' : 'no'}`,
          ``,
          fmtList('portfolio:US           ', portUS),
          fmtList('portfolio:IN           ', portIN),
          fmtList('portfolio (legacy flat)', portFlat),
          fmtList('portfolio.US (broken)  ', portDotUS),
          ``,
          fmtList('watchlist:US           ', wlUS),
          fmtList('watchlist:IN           ', wlIN),
          fmtList('watchlist (legacy flat)', wlFlat),
          ``,
          fmtList('alerts.list            ', alerts),
        ].join('\n');
      });
    }

    // Display zoom slider
    const zSlider = document.getElementById('s-zoom-slider');
    const zValue  = document.getElementById('s-zoom-value');
    if (zSlider && window.api?.appGetZoom) {
      const cur = await window.api.appGetZoom();
      const pct = Math.round((cur || 1) * 100);
      zSlider.value = pct;
      if (zValue) zValue.textContent = pct + '%';
      zSlider.addEventListener('input', async () => {
        const v = parseInt(zSlider.value) || 100;
        if (zValue) zValue.textContent = v + '%';
        await window.api.appSetZoom(v / 100);
      });
      document.getElementById('s-zoom-out')?.addEventListener('click', async () => {
        const v = Math.max(60, parseInt(zSlider.value) - 5);
        zSlider.value = v;
        if (zValue) zValue.textContent = v + '%';
        await window.api.appSetZoom(v / 100);
      });
      document.getElementById('s-zoom-in')?.addEventListener('click', async () => {
        const v = Math.min(180, parseInt(zSlider.value) + 5);
        zSlider.value = v;
        if (zValue) zValue.textContent = v + '%';
        await window.api.appSetZoom(v / 100);
      });
      document.getElementById('s-zoom-reset')?.addEventListener('click', async () => {
        zSlider.value = 100;
        if (zValue) zValue.textContent = '100%';
        await window.api.appSetZoom(1.0);
      });
    }

    // Theme picker
    document.querySelectorAll('.theme-opt[data-theme]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const newTheme = btn.dataset.theme;
        document.querySelectorAll('.theme-opt[data-theme]').forEach((b) => b.classList.toggle('active', b === btn));
        await window.api.storeSet('theme', newTheme);
        if (window.applyTheme) window.applyTheme(newTheme);
      });
    });

    // Save display name
    const nameSaveBtn = document.getElementById('s-name-save');
    if (nameSaveBtn) {
      nameSaveBtn.addEventListener('click', async () => {
        const v = (document.getElementById('s-name').value || '').trim();
        await window.api.storeSet('user.displayName', v || 'trader');
        toast(v ? `Hi ${v} — saved.` : 'Reset to "trader".', 'success');
      });
    }

    // News-alerts toggle — persists to store (read by main.js engine on each tick)
    const newsToggle = document.getElementById('s-news-alerts');
    if (newsToggle) {
      newsToggle.addEventListener('change', async () => {
        await window.api.storeSet('newsAlerts.enabled', newsToggle.checked);
        toast(newsToggle.checked ? 'News alerts ON' : 'News alerts OFF', 'success');
      });
    }
    const newsClearBtn = document.getElementById('s-news-clear');
    if (newsClearBtn) {
      newsClearBtn.addEventListener('click', async () => {
        if (!confirm('Remove all auto-generated news alerts? Price alerts you set yourself are kept.')) return;
        const msg = document.getElementById('s-news-msg');
        try {
          const r = await window.api.newsAlertsClearAll();
          const n = r?.removed || 0;
          if (msg) {
            msg.textContent = `Removed ${n} news alert${n === 1 ? '' : 's'}.`;
            msg.style.color = 'var(--green-2)';
          }
          toast(`Cleared ${n} news alert${n === 1 ? '' : 's'}.`, 'success');
        } catch (e) {
          if (msg) { msg.textContent = 'Clear failed: ' + (e?.message || e); msg.style.color = 'var(--red-2)'; }
        }
      });
    }

    const newsCheckBtn = document.getElementById('s-news-check');
    if (newsCheckBtn) {
      newsCheckBtn.addEventListener('click', async () => {
        const msg = document.getElementById('s-news-msg');
        newsCheckBtn.disabled = true;
        const orig = newsCheckBtn.textContent;
        newsCheckBtn.textContent = 'Scanning portfolio news…';
        if (msg) msg.textContent = '';
        try {
          const fired = await window.api.newsAlertsTickNow();
          const count = Array.isArray(fired) ? fired.length : 0;
          if (msg) {
            msg.textContent = count
              ? `Found ${count} major-news alert${count === 1 ? '' : 's'} — see Alerts tab.`
              : 'No major news for your portfolio right now.';
            msg.style.color = count ? 'var(--green-2)' : 'var(--muted)';
          }
        } catch (e) {
          if (msg) {
            msg.textContent = 'Check failed: ' + (e?.message || e);
            msg.style.color = 'var(--red-2)';
          }
        } finally {
          newsCheckBtn.disabled = false;
          newsCheckBtn.textContent = orig;
        }
      });
    }

    document.getElementById('s-save').addEventListener('click', async () => {
      const key = document.getElementById('s-key').value.trim();
      if (!key) { toast('Enter a key first.', 'error'); return; }
      await window.api.finnhubSetKey(key);
      toast('API key saved. Connecting…', 'success');
      // Re-render to refresh status after a moment
      setTimeout(() => render(root), 1500);
    });
    document.getElementById('s-clear').addEventListener('click', async () => {
      await window.api.finnhubSetKey('');
      toast('Key cleared.', 'info');
      render(root);
    });
    document.getElementById('s-get-key').addEventListener('click', () =>
      window.api.openExternal('https://finnhub.io/register'));
    document.getElementById('s-fh-link').addEventListener('click', (e) => {
      e.preventDefault();
      window.api.openExternal('https://finnhub.io/register');
    });
  }

  window.VIEWS.settings = render;
})();
