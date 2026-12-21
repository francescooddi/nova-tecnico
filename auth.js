'use strict';
/* Nova Tecnici — accesso: utente + PIN sul server Nova, elenco trasferte assegnate (in cache per l'uso offline)
   e accesso con impronta / viso (WebAuthn: dopo il primo accesso con PIN non serve più il PIN). */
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
  let locked = false, offer = false, hiddenAt = 0, loadingTrips = false, tripsErr = '';

  // "Nome Cognome" → "ncognome"; se è già l'utente lo lascia com'è
  const userName = v => {
    const p = fold(v).split(/\s+/).filter(Boolean);
    return p.length > 1 ? (p[0][0] + p.slice(1).join('')).replace(/[^a-z0-9]/g, '') : (p[0] || '').replace(/[^a-z0-9]/g, '');
  };

  function clear() { s('tec_key', ''); s('tec_user', ''); s('tec_trips', ''); }
  window.addEventListener('tec401', () => { if (loggedIn()) { clear(); locked = true; ui.msg = bioOn() ? 'Sessione scaduta: sblocca con impronta/viso.' : 'Accesso scaduto: entra di nuovo con il PIN.'; render(); } });

  async function login(u, pin) {
    const url = norm(g('tec_url') || DEFAULT_URL);
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
    let r;
    try { r = await fetch(url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: u, pin }), signal: ctl.signal }); }
    catch (e) { throw new Error('Server non raggiungibile: controlla la connessione'); }
    finally { clearTimeout(to); }
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
    s('tec_url', url); s('tec_key', j.token); s('tec_user', JSON.stringify(j.user)); s('tec_err', '');
    return j.user;
  }

  // comunica il fuso orario del telefono (solo il nome, es. «Europe/Dublin»): serve al titolare per sapere che ora è dove sei
  async function tzInvia() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone, ult = +g('tec_tz_ts') || 0;
      if (!tz || (g('tec_tz') === tz && Date.now() - ult < 6 * 3600 * 1000)) return;
      await SRV.call('/api/tz', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tz }), timeout: 6000 });
      s('tec_tz', tz); s('tec_tz_ts', String(Date.now()));
    } catch (e) { /* riprova al prossimo aggiornamento */ }
  }

  async function refresh() {
    if (!loggedIn() || !navigator.onLine || loadingTrips) return;
    loadingTrips = true;
    try {
      const j = await (await SRV.call('/api/trasferte', { timeout: 10000 })).json();
      s('tec_trips', JSON.stringify(j.trasferte)); s('tec_trips_ts', String(Date.now())); tripsErr = '';
      tzInvia(); if (typeof DOC !== 'undefined') DOC.aggRic();
    } catch (e) { tripsErr = e.message; }
    loadingTrips = false;
  }

  async function bioForget() {      // toglie questo telefono dall'elenco del server e dalla memoria locale
    const id = g('tec_cred');
    if (id && loggedIn() && navigator.onLine) { try { await SRV.call('/api/bio/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), timeout: 6000 }); } catch {} }
    s('tec_cred', '');
  }
  async function logout(remote) {
    if (remote && navigator.onLine) { try { await SRV.call('/api/logout', { method: 'POST', timeout: 5000 }); } catch {} }
    clear();
  }

  // ---------- blocco con impronta / viso ----------
  const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const inFrame = window.self !== window.top;      // dentro "Mie" del titolare: nessun blocco, usa quello dell'app Titolare
  const bioOk = async () => {
    if (inFrame) return false;
    try { return !!(window.PublicKeyCredential && window.isSecureContext && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
  };
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const bioOn = () => !inFrame && !!g('tec_cred');
  // chiamata al server senza token (sfida e accesso biometrico)
  async function pub(path, body) {
    const url = norm(g('tec_url') || DEFAULT_URL), ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 12000);
    let r;
    try { r = await fetch(url + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal }); }
    catch (e) { const x = new Error('Server non raggiungibile'); x.rete = true; throw x; }
    finally { clearTimeout(to); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const x = new Error(j.error || 'Errore ' + r.status); x.status = r.status; throw x; }
    return j;
  }
  // attiva: il telefono crea una chiave nel suo chip sicuro (si usa solo con impronta/viso) e la registra sul server
  async function bioEnroll() {
    const u = user(), { ch } = await pub('/api/bio/challenge');
    const c = await navigator.credentials.create({ publicKey: {
      challenge: new TextEncoder().encode(ch), rp: { id: location.hostname, name: 'Nova Tecnici' },
      user: { id: new TextEncoder().encode(u.username), name: u.username, displayName: u.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000, attestation: 'none' } });
    const r = c.response;
    if (!r.getPublicKey || !r.getPublicKey()) throw new Error('questo telefono o browser non supporta la funzione');
    await SRV.call('/api/bio/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 15000,
      body: JSON.stringify({ ch, id: b64(c.rawId), spki: b64(r.getPublicKey()), alg: r.getPublicKeyAlgorithm(), clientDataJSON: b64(r.clientDataJSON) }) });
    s('tec_cred', b64(c.rawId));
  }
  // sblocca: impronta/viso → il server verifica la firma e rilascia un nuovo accesso (niente PIN)
  async function bioUnlock() {
    const id = g('tec_cred'), un = g('tec_last') || (user() || {}).username || '';
    const cred = [{ type: 'public-key', id: unb64(id), transports: ['internal'] }];
    if (loggedIn()) {      // già dentro (blocco dopo qualche istante in background): basta il sensore, anche senza rete
      await navigator.credentials.get({ publicKey: { challenge: rnd(32), rpId: location.hostname, allowCredentials: cred, userVerification: 'required', timeout: 60000 } });
      return;
    }
    const { ch } = await pub('/api/bio/challenge');      // sessione scaduta o nuova apertura: il server verifica la firma e rilascia l'accesso
    const a = await navigator.credentials.get({ publicKey: { challenge: new TextEncoder().encode(ch), rpId: location.hostname, allowCredentials: cred, userVerification: 'required', timeout: 60000 } });
    const r = a.response;
    try {
      const j = await pub('/api/bio/login', { user: un, ch, id, clientDataJSON: b64(r.clientDataJSON), authenticatorData: b64(r.authenticatorData), signature: b64(r.signature) });
      if (j.user.role === 'titolare') { const x = new Error('Questo è l\'accesso del titolare: usa l\'app Titolare.'); x.fatale = true; throw x; }
      s('tec_key', j.token); s('tec_user', JSON.stringify(j.user)); s('tec_err', '');
    } catch (e) {
      if (e.status === 401) { s('tec_cred', ''); clear(); e.revocata = true; }
      throw e;
    }
  }
  const mustLock = () => bioOn() && (locked || !loggedIn());
  const needsView = () => !loggedIn() || mustLock() || offer;
  async function unlock() { await bioUnlock(); locked = false; if (loggedIn()) { await refresh(); SRV.sync(); } }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else {
      if (bioOn() && hiddenAt && Date.now() - hiddenAt > 60000 && !locked && loggedIn()) { locked = true; render(); }
      else if (loggedIn() && hiddenAt && Date.now() - hiddenAt > 60000) refresh().then(() => { SRV.sync(); if (ui.view === 'home') render(); });
    }
  });

  async function init() {
    if (!g('tec_url')) s('tec_url', DEFAULT_URL);
    locked = bioOn();
    if (loggedIn() && navigator.onLine) {
      // non si aspetta il server: la schermata compare subito con i dati salvati e si aggiorna quando arriva la risposta (rete debole = niente attesa)
      SRV.call('/api/me', { timeout: 8000 }).then(r => r.json()).then(me => { s('tec_user', JSON.stringify(me)); })
        .catch(() => { /* offline o server spento: si va avanti con i dati in cache */ })
        .then(() => refresh()).then(() => { if (ui.view === 'home') render(); });
    }
    if (mustLock()) unlock().then(() => render()).catch(e => { if (e.revocata) ui.msg = 'Questo telefono non è più abilitato (PIN cambiato o accesso tolto): entra con utente e PIN.'; render(); });      // all'apertura prova subito a chiedere impronta/viso
  }

  // ---------- schermate ----------
  function view() {
    if (loggedIn() && offer) {
      return `<h1>🔐 Entrare senza PIN?</h1>
      <div class="box"><small>Attiva l'impronta o il viso di questo telefono: dalla prossima volta basterà il sensore, senza ricordare il PIN. Il PIN resta valido e puoi sempre usarlo.</small></div>
      <button data-act="bioyes">🔐 Attiva impronta / viso</button>
      <button class="sec" data-act="biono">Non ora</button>`;
    }
    if (mustLock()) {
      const u = user() || { name: g('tec_last') };
      return `<h1>🔒 Accesso</h1><small>${esc(u.name || '')}</small>
      <button data-act="unlock">🔓 Entra con impronta / viso</button>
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
        else { locked = false; ui.view = 'home'; ui.nohome = true; await refresh(); SRV.sync(); offer = !bioOn() && await bioOk(); }
      } catch (e) { ui.msg = e.message; }
      busy(false);
    },
    async saveurl() { s('tec_url', norm($('#lurl').value) || DEFAULT_URL); ui.msg = 'Indirizzo salvato.'; },
    async unlock() {
      busy(true);
      try { await unlock(); }
      catch (e) { ui.msg = e.revocata ? 'Questo telefono non è più abilitato (PIN cambiato o accesso tolto): entra con utente e PIN.' : e.fatale ? e.message : e.name === 'NotAllowedError' ? 'Operazione annullata: riprova o usa il PIN.' : e.rete ? e.message : 'Sblocco non riuscito. Riprova o usa il PIN.'; if (e.fatale) { s('tec_cred', ''); clear(); } }
      busy(false);
    },
    async relogin() { await logout(false); s('tec_cred', ''); locked = false; },
    async logout() {
      if (!confirm('Uscire? Le trasferte già salvate nel telefono restano.')) return false;
      await bioForget(); await logout(true); locked = false; offer = false; ui.view = 'home';
    },
    async bioyes() {
      busy(true);
      try { await bioEnroll(); offer = false; ui.msg = 'Fatto: dalla prossima volta entri con impronta/viso.'; }
      catch (e) { offer = false; ui.msg = 'Non riesco ad attivarlo: ' + (e.name === 'NotAllowedError' ? 'operazione annullata (puoi riprovare da Impostazioni).' : e.message); }
      busy(false);
    },
    biono() { offer = false; },
    async bio() {
      if (bioOn()) { await bioForget(); ui.msg = 'Accesso con impronta/viso disattivato: userai il PIN.'; return; }
      offer = true;
    },
    async trefresh() { busy(true); await refresh(); busy(false); ui.msg = tripsErr ? 'Server: ' + tripsErr : 'Elenco aggiornato.'; }
  };

  return { init, view, user, loggedIn, mustLock, needsView, trips, refresh, actions, bioOn, bioOk, err: () => tripsErr, stamp: () => +g('tec_trips_ts') || 0 };
})();
