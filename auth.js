'use strict';
/* Nova Tecnici — accesso: utente + PIN sul server Nova, elenco trasferte assegnate (in cache per l'uso offline)
   e blocco locale con impronta / viso (WebAuthn, solo su questo telefono). */
const AUTH = (() => {
  const DEFAULT_URL = 'https://nova-gateway.francesco-oddi-lavoro.workers.dev';
  const g = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const s = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };
  const fold = t => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const norm = u => { u = (u || '').trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u; return u; };
  const json = k => { try { return JSON.parse(g(k)); } catch { return null; } };

  const user = () => json('tec_user');
  const loggedIn = () => !!(g('tec_key') && user());
  const trips = () => json('tec_trips') || [];
  let locked = false, hiddenAt = 0, loadingTrips = false, tripsErr = '';

  // "Nome Cognome" → "ncognome"; se è già l'utente lo lascia com'è
  const userName = v => {
    const p = fold(v).split(/\s+/).filter(Boolean);
    return p.length > 1 ? (p[0][0] + p.slice(1).join('')).replace(/[^a-z0-9]/g, '') : (p[0] || '').replace(/[^a-z0-9]/g, '');
  };

  function clear() { s('tec_key', ''); s('tec_user', ''); s('tec_trips', ''); }
  window.addEventListener('tec401', () => { if (loggedIn()) { clear(); ui.msg = 'Accesso scaduto: entra di nuovo con il PIN.'; render(); } });

  async function login(u, pin) {
    const url = norm(g('tec_url') || DEFAULT_URL);
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
    let r;
    try { r = await fetch(url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: u, pin }), signal: ctl.signal }); }
    catch (e) { throw new Error('Server non raggiungibile (Tailscale attivo?)'); }
    finally { clearTimeout(to); }
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
    s('tec_url', url); s('tec_key', j.token); s('tec_user', JSON.stringify(j.user)); s('tec_err', '');
    return j.user;
  }

  async function refresh() {
    if (!loggedIn() || !navigator.onLine || loadingTrips) return;
    loadingTrips = true;
    try {
      const j = await (await SRV.call('/api/trasferte', { timeout: 10000 })).json();
      s('tec_trips', JSON.stringify(j.trasferte)); s('tec_trips_ts', String(Date.now())); tripsErr = '';
    } catch (e) { tripsErr = e.message; }
    loadingTrips = false;
  }

  async function logout(remote) {
    if (remote && navigator.onLine) { try { await SRV.call('/api/logout', { method: 'POST', timeout: 5000 }); } catch {} }
    clear();
  }

  // ---------- blocco con impronta / viso ----------
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const bioOk = async () => {
    try { return !!(window.PublicKeyCredential && window.isSecureContext && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
  };
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  async function bioEnroll() {
    const u = user();
    const c = await navigator.credentials.create({ publicKey: {
      challenge: rnd(32), rp: { name: 'Nova Tecnici' },
      user: { id: new TextEncoder().encode(u.username), name: u.username, displayName: u.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000, attestation: 'none' } });
    s('tec_cred', b64(c.rawId));
  }
  async function bioCheck() {
    await navigator.credentials.get({ publicKey: {
      challenge: rnd(32), allowCredentials: [{ type: 'public-key', id: unb64(g('tec_cred')), transports: ['internal'] }],
      userVerification: 'required', timeout: 60000 } });
  }
  const bioOn = () => !!g('tec_cred');
  const mustLock = () => loggedIn() && bioOn() && locked;
  async function unlock() { await bioCheck(); locked = false; }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else {
      if (bioOn() && hiddenAt && Date.now() - hiddenAt > 120000 && !locked) { locked = true; render(); }
      else if (loggedIn() && hiddenAt && Date.now() - hiddenAt > 60000) refresh().then(() => { if (ui.view === 'home') render(); });
    }
  });

  async function init() {
    if (!g('tec_url')) s('tec_url', DEFAULT_URL);
    locked = bioOn();
    if (loggedIn() && navigator.onLine) {
      try {
        const me = await (await SRV.call('/api/me', { timeout: 8000 })).json();
        s('tec_user', JSON.stringify(me));
      } catch (e) { /* offline o server spento: si va avanti con i dati in cache */ }
      refresh().then(() => { if (ui.view === 'home') render(); });
    }
  }

  // ---------- schermate ----------
  function view() {
    if (mustLock()) {
      const u = user();
      return `<h1>🔒 Bloccato</h1><small>${esc(u.name)}</small>
      <button data-act="unlock">🔓 Sblocca con impronta / viso</button>
      <button class="sec" data-act="relogin">Entra con utente e PIN</button>`;
    }
    return `<h1>Accesso tecnici</h1>
    <div class="box">
      <label>Utente<input type="text" id="lu" placeholder="es. foddi" autocapitalize="off" autocomplete="username" autocorrect="off" spellcheck="false" value="${esc(g('tec_last'))}"></label>
      <label>PIN<input type="password" id="lp" inputmode="numeric" pattern="[0-9]*" maxlength="8" placeholder="••••••" autocomplete="current-password"></label>
      <button data-act="login">Entra</button>
      <small>Utente e PIN te li dà il titolare.</small>
    </div>
    <details class="box"><summary><small>Impostazioni server</small></summary>
      <input type="text" id="lurl" value="${esc(g('tec_url') || DEFAULT_URL)}" autocapitalize="off" autocorrect="off" spellcheck="false">
      <button class="sec small" data-act="saveurl">Salva indirizzo</button></details>`;
  }

  const actions = {
    async login() {
      const u = userName($('#lu').value), pin = ($('#lp').value || '').trim();
      if (!u || !/^\d{4,8}$/.test(pin)) { ui.msg = 'Scrivi utente e PIN (da 4 a 8 cifre).'; return; }
      busy(true);
      try {
        const me = await login(u, pin); s('tec_last', me.username);
        if (me.role === 'titolare') { ui.msg = 'Questo è l\'accesso del titolare: usa l\'app Titolare.'; await logout(true); }
        else { locked = false; ui.view = 'home'; ui.nohome = true; await refresh(); SRV.sync(); if (!bioOn() && await bioOk()) ui.msg = 'Accesso eseguito. Puoi attivare lo sblocco con impronta/viso dal pulsante in fondo.'; }
      } catch (e) { ui.msg = e.message; }
      busy(false);
    },
    async saveurl() { s('tec_url', norm($('#lurl').value) || DEFAULT_URL); ui.msg = 'Indirizzo salvato.'; },
    async unlock() { try { await unlock(); } catch (e) { ui.msg = 'Sblocco non riuscito. Riprova o usa il PIN.'; } },
    async relogin() { await logout(false); s('tec_cred', ''); locked = false; },
    async logout() {
      if (!confirm('Uscire? Le trasferte già salvate nel telefono restano.')) return false;
      await logout(true); s('tec_cred', ''); locked = false; ui.view = 'home';
    },
    async bio() {
      if (bioOn()) { s('tec_cred', ''); ui.msg = 'Sblocco con impronta/viso disattivato.'; return; }
      try { await bioEnroll(); ui.msg = 'Sblocco con impronta/viso attivo.'; }
      catch (e) { ui.msg = 'Non riesco ad attivarlo: ' + (e.name === 'NotAllowedError' ? 'operazione annullata.' : e.message); }
    },
    async trefresh() { busy(true); await refresh(); busy(false); ui.msg = tripsErr ? 'Server: ' + tripsErr : 'Elenco aggiornato.'; }
  };

  return { init, view, user, loggedIn, mustLock, trips, refresh, actions, bioOn, bioOk, err: () => tripsErr, stamp: () => +g('tec_trips_ts') || 0 };
})();
