'use strict';
/* Nova Tecnici — notifiche.
   • Le notifiche sono obbligatorie: finché non sono attive l'app mostra solo la schermata di attivazione (nessun interruttore per spegnerle).
   • Il telefono si iscrive alle notifiche push del server Nova (nuove trasferte, promemoria ore).
   • Se il rapporto ore del mese scorso non è stato inviato dal giorno 6 compare l'avviso a tutto schermo. */
const NOTI = (() => {
  const g = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const s = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installata = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const supportate = () => 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  let iscritta = false, provando = false, ultimoErr = '', urgenteVisto = 0;
  const b64 = t => { t = t.replace(/-/g, '+').replace(/_/g, '/'); const r = atob(t + '='.repeat((4 - t.length % 4) % 4)); return Uint8Array.from(r, c => c.charCodeAt(0)); };

  // la schermata di attivazione è obbligatoria: serve accesso eseguito + permesso concesso + iscrizione registrata sul server
  const ricordata = () => g('tec_noti_ok') === '1';
  const sess = () => { try { return sessionStorage.getItem('tec_noti_sess') === '1'; } catch { return false; } };
  const richiesta = () => AUTH.loggedIn() && !(supportate() && Notification.permission === 'granted' && (ricordata() || (sess() && iscritta)));

  async function iscrivi() {
    if (provando || !AUTH.loggedIn() || !supportate() || Notification.permission !== 'granted') return;
    provando = true;
    try {
      const reg = await navigator.serviceWorker.ready, url = g('tec_url');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const k = await (await fetch(url + '/api/push/key')).json();
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(k.key) });
      }
      await SRV.call('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ sub: sub.toJSON() }), headers: { 'Content-Type': 'application/json' }, timeout: 15000 });
      iscritta = true; ultimoErr = '';
    } catch (e) { ultimoErr = e.message || String(e); iscritta = false; }
    provando = false;
  }

  async function attiva() {
    const c = document.getElementById('nric');
    if (c) { if (c.checked) s('tec_noti_ok', '1'); else { try { localStorage.removeItem('tec_noti_ok'); } catch {} } }
    try { sessionStorage.setItem('tec_noti_sess', '1'); } catch {}
    try { if (Notification.permission === 'default') await Notification.requestPermission(); } catch {}
    await iscrivi(); render(); urgente();
  }

  function schermata() {
    let corpo;
    if (ios && !installata()) corpo = `<p>Su iPhone le notifiche funzionano solo se l'app è installata.</p><ol><li>Tocca <b>Condividi</b> (quadrato con la freccia) in Safari</li><li>Scegli <b>Aggiungi alla schermata Home</b></li><li>Apri Nova Tecnici dall'icona appena creata</li></ol>`;
    else if (!supportate()) corpo = `<p>Questo browser non supporta le notifiche. Apri l'app con Chrome (Android) o Safari installata (iPhone).</p>`;
    else if (Notification.permission === 'denied') corpo = `<p>Le notifiche sono bloccate sul telefono. Riattivale da <b>Impostazioni → App/Browser → Nova Tecnici → Notifiche</b>, poi torna qui.</p><button data-act="nriprova">Ho riattivato, riprova</button>`;
    else corpo = `<p>Ti avviseremo quando ti viene assegnata una trasferta e quando bisogna compilare le ore del mese. Non si possono disattivare.</p><label style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="nric" checked style="width:auto"> <span>Ricorda la mia scelta</span></label><small>Se non la spunti, questa schermata tornerà a ogni apertura dell'app.</small><button data-act="nattiva">🔔 Attiva le notifiche</button>${ultimoErr ? `<div class="msg"><small>${esc(ultimoErr)}</small></div>` : ''}`;
    return `<div class="box"><h1>🔔 Notifiche obbligatorie</h1>${corpo}</div>`;
  }

  // avviso a tutto schermo: rapporto del mese scorso non inviato, dal giorno 6
  async function urgente() {
    if (richiesta()) return;
    const oggi = new Date(); if (oggi.getDate() < 6) return;
    const primo = g('tec_first'); if (!primo) { s('tec_first', String(Date.now())); return; }
    if (+primo >= new Date(oggi.getFullYear(), oggi.getMonth(), 1).getTime()) return;     // utente nuovo: niente rimprovero per il mese prima di iscriversi
    if (await MESE.scorsoInviato()) return;
    if (Date.now() - urgenteVisto < 20 * 60000) return; urgenteVisto = Date.now();
    if (document.getElementById('urg')) return;
    const d = document.createElement('div'); d.id = 'urg';
    d.innerHTML = `<div class="urgt">🚨<br>DEVI FARE LE ORE DURO!!!!!!</div><div class="urgs">Il rapporto del mese scorso non è stato inviato.</div><button data-act="nvai">VADO A FARLE ORA</button>`;
    document.body.appendChild(d);
    try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 800]); } catch {}
  }

  const actions = {
    nattiva() { attiva(); return false; },
    nriprova() { attiva(); return false; },
    nvai() { const e = document.getElementById('urg'); if (e) e.remove(); MESE.vaiScorso(); },
  };
  async function avvia() {
    await iscrivi(); await urgente();
    if (richiesta()) render();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) avvia(); });
  window.addEventListener('online', iscrivi);
  window.addEventListener('load', () => setTimeout(avvia, 1200));
  setInterval(() => { if (!document.hidden) { urgente(); if (!iscritta) iscrivi(); } }, 5 * 60000);
  return { richiesta, schermata, actions, iscrivi, urgente };
})();
