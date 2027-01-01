'use strict';
/* Collegamento al server personale Nova (Worker Cloudflare nova-gateway).
   - Salva indirizzo e chiave nel telefono (localStorage), si imposta aprendo un link con #srv=...&key=...
   - Invia in coda i PDF (e i collage) nella cartella giusta del server; se non c'è rete restano nel telefono e partono dopo.
   Usa le funzioni dell'app che lo include: tAll, mutate, bGet, clean, ui, $, esc, render. */
const SRV = (() => {
  const g = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const s = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };
  const norm = u => { u = (u || '').trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u; return u; };
  const on = () => !!(g('tec_url') && g('tec_key'));

  // link di collegamento: https://…/#srv=INDIRIZZO&key=CHIAVE
  function fromHash() {
    const m = location.hash.match(/srv=([^&]+)/);
    if (!m) return false;
    s('tec_url', norm(decodeURIComponent(m[1])));
    try { history.replaceState(null, '', location.pathname + location.search); } catch {}
    return true;
  }

  async function call(path, opt = {}) {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), opt.timeout || 20000);
    try {
      const r = await fetch(g('tec_url') + path, { method: opt.method || 'GET', body: opt.body, signal: ctl.signal,
        headers: { Authorization: 'Bearer ' + g('tec_key'), ...(opt.headers || {}) } });
      if (!r.ok) {
        let m = ''; try { m = (await r.json()).error; } catch {}
        if (r.status === 401) window.dispatchEvent(new Event('tec401'));
        const e = new Error(r.status === 401 ? 'Accesso scaduto' : (m || 'Errore ' + r.status)); e.status = r.status; throw e;
      }
      return r;
    } catch (e) {
      if (e.name === 'AbortError' || /Failed to fetch|Load failed|NetworkError/i.test(e.message)) throw new Error('Server non raggiungibile: controlla la connessione');
      throw e;
    } finally { clearTimeout(to); }
  }
  const put = (dir, name, blob) => call('/api/upload?path=' + encodeURIComponent(dir) + '&name=' + encodeURIComponent(name),
    { method: 'POST', body: blob, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 120000 });
  const ping = async () => { const r = await call('/api/list?path=', { timeout: 8000 }); return r.json(); };

  // nome del collage sul server: sempre col nome utente (scontrini_mrossi_01.jpg), altrimenti i colleghi si sovrascrivono a vicenda.
  // «ut» c'è nelle trasferte avviate dalla v43; in quelle di prima con un solo tecnico il nome resta senza utente (niente doppioni)
  const suf = t => t.ut || t.sfx || '';
  const nomeSrv = (t, c) => c.name.replace(/^(collage|scontrini)_/, 'scontrini' + suf(t) + '_');
  // da inviare: mai salito, oppure salito con il vecchio nome senza utente (fino alla v41): riparte una volta sola
  const daInviare = (t, c) => !c.sv || (!!suf(t) && c.sn !== nomeSrv(t, c));

  let busy = false, again = false;
  // invia tutto ciò che non è ancora sul server
  async function sync() {
    if (!on() || !navigator.onLine) return;
    if (busy) { again = true; return; }
    busy = true; let n = 0, err = '';
    try {
      await AUTH.refresh().catch(() => {});                          // aggiorna l'elenco: il titolare può aver associato nuove cartelle
      if (typeof ORE !== 'undefined') await ORE.firmaSalvata();      // scarica nel telefono la firma salvata sul server, così vale anche offline
      do {
        again = false;
        for (let t0 of await tAll()) {
          if (!t0.sid) continue;                                    // solo le trasferte assegnate dal titolare
          const m = AUTH.trips().find(q => q.uid === t0.sid);
          if (!m) continue;                                         // il titolare l'ha tolta o riassegnata: non invio più nulla
          if (m.nome && clean(m.nome) && clean(m.nome) !== t0.name) t0 = await mutate(t0.id, x => { x.name = clean(m.nome); }) || { ...t0, name: clean(m.nome) };     // il titolare ha rinominato la trasferta (es. nome della cartella)
          const nd = m.cartella_tecnico || '';                      // cartella associata (o cambiata, o tolta) dal titolare
          if (nd !== (t0.sdir || '')) t0 = await mutate(t0.id, x => { x.sdir = nd; x.svd = ''; }) || { ...t0, sdir: nd, svd: '' };
          if (!t0.sdir) { await statoInvia(t0.id); continue; }       // cartella non associata: resta tutto nel telefono
          const dir = t0.sdir, cart = dir + '/scontrini';
          if (t0.svd !== dir) {                                    // cartella nuova, oppure la trasferta è stata rinominata
            await call('/api/mkdir?path=' + encodeURIComponent(cart), { method: 'POST' });
            await mutate(t0.id, x => { x.svd = dir; });
          }
          if (t0.rep && !t0.rep.sv) {
            if (t0.rep.dati) {                                      // gli orari del report, per il report unico (se il server è vecchio o la trasferta non è più mia si prosegue col solo PDF)
              try { await call('/api/ore/trasferta', { method: 'POST', body: JSON.stringify({ uid: t0.sid, dati: t0.rep.dati }), headers: { 'Content-Type': 'application/json' } }); }
              catch (e) { if (e.status !== 404 && e.status !== 403) throw e; }
            }
            const b = await bGet(t0.rep.key);
            if (b) { await put(dir, t0.rep.name, b); n++; await mutate(t0.id, x => { if (x.rep && x.rep.key === t0.rep.key && x.rep.name === t0.rep.name) x.rep.sv = true; }); }
          }
          for (const c0 of (t0.collages || []).filter(c => daInviare(t0, c))) {
            const b = await bGet(c0.key);
            if (b) { const sn = nomeSrv(t0, c0); await put(cart, sn, b); n++; await mutate(t0.id, x => { const c = x.collages.find(k => k.key === c0.key && k.v === c0.v); if (c) { c.sv = true; c.sn = sn; } }); }
          }
          await statoInvia(t0.id);                                  // al titolare: trasferta chiusa? scontrini e report già su OneDrive?
        }
        if (typeof ORE !== 'undefined') await ORE.firmaInvia();
        if (typeof MESE !== 'undefined') n += await MESE.sync(put);
      } while (again);
    } catch (e) { err = e.message; }
    busy = false;
    const old = g('tec_err'); s('tec_err', err);
    if ((n || err !== old) && typeof render === 'function' && ui.view !== 'srv') render();
  }

  // dice al server a che punto è la trasferta (chiusa, collage caricati, report salvato); lo manda solo se è cambiato qualcosa
  async function statoInvia(id) {
    const t = await tGet(id); if (!t || !t.sid) return;
    const cl = t.collages || [], rep = (!t.ore || !(t.ore.giorni || []).length) ? 0 : (t.rep && t.rep.sv && !(t.omod && t.omod > (t.rep.omod || 0)) ? 1 : 2);
    const st = JSON.stringify({ uid: t.sid, chiusa: t.status === 'closed', nc: cl.length, nok: cl.filter(c => c.sv).length, np: (t.pending || []).length, rep }), k = 'tec_chs_' + t.sid;
    if (g(k) === st) return;
    try { await call('/api/trasferte/stato', { method: 'POST', body: st, headers: { 'Content-Type': 'application/json' } }); s(k, st); }
    catch (e) { if (e.status !== 404 && e.status !== 403) throw e; }
  }
  async function inCoda() {
    let q = 0;
    for (const t of await tAll()) q += (t.rep && !t.rep.sv ? 1 : 0) + (t.collages || []).filter(c => daInviare(t, c)).length;
    return q;
  }
  async function label() {
    if (!on()) return 'non collegato';
    const q = await inCoda(), e = g('tec_err');
    return (e ? 'problema' : 'collegato') + (q ? ` · in coda ${q}` : '');
  }
  async function view() {
    const q = await inCoda(), e = g('tec_err');
    return `<h1>💻 Server</h1>
    <div class="box"><small>Collegato a: ${esc(g('tec_url'))}</small>
      <small>${q ? 'In coda da inviare: ' + q : 'Tutto inviato.'}${e ? '<br>⚠️ ' + esc(e) : ''}</small>
      <button class="sec" data-act="srvsync">Invia adesso</button></div>
    <small>Serve la connessione a internet. Senza collegamento i file restano nel telefono e partono appena torna.</small>
    <button class="sec" data-act="srvback" style="margin-top:14px">← Indietro</button>`;
  }
  const actions = {
    srvopen() { ui.view = 'srv'; },
    srvback() { ui.view = 'home'; },
    async srvsync() { await sync(); ui.msg = g('tec_err') ? 'Server: ' + g('tec_err') : 'Invio completato.'; }
  };
  window.addEventListener('online', () => sync());
  return { call, put, on, fromHash, sync, label, view, actions, ping, err: () => g('tec_err') };
})();
const srvKick = () => SRV.sync();
