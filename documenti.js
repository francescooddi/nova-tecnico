/* Nova Tecnici — documenti personali (passaporto, carta d'identità, altro) e documentazione tecnica delle trasferte.
   • I documenti personali: foto dal telefono → cartella del tecnico su OneDrive (solo titolare/admin li possono aprire).
     Una pagina = JPG; fronte e retro = un solo PDF a due pagine. Un nuovo caricamento sostituisce il vecchio.
   • Richieste del titolare: avviso fisso in home finché il documento non viene caricato.
   • Documentazione tecnica della trasferta: cartella «Documentazione» scelta dal titolare, qui solo consultabile e scaricabile. */
const DOC = (() => {
  const TIPI = [['passaporto', 'Passaporto', '🛂', '1'], ['carta_identita', 'Carta d’identità', '🪪', 'fb']];
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const dirDoc = () => 'Tecnici/' + (AUTH.user().folder || clean(AUTH.user().name)) + '/Documenti';
  let elenco = null, errore = '', carico = false, tipoCorrente = '', nomeAltro = '', pend = null, forzaLati = '', sorg = 'cam';
  const pag = {};                                                // scelta «una pagina / fronte e retro» fatta dal tecnico per i documenti non richiesti
  const tdocs = {};
  const rj = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };

  // ---------- richieste del titolare ----------
  const evase = () => { const e = rj('tec_ric_ev') || {}, lim = Date.now() - 15 * 60000; for (const k of Object.keys(e)) if (e[k] < lim) delete e[k]; return e; };
  const ric = () => { const e = evase(); const me = (AUTH.user() || {}).username; return (rj('tec_ric') || []).filter(r => r.stato === 'aperta' && r.u === me && !e[r.id]); };      // un tecnico che è anche admin riceve dal server TUTTE le richieste: qui contano solo le sue ancora aperte      // le richieste appena soddisfatte spariscono subito, senza aspettare il server
  async function aggRic() {
    if (!navigator.onLine || !SRV.on()) return;
    try {
      const j = await (await SRV.call('/api/richieste', { timeout: 8000 })).json();
      const prima = JSON.stringify(ric()); localStorage.setItem('tec_ric', JSON.stringify(j.richieste || []));
      if (prima !== JSON.stringify(j.richieste || []) && (ui.view === 'home' || ui.view === 'doc')) render();
    } catch { /* resta l'ultimo elenco noto */ }
  }
  function banner() {
    const R = ric(); if (!R.length) return '';
    return R.map(r => `<div class="msg" style="border:2px solid #ef4444"><b>🪪 Il titolare ti ha chiesto un documento</b><br>${esc(r.label)}${r.lati === 'fb' ? ' · fronte e retro' : ''}${r.nota ? '<br><small>' + esc(r.nota) + '</small>' : ''}
      <button data-act="docric" data-b="${esc(r.base)}" data-l="${esc(r.label)}">📷 Carica ora</button></div>`).join('');
  }

  // ---------- elenco caricati ----------
  async function leggi() {
    if (carico || !navigator.onLine || !SRV.on()) return;
    carico = true;
    try { elenco = (await (await SRV.call('/api/documenti', { timeout: 10000 })).json()).items; errore = ''; }
    catch (e) { errore = e.message || 'errore'; }
    carico = false;
  }
  const fData = s => s ? new Date(s * 1000).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  // il nome del file porta nome e cognome del tecnico (passaporto_Francesco_Oddi.pdf) per non confondere i documenti di più persone
  const nomeFile = () => String((AUTH.user() || {}).name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const baseDi = n => {
    const b = norm(String(n).replace(/\.[^.]+$/, '')), p = String((AUTH.user() || {}).name || '').trim().split(/\s+/);
    for (const c of [norm(p.join(' ')), norm(p.slice(1).join(' '))]) if (c && b.endsWith('_' + c)) return b.slice(0, -(c.length + 1));     // riconosce anche i vecchi nomi col solo cognome
    return b;
  };

  // ---------- immagini → JPG ridotto, e PDF a più pagine ----------
  async function riduci(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('immagine non leggibile')); i.src = url; });
      const k = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((ok, ko) => cv.toBlob(b => b ? ok(b) : ko(new Error('conversione non riuscita')), 'image/jpeg', 0.9));
      return { blob, w, h };
    } finally { URL.revokeObjectURL(url); }
  }
  async function pdfDa(pagine) {                                   // una pagina per immagine JPEG, larghezza A4
    const enc = new TextEncoder(), parti = [], off = []; let len = 0;
    const push = b => { if (typeof b === 'string') b = enc.encode(b); parti.push(b); len += b.length; };
    const segna = i => { off[i] = len; };
    push('%PDF-1.4\n');
    segna(1); push('1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n');
    segna(2); push(`2 0 obj<</Type/Pages/Kids[${pagine.map((_, i) => (3 + i * 3) + ' 0 R').join(' ')}]/Count ${pagine.length}>>endobj\n`);
    for (let i = 0; i < pagine.length; i++) {
      const im = pagine[i], p = 3 + i * 3, c = p + 1, x = p + 2, W = 595, H = Math.round(595 * im.h / im.w), jpg = new Uint8Array(await im.blob.arrayBuffer());
      segna(p); push(`${p} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</Im0 ${x} 0 R>>>>/Contents ${c} 0 R>>endobj\n`);
      const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`; segna(c); push(`${c} 0 obj<</Length ${cs.length}>>stream\n${cs}\nendstream endobj\n`);
      segna(x); push(`${x} 0 obj<</Type/XObject/Subtype/Image/Width ${im.w}/Height ${im.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`); push(jpg); push('\nendstream endobj\n');
    }
    const tot = 2 + pagine.length * 3, xr = len; let t = `xref\n0 ${tot + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= tot; i++) t += String(off[i]).padStart(10, '0') + ' 00000 n \n';
    push(t + `trailer<</Size ${tot + 1}/Root 1 0 R>>\nstartxref\n${xr}\n%%EOF`);
    return new Blob(parti, { type: 'application/pdf' });
  }

  // ---------- caricamento ----------
  function datiDoc() {                                              // quale documento, come si chiama il file, quante pagine
    const k = tipoCorrente, t = TIPI.find(x => x[0] === k);
    const label = t ? t[1] : nomeAltro.trim(), base = t ? k : norm(nomeAltro);
    const r = ric().find(x => x.base === base);
    const lati = r ? r.lati : (pag[base] || (t ? t[3] : 'fb'));
    return { label, base, lati, daRichiesta: !!r };
  }
  async function invia(base, blob, ext) {
    await SRV.put(dirDoc(), base + '_' + nomeFile() + '.' + ext, blob);
    const e = evase(); for (const r of ric()) if (r.base === base && (r.lati !== 'fb' || ext === 'pdf')) e[r.id] = Date.now();
    localStorage.setItem('tec_ric_ev', JSON.stringify(e));
    elenco = null; await leggi(); await aggRic();
  }
  async function carica(file) {
    if (!navigator.onLine || !SRV.on()) { ui.msg = 'Per caricare un documento serve la rete: riprova quando sei collegato.'; render(); return; }
    busy(true);
    try {
      const pag = await riduci(file);
      if (pend) {                                                    // secondo scatto: unisco fronte e retro in un PDF
        const d = pend; pend = null;
        await invia(d.base, await pdfDa([d.fronte, pag]), 'pdf');
        ui.msg = 'Documento caricato (fronte e retro): ' + d.label + '.';
      } else {
        const d = datiDoc();
        if (!d.base) throw new Error('Scrivi prima che documento è.');
        if (d.lati === 'fb') { pend = { ...d, fronte: pag }; ui.msg = 'Fronte acquisito. Ora scatta il retro.'; }
        else { await invia(d.base, pag.blob, 'jpg'); ui.msg = 'Documento caricato: ' + d.label + '.'; }
      }
    } catch (e) { ui.msg = 'Errore: ' + (e.message || e); }
    busy(false); render();
  }

  // ---------- documentazione tecnica della trasferta: si naviga la cartella (sottocartelle comprese), niente elenchi chilometrici ----------
  const eDocTec = n => { const x = norm(n); return x === 'documentazione' || x === 'documentazione_tecnica'; };
  const lst = {}, cur = {}, radice = {};                         // lst[percorso] = {items, ts, err} · cur[uid] = cartella mostrata · radice[uid] = cartella «Documentazione»
  const dimen = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  async function leggiDir(p) {
    if (!navigator.onLine || !SRV.on()) { lst[p] = { items: (rj('tec_ls_' + p) || {}).items || [], err: 'serve la rete', ts: Date.now() }; return; }
    try {
      const j = await (await SRV.call('/api/list?path=' + encodeURIComponent(p), { timeout: 12000 })).json();
      lst[p] = { items: j.items || [], ts: Date.now() };
      try { localStorage.setItem('tec_ls_' + p, JSON.stringify({ items: lst[p].items })); } catch {}
    } catch (e) { lst[p] = { items: (rj('tec_ls_' + p) || {}).items || [], err: e.message, ts: Date.now() }; }
    if (ui.view === 'tv') render();
  }
  function dirDati(p) {                                           // elenco di una cartella (lo scarica la prima volta, poi lo riaggiorna ogni minuto)
    const x = lst[p];
    if (!x || Date.now() - x.ts > 60000) { lst[p] = { items: x ? x.items : (rj('tec_ls_' + p) || {}).items || [], ts: Date.now(), nuovo: !x }; leggiDir(p); }
    return lst[p];
  }
  const aperte = {};                                            // aperte[uid] = {percorso: true}: cartelle espanse nell'albero
  function tripBox(uid, base) {                                 // albero come il pannello laterale di Esplora file
    if (!base) return '';
    const dr = dirDati(base), roots = (dr.items || []).filter(i => i.dir && eDocTec(i.name));
    const titolo = '<b>📎 Documentazione tecnica</b>';
    if (!roots.length) return `<div class="box">${titolo}<br><small>${dr.err ? '⚠️ ' + esc(dr.err) : (dr.nuovo ? 'Carico…' : 'Il titolare non ha ancora creato la cartella «Documentazione» per questa trasferta.')}</small></div>`;
    const op = aperte[uid] = aperte[uid] || (Object.fromEntries(roots.map(r => [base + '/' + r.name, true])));
    const riga = (depth, html) => `<div class="alb" style="padding-left:${6 + depth * 16}px">${html}</div>`;
    const nodo = (p, nome, depth) => {
      const o = !!op[p];
      let h = riga(depth, `<a class="albn" data-act="tdtog" data-u="${esc(uid)}" data-p="${esc(p)}"><span class="chev">${o ? '▾' : '▸'}</span> 📁 <b>${esc(nome)}</b></a>`);
      if (o) {
        const x = dirDati(p), it = x.items || [];
        h += it.filter(i => i.dir).map(c => nodo(p + '/' + c.name, c.name, depth + 1)).join('');
        h += it.filter(i => !i.dir).map(f => riga(depth + 1, `<span class="albf"><a data-act="tdapri" data-p="${esc(p + '/' + f.name)}" data-n="${esc(f.name)}">📄 ${esc(f.name)}</a><small> · ${dimen(f.size)}</small></span><button class="sec small albd" data-act="tddown" data-p="${esc(p + '/' + f.name)}" data-n="${esc(f.name)}" title="Scarica">⬇</button>`)).join('');
        if (!it.length) h += riga(depth + 1, `<small>${x.nuovo ? 'Carico…' : 'Cartella vuota'}</small>`);
        if (x.err) h += riga(depth + 1, '<small>⚠️ ' + esc(x.err) + '</small>');
      }
      return h;
    };
    return `<div class="box">${titolo}<small> · tocca una cartella per aprirla, un file per aprirlo, ⬇ per scaricarlo</small>
      <style>.alb{display:flex;align-items:center;gap:6px;padding-top:7px;padding-bottom:7px;border-bottom:1px solid rgba(255,255,255,.06)}.albn{flex:1;cursor:pointer}.chev{display:inline-block;width:14px;color:var(--verde)}.albf{flex:1;word-break:break-word}.albf a{cursor:pointer}.albd{width:auto;margin:0;padding:6px 12px}</style>
      ${roots.map(r => nodo(base + '/' + r.name, r.name, 0)).join('')}
      <small>Per aprire o scaricare serve la rete.</small></div>`;
  }
  async function scarica(p, n, apri) {
    if (!navigator.onLine || !SRV.on()) { ui.msg = 'Per aprire il documento serve la rete.'; render(); return; }
    const w = apri ? window.open('', '_blank') : null;
    busy(true);
    try {
      const b = await (await SRV.call('/api/file?path=' + encodeURIComponent(p), { timeout: 120000 })).blob();
      const url = URL.createObjectURL(b);
      if (apri && w) w.location = url;
      else { const a = document.createElement('a'); a.href = url; a.download = n; document.body.appendChild(a); a.click(); a.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } catch (e) { if (w) w.close(); ui.msg = 'Errore: ' + (e.message || e); }
    busy(false); render();
  }

  // ---------- schermata «I miei documenti» ----------
  async function view() {
    if (elenco === null) leggi().then(() => { if (ui.view === 'doc') render(); });
    const R = ric(), eDoc = x => /\.(jpe?g|pdf)$/i.test(x.name);
    const ha = n => (elenco || []).find(x => eDoc(x) && baseDi(x.name) === n);
    const rich = k => R.find(r => r.base === k);
    const bott = (k, lati) => `<div class="row"><button class="sec" data-act="docfoto" data-k="${k}" data-s="cam">📷 Fotocamera</button><button class="sec" data-act="docfoto" data-k="${k}" data-s="gal">🖼 Galleria</button></div>`;
    const riga = ([k, t, ic, l0]) => { const d = ha(k), r = rich(k), lati = r ? r.lati : (pag[k] || l0);
      return `<div class="box"><b>${ic} ${t}</b>${r ? ' <small style="color:#ef4444">· richiesto dal titolare</small>' : ''}<br><small>${d ? '✅ caricato il ' + fData(d.mtime) : (elenco === null ? '…' : 'non ancora caricato')} · ${lati === 'fb' ? 'fronte e retro' : 'una pagina'}</small>
      ${bott(k, lati)}
      ${!r ? `<button class="sec small" data-act="docpag" data-k="${k}">${lati === 'fb' ? 'Cambia: solo una pagina' : 'Cambia: fronte e retro'}</button>` : ''}</div>`; };
    const altri = (elenco || []).filter(x => !TIPI.some(([k]) => baseDi(x.name) === k));
    const rAltri = R.filter(r => !TIPI.some(([k]) => k === r.base));
    const prossimo = pend ? `<div class="box" style="border:2px solid var(--verde)"><b>✅ Fronte acquisito: ${esc(pend.label)}</b><br><small>Ora scatta il retro: i due lati vengono uniti in un solo PDF.</small>
      <div class="row"><button data-act="docretro" data-s="cam">📷 Fotocamera</button><button class="sec" data-act="docretro" data-s="gal">🖼 Galleria</button></div><button class="sec small" data-act="docannulla">Annulla</button></div>` : '';
    return `<h1>🪪 I miei documenti</h1>
    <small>Foto dei tuoi documenti per l'azienda. Le possono vedere solo il titolare e gli amministratori. Se ne carichi una nuova, sostituisce la precedente.</small>
    ${prossimo}${TIPI.map(riga).join('')}
    <div class="box"><b>📄 Altro documento</b>
      <input type="text" id="docnome" placeholder="Che documento è? (es. patente, visto)" value="${esc(nomeAltro)}" maxlength="40" autocomplete="off">
      ${rAltri.length ? '<small style="color:#ef4444">Richiesti: ' + rAltri.map(r => esc(r.label)).join(', ') + '</small><br>' : ''}
      ${altri.length ? '<small>Già caricati: ' + altri.map(x => esc(baseDi(x.name).replace(/_/g, ' ')) + ' (' + fData(x.mtime) + ')').join(', ') + '</small>' : ''}
      <small>${(pag[norm(nomeAltro)] || 'fb') === 'fb' ? 'fronte e retro' : 'una pagina'}</small>
      ${bott('altro')}
      <button class="sec small" data-act="docpag" data-k="altro">${(pag[norm(nomeAltro)] || 'fb') === 'fb' ? 'Cambia: solo una pagina' : 'Cambia: fronte e retro'}</button></div>
    ${errore ? '<div class="msg">⚠️ ' + esc(errore) + '</div>' : ''}
    <small>📷 Fotocamera usa la fotocamera del telefono a piena qualità: appoggia il documento su un piano scuro, con buona luce e senza riflessi, e inquadralo per intero. 🖼 Galleria serve per una foto già scattata. Serve la rete per caricare.</small>
    <button class="sec" data-act="docback" style="margin-top:14px">← Indietro</button>`;
  }
  const actions = {
    docopen() { elenco = null; ui.view = 'doc'; },
    docback() { pend = null; ui.view = 'home'; },
    docfoto(el) {
      const inp = document.getElementById('docnome'); if (inp) nomeAltro = inp.value;
      tipoCorrente = el.dataset.k; sorg = el.dataset.s || 'cam';
      if (tipoCorrente === 'altro' && !norm(nomeAltro)) { ui.msg = 'Scrivi prima che documento è.'; return; }
      pend = null; document.getElementById(sorg === 'gal' ? 'docin' : 'docinc').click(); return false;
    },
    docpag(el) { const inp = document.getElementById('docnome'); if (inp) nomeAltro = inp.value; const k = el.dataset.k === 'altro' ? norm(nomeAltro) : el.dataset.k; if (!k) { ui.msg = 'Scrivi prima che documento è.'; return; } const t = TIPI.find(x => x[0] === k), cur = pag[k] || (t ? t[3] : 'fb'); pag[k] = cur === 'fb' ? '1' : 'fb'; },
    docretro(el) { sorg = el.dataset.s || sorg; document.getElementById(sorg === 'gal' ? 'docin' : 'docinc').click(); return false; },
    docannulla() { pend = null; },
    docric(el) {                                                    // dal riquadro rosso in home: si parte subito dalla fotocamera
      const b = el.dataset.b, t = TIPI.find(x => x[0] === b);
      tipoCorrente = t ? b : 'altro'; if (!t) nomeAltro = el.dataset.l; pend = null; elenco = null; ui.view = 'doc'; sorg = 'cam';
      render(); setTimeout(() => { try { document.getElementById('docinc').click(); } catch {} }, 0); return false;
    },
    tdtog(el) { const o = aperte[el.dataset.u] = aperte[el.dataset.u] || {}; o[el.dataset.p] = !o[el.dataset.p]; },
    tdnav(el) { cur[el.dataset.u] = el.dataset.p; if (el.dataset.r) radice[el.dataset.u] = el.dataset.p; },
    tdsu(el) { if (el.dataset.p === '') { delete cur[el.dataset.u]; delete radice[el.dataset.u]; } else cur[el.dataset.u] = el.dataset.p; },
    tdapri(el) { scarica(el.dataset.p, el.dataset.n, true); return false; },
    tddown(el) { scarica(el.dataset.p, el.dataset.n, false); return false; }
  };
  document.addEventListener('input', e => { if (e.target.id === 'docnome') nomeAltro = e.target.value; });
  document.addEventListener('change', e => { if (e.target.id !== 'docin' && e.target.id !== 'docinc') return; const f = e.target.files[0]; e.target.value = ''; if (f) carica(f); });
  return { view, actions, banner, aggRic, tripBox };
})();
