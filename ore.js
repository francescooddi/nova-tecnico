'use strict';
/* Nova Tecnici — foglio ore di una trasferta (Technical Intervention Report).
   Dati nella commessa (t.ore), firma del cliente a schermo, PDF compilato su due modelli: Fosber e Nova.
   Usa le funzioni di app.js (tGet, tPut, mutate, bGet, bPut, ui, esc, clean, ...) solo al momento dell'uso. */

const ORE = (() => {
  const ME = () => (typeof AUTH !== 'undefined' && AUTH.user()) || { username: '', name: 'Tecnico' };
  // ---------- firma del tecnico ----------
  // Firma salvata: file firma.png nella cartella del tecnico sul server (copia anche nel telefono). Se c'è, si usa in automatico.
  const fKey = () => 'ftec:' + ME().username, fFlag = () => 'tec_fsv_' + ME().username;
  const fDir = () => 'Tecnici/' + (ME().folder || clean(ME().name));
  const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  let fControllata = false;
  async function firmaSalvata() {
    let b = await bGet(fKey());
    if (!b && !fControllata && SRV.on() && navigator.onLine) {
      try {
        const r = await SRV.call('/api/file?path=' + encodeURIComponent(fDir() + '/firma.png'), { timeout: 8000 });
        b = new Blob([await r.arrayBuffer()], { type: 'image/png' }); await bPut(fKey(), b); lsSet(fFlag(), '1'); fControllata = true;
      } catch (e) { if (e.status === 404) fControllata = true; }
    }
    return b || null;
  }
  async function firmaInvia() {                      // porta sul server la firma salvata, se non c'è ancora
    if (lsGet(fFlag()) !== '0' || !SRV.on() || !navigator.onLine) return;
    const b = await bGet(fKey()); if (!b) return;
    try { await SRV.put(fDir(), 'firma.png', b); lsSet(fFlag(), '1'); } catch (e) { if (e.status === 403) lsSet(fFlag(), '1'); }
  }
  async function firmaSalva(blob) {
    await bPut(fKey(), blob); lsSet(fFlag(), '0'); fControllata = true;
    await firmaInvia();
  }
  const NOTE = ['Travel', 'Installation', 'Supervision', 'Programming', 'Debugging', 'Site survey', 'Other'];
  const PER_PAGINA = 10;
  const H = 841.89;

  // Due modelli PDF. dy = spostamento verticale del blocco firme rispetto al modello Fosber.
  const LAYOUT = {
    fosber: { tpl: 'modello_fosber.pdf', dy: 0, jobsX: 125.52, intestazione: true, extra: true },
    nova:   { tpl: 'modello_nova.pdf',   dy: -51.05, jobsX: 97.2, intestazione: false, extra: false }
  };

  // ---------- date e orari ----------
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDay = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const fmtData = s => { const [y, m, d] = s.split('-').map(Number); return `${d}/${m}/${y}`; };
  const GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const etichetta = s => `${GG[parse(s).getDay()]} ${fmtData(s)}`;
  const tm = s => s ? (+s.slice(0, 2)) * 60 + (+s.slice(3)) : null;
  const fmtOra = s => s ? (s === '00:00' ? '00:00' : `${+s.slice(0, 2)}:${s.slice(3)}`) : '';
  // orari più usati: partono già impostati nei giorni nuovi
  const TIPICO = { a1: '08:00', b1: '12:30', a2: '13:30', b2: '17:30' };
  const ORARI = (() => { const o = []; for (let h = 0; h < 24; h++) for (const m of ['00', '30']) o.push(`${String(h).padStart(2, '0')}:${m}`); return o; })();

  function minuti(g) {
    let tot = 0;
    // giornata continua: solo "Da" iniziale e "A" finale (senza pausa) = un unico intervallo
    const coppie = (!g.b1 && !g.a2 && g.a1 && g.b2) ? [[g.a1, g.b2]] : [[g.a1, g.b1], [g.a2, g.b2]];
    for (const [a, b] of coppie) {
      const x = tm(a), y = tm(b);
      if (x == null || y == null || x === y) continue;
      tot += y > x ? y - x : y + 1440 - x;          // fine alle 00:00 = mezzanotte
    }
    return tot;
  }
  const fmtOre = m => m ? String(Math.round(m / 60 * 100) / 100) : '';

  // ---------- preferenze comode (ultimo tecnico / layout usati) ----------
  const pref = {
    get(k, def) { try { return localStorage.getItem('nc_' + k) || def; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem('nc_' + k, v); } catch (e) { /* niente */ } }
  };
  // Dati dal nome della cartella assegnata dal titolare: «BES 26 50960_CLIENTE_[STATO]_Referente»
  // (lo stato, a volte assente, si ignora: il tipo di trasferta lo sceglie il tecnico). Se il nome non segue lo schema non si compila nulla.
  function datiCartella(path) {
    const nome = String(path || '').split('/').filter(Boolean).pop() || '';
    const p = nome.split('_').map(s => s.trim()).filter(Boolean), m = p[0] && /^BES\s*(\d{2})\s*(\d+)/i.exec(p[0]);
    if (!m || p.length < 2) return {};
    const ult = p.length >= 3 ? p[p.length - 1] : '', stato = p.length === 3 && /^[A-Z]{2,3}$/.test(ult);   // «BES_Cliente_IR»: l'ultimo pezzo è lo stato, non il referente
    return { bes: `BES ${m[1]} ${m[2]}`, cliente: p[1], contatto: stato ? '' : ult };
  }
  const cartellaDi = t => { try { const m = typeof AUTH !== 'undefined' && AUTH.trips().find(q => q.uid === t.sid); return (m && m.cartella_tecnico) || t.sdir || ''; } catch (e) { return t.sdir || ''; } };
  const nuovaOre = () => ({
    cliente: '', contatto: '', extra: [], jobs: '', bes: '', garanzia: '', safety: '',
    tecnicoUser: ME().username, tecnicoNome: ME().name, layout: 'fosber',
    giorni: [], skip: [], firma: null, dataFirma: ''
  });

  // giorno nuovo: feriale con gli orari tipici; sabato e domenica vuoti (se non lo aggiungi tu a mano)
  const nuovoGiorno = (d, forza) => { const w = parse(d).getDay(); return { d, ...((forza || (w !== 0 && w !== 6)) ? TIPICO : { a1: '', b1: '', a2: '', b2: '' }), n: '', x: '' }; };

  // Crea (se manca) la sezione ore e aggiunge tutti i giorni dall'avvio della commessa a oggi.
  function ensure(t) {
    let ch = false;
    if (!t.ore) { t.ore = nuovaOre(); ch = true; }
    const o = t.ore;
    if (!o.tecnicoUser) { o.tecnicoUser = ME().username; o.tecnicoNome = ME().name; ch = true; }
    const lay = t.rtype === 'nova' ? 'nova' : 'fosber';
    if (o.layout !== lay) { o.layout = lay; ch = true; }
    if (o.jobs && t.luogo && o.jobs === t.luogo) { o.jobs = ''; ch = true; }      // «Jobs» è il macchinario della linea: lo scrive il tecnico (prima si riempiva da solo col luogo della trasferta)
    const cd = datiCartella(cartellaDi(t));                    // Customer / Contact / BES vengono dal nome della cartella assegnata dal titolare: il tecnico non li modifica
    o.auto = o.auto || {};
    for (const k of ['cliente', 'contatto', 'bes']) {
      const v = cd[k]; if (!v) continue;
      if (o[k] !== v) { o[k] = v; ch = true; }
      if (o.auto[k] !== v) { o.auto[k] = v; ch = true; }
    }
    const oggi = iso(new Date()), start = (t.inizio && t.inizio <= oggi) ? t.inizio : iso(new Date(t.created));
    const have = new Set(o.giorni.map(g => g.d)), skip = new Set(o.skip);
    let d = start, n = 0;
    while (d <= oggi && n++ < 800) {
      if (!have.has(d) && !skip.has(d)) { o.giorni.push(nuovoGiorno(d)); ch = true; }
      d = addDay(d, 1);
    }
    o.giorni.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
    return ch;
  }
  let coda = Promise.resolve();
  const upd = fn => {
    const id = ui.oid;
    coda = coda.then(() => mutate(id, t => { ensure(t); fn(t.ore, t); t.mod = Date.now(); t.omod = t.mod; })).catch(() => {});
    return coda;
  };

  // ---------- schermata ----------
  const opzioni = sel => `<option value="">—</option>` + ORARI.map(o => `<option value="${o}"${o === sel ? ' selected' : ''}>${fmtOra(o)}</option>`).join('');
  const seg = (k, v, tx, cur) => `<button class="sec small seg${cur === v ? ' on' : ''}" data-act="oreset" data-k="${k}" data-v="${v}">${tx}</button>`;

  // giorno di viaggio: solo inizio e fine (se per vecchi dati ci sono anche gli altri due orari, restano visibili)
  const viaggio2 = g => g.n === 'Travel' && !g.a2 && !g.b2;

  // ---------- giorni passati: chiusi, e avviso se mai controllati ----------
  // Un giorno passato è «non controllato» se il tecnico non l'ha mai aperto né modificato (g.ok) e ha ancora
  // i valori messi dall'app: orario standard nei feriali, vuoto nel fine settimana, senza nota.
  // Se il tecnico l'aveva già cambiato (anche prima di questa versione) conta come controllato.
  const aperti = new Set();                                  // giorni passati riaperti a mano (solo finché resti nella schermata)
  const passato = g => g.d < iso(new Date());
  const automatico = g => {
    if (g.n || g.x) return false;
    const w = parse(g.d).getDay(), fer = w !== 0 && w !== 6;
    return fer ? (g.a1 === TIPICO.a1 && g.b1 === TIPICO.b1 && g.a2 === TIPICO.a2 && g.b2 === TIPICO.b2) : !(g.a1 || g.b1 || g.a2 || g.b2);
  };
  const nonControllato = g => passato(g) && !g.ok && automatico(g);
  const nonControllati = t => ((t && t.ore && t.ore.giorni) || []).filter(nonControllato);
  // prima di dare il rapporto (server, cliente, firma, report unico): se ci sono giorni non controllati chiede conferma
  function confermaRilascio(t) {
    const nc = nonControllati(t);
    if (!nc.length) return true;
    return confirm(`⚠️ Ore non controllate\n\nNon hai controllato ${nc.length === 1 ? 'il giorno' : 'i giorni'}: ${nc.map(g => etichetta(g.d)).join(', ')}.\n\nSei sicuro di rilasciare il rapporto ore?`);
  }

  function cardGiorno(g) {
    const m = minuti(g), isOther = g.n === 'Other';
    if (passato(g) && !aperti.has(g.d)) {
      const nota = g.n === 'Other' ? (g.x || 'Other') : g.n;
      const orari = viaggio2(g) ? [g.a1, g.b1] : [g.a1, g.b1, g.a2, g.b2];
      const fasce = [];
      for (let i = 0; i < orari.length; i += 2) if (orari[i] || orari[i + 1]) fasce.push(`${fmtOra(orari[i]) || '—'}–${fmtOra(orari[i + 1]) || '—'}`);
      return `<div class="box day chiuso" id="dc-${g.d}" data-act="oreapri" data-d="${g.d}">
      <div class="dayh"><b>${etichetta(g.d)}</b><span>${m ? `Ore: <b>${fmtOre(m)}</b>` : '<small>nessuna ora</small>'}</span><span class="frec">▾</span></div>
      <small>${[nota ? esc(nota) : '', fasce.join(' · ')].filter(Boolean).join(' · ') || 'Nessun orario inserito'}</small>
      ${nonControllato(g) ? '<div class="nc">⚠️ Giorno non controllato: aprilo e verifica</div>' : ''}
    </div>`;
    }
    return `<div class="box day" id="dc-${g.d}">
      <div class="dayh"><b>${etichetta(g.d)}</b><label class="dcal" title="Cambia la data">📅<input type="date" data-d="${g.d}" data-k="d" value="${g.d}"></label><span id="ho-${g.d}"${m ? '' : ' hidden'}>Ore: <b id="h-${g.d}">${fmtOre(m)}</b></span>
        ${passato(g) ? `<a class="frec" data-act="orechiudi" data-d="${g.d}" title="Chiudi il giorno">▴</a>` : ''}<a class="x" data-act="oredel" data-d="${g.d}" title="Togli il giorno">✕</a></div>
      ${viaggio2(g) ? `<div class="tgrid"><label>Inizio viaggio<select data-d="${g.d}" data-k="a1">${opzioni(g.a1)}</select></label>
        <label>Fine viaggio<select data-d="${g.d}" data-k="b1">${opzioni(g.b1)}</select></label></div>${g.a1 && !g.b1 ? '<small id="vh-' + g.d + '">Viaggio in corso: le ore si calcolano quando scrivi l\'ora di arrivo.</small>' : ''}` : `<div class="tgrid">
        <label>Da<select data-d="${g.d}" data-k="a1">${opzioni(g.a1)}</select></label>
        <label>A<select data-d="${g.d}" data-k="b1">${opzioni(g.b1)}</select></label>
        <label>Da<select data-d="${g.d}" data-k="a2">${opzioni(g.a2)}</select></label>
        <label>A<select data-d="${g.d}" data-k="b2">${opzioni(g.b2)}</select></label>
      </div>
      <button class="sec small" data-act="oretipo" data-d="${g.d}">⏱ Orario standard</button>`}
      <label>Notes<select data-d="${g.d}" data-k="n"><option value="">—</option>${NOTE.map(n => `<option${n === g.n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <input type="text" data-d="${g.d}" data-k="x" id="x-${g.d}" placeholder="Scrivi la nota" autocomplete="off" value="${esc(g.x)}"${isOther ? '' : ' hidden'}>
    </div>`;
  }

  async function view() {
    const id = ui.oid;
    const t = await tGet(id);
    if (!t) { ui.view = 'home'; return viewHome(); }
    if (ensure(t)) await tPut(t);
    const o = t.ore, firmata = !!o.firma, fosber = o.layout === 'fosber';
    const fs = await firmaSalvata(), ft = o.firmaTec ? await bGet(o.firmaTec) : null, SU = await statoUnico(t);
    return `<h1>⏱ Ore di lavoro</h1>
    <small>${esc(t.name)} · ${t.rtype === 'nova' ? 'modello Nova' : 'modello Fosber'}</small>
    <div class="box">
      <label>Customer<input type="text" value="${esc(o.cliente || t.name)}" disabled></label>
      ${o.auto && (o.auto.cliente || o.auto.contatto || o.auto.bes) ? '<small>Customer, Contact e BES sono presi dal nome della cartella assegnata dal titolare e non si modificano.</small>' : ''}
      <label>Contact<input type="text" data-f="contatto" value="${esc(o.contatto)}" ${o.auto && o.auto.contatto ? 'disabled' : ''} placeholder="Nome del referente" autocapitalize="words" autocomplete="off"></label>
      <label>Names of technicians</label>
      <div class="chips"><span class="chip">${esc(o.tecnicoNome)}</span></div>
      ${o.extra.length ? `<div class="chips">${o.extra.map((n, i) => `<span class="chip">${esc(n)} <a data-act="oretecdel" data-i="${i}">✕</a></span>`).join('')}</div>` : ''}
      <div class="row"><input type="text" id="tecnew" placeholder="Aggiungi un altro tecnico" autocapitalize="words" autocomplete="off"><button class="sec small" data-act="oretecadd" style="flex:0 0 38%">Aggiungi</button></div>
      <label>Jobs<input type="text" data-f="jobs" value="${esc(o.jobs)}" placeholder="es. Linea 2 – quadro principale" autocomplete="off"></label>
      ${fosber ? `<label>N. BES (facoltativo)<input type="text" data-f="bes" value="${esc(o.bes)}" ${o.auto && o.auto.bes ? 'disabled' : ''} placeholder="es. BES 26 38355" autocomplete="off"></label>
      <label>Warranty</label>
      <div class="row">${seg('garanzia', 'si', 'Yes', o.garanzia)}${seg('garanzia', 'no', 'No', o.garanzia)}</div>
      <label>Safety inspection</label>
      <div class="row">${seg('safety', 'ok', 'OK', o.safety)}${seg('safety', 'notok', 'NOT OK', o.safety)}</div>` : ''}
    </div>
    <button class="sec" data-act="oreday">+ Aggiungi giorno</button>
    ${o.giorni.slice().reverse().map(cardGiorno).join('')}
    <div class="box">
      <small>Firma del tecnico</small>
      ${fs ? `<div class="sigprev"><img src="${thumb(fs)}" alt="Firma"></div><small>Firma salvata: viene usata in automatico.</small>` : ft ? `<div class="sigprev"><img src="${thumb(ft)}" alt="Firma"></div>` : '<small>Non ancora firmato.</small>'}
      ${fs ? '' : `<button data-act="oretfirma">✍️ ${ft ? 'Rifai la firma del tecnico' : 'Firma del tecnico'}</button>
      <button class="sec" data-act="oretfile">🖼 Carica la firma da un'immagine</button>`}
      ${!fs && ft ? '<button class="sec" data-act="oresalvafirma">💾 Salva come mia firma permanente</button>' : ''}
    </div>
    <div class="box">
      <small>Firma del cliente</small>
      ${firmata ? `<div class="sigprev"><img src="${await sigUrl(o.firma)}" alt="Firma"></div><small>Data firma: ${fmtData(o.dataFirma)}</small>` : '<small>Non ancora firmato.</small>'}
      <button data-act="orefirma">✍️ ${firmata ? 'Rifai la firma del cliente' : 'Firma del cliente'}</button>
    </div>
    <div class="box">
      <small><b>1 · Copia per il cliente</b>: crea il PDF con i dati e le firme di adesso e apre l'invio (email, WhatsApp…). Non lo salva sul server: puoi darlo subito, anche prima di aver inserito il viaggio di ritorno.</small>
      <button class="sec" data-act="orepdf">📤 ${firmata ? 'Invia copia firmata al cliente' : 'Invia copia al cliente (senza firma)'}</button>
    </div>
    <div class="box">
      <small><b>2 · Salva sul server</b>: mette il PDF nella cartella della trasferta su OneDrive. Si fa quando vuoi, anche il giorno dopo con le ore del viaggio di ritorno: il file sul server si aggiorna e la firma resta.</small>
      ${t.rep ? `<small>${t.rep.sv ? (t.omod && t.omod > (t.rep.omod || 0) ? '⚠️ Ci sono modifiche non ancora salvate sul server.' : '✅ Salvato sul server.') : '⏳ Salvataggio in attesa di rete.'}</small>` : '<small>Non ancora salvato sul server.</small>'}
      <button data-act="oresrv">💾 ${t.rep ? 'Aggiorna sul server' : 'Salva sul server'}</button>
    </div>
    ${boxUnico(t, SU)}
    <button class="sec" data-act="oreback" style="margin-top:14px">← Indietro</button>`;
  }
  async function sigUrl(key) { const b = await bGet(key); return b ? thumb(b) : ''; }

  // ---------- modifiche dal modulo ----------
  document.addEventListener('input', e => {
    const el = e.target;
    if (ui.view !== 'ore') return;
    if (el.dataset.f) {
      const k = el.dataset.f, v = el.value;
      upd((o, t) => { if (k === '__name' || k === 'cliente') return; if ((k === 'contatto' || k === 'bes') && o.auto && o.auto[k]) return; o[k] = v; });      // nomi e dati presi dalla cartella: non modificabili dal tecnico
    } else if (el.dataset.k === 'x') {
      const d = el.dataset.d, v = el.value;
      upd(o => { const g = o.giorni.find(x => x.d === d); if (g) { g.x = v; g.ok = true; } });
    }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (ui.view !== 'ore' || !el.dataset.k) return;
    if (el.tagName === 'INPUT' && el.dataset.k === 'd') { actions.oredata(el).then(() => render()); return; }
    if (el.tagName !== 'SELECT') return;
    const d = el.dataset.d, k = el.dataset.k, v = el.value;
    const pr = upd(o => {
      const g = o.giorni.find(x => x.d === d); if (!g) return;
      if (k === 'n') {
        if (v === 'Travel' && g.n !== 'Travel') {
          g.bk = { a1: g.a1, b1: g.b1, a2: g.a2, b2: g.b2 };                       // si ricordano gli orari di prima, nel caso cambi idea
          const tip = g.a1 === TIPICO.a1 && g.b1 === TIPICO.b1 && g.a2 === TIPICO.a2 && g.b2 === TIPICO.b2;
          g.b1 = '';                                                               // l'ora di arrivo non c'è ancora: niente totale finché non la scrivi tu
          if (tip) g.a1 = '';                                                      // orari standard mai toccati: il viaggio parte vuoto
          g.a2 = ''; g.b2 = '';
        } else if (v !== 'Travel' && g.n === 'Travel' && g.bk) {
          if (!g.a1 && !g.b1) { g.a1 = g.bk.a1; g.b1 = g.bk.b1; g.a2 = g.bk.a2; g.b2 = g.bk.b2; }
          delete g.bk;
        }
      }
      g[k] = v; g.ok = true;                                                       // toccato dal tecnico: controllato
      const h = document.getElementById('h-' + d); if (h) h.textContent = fmtOre(minuti(g));
      const ho = document.getElementById('ho-' + d); if (ho) ho.hidden = !minuti(g);
      const vh = document.getElementById('vh-' + d); if (vh && g.b1) vh.remove();
    });
    if (k === 'n') { const y = window.scrollY; pr.then(() => render()).then(() => window.scrollTo(0, y)); }
    if (k === 'n') { const x = document.getElementById('x-' + d); if (x) { x.hidden = v !== 'Other'; if (v === 'Other') x.focus(); } }
  });

  // ---------- finestre a tutto schermo ----------
  const blocca = on => { document.body.style.overflow = on ? 'hidden' : ''; };

  function chiediFirma(titolo) {
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.className = 'ov';
      ov.innerHTML = `<div class="fbox"><h1>${titolo || 'Firma del cliente'}</h1><small>Firma nel riquadro con il dito.</small>
        <canvas id="sigc"></canvas>
        <div class="row"><button class="sec" id="sgClr">Cancella</button><button class="sec" id="sgNo">Annulla</button></div>
        <button id="sgOk">Conferma firma</button></div>`;
      document.body.appendChild(ov); blocca(true);
      const cv = ov.querySelector('#sigc'), dpr = Math.max(1, window.devicePixelRatio || 1);
      const r = cv.getBoundingClientRect();
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      const g = cv.getContext('2d');
      g.scale(dpr, dpr); g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0a0a23'; g.fillStyle = '#0a0a23';
      let down = false, lx = 0, ly = 0, box = null;
      const pos = ev => { const b = cv.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top]; };
      const grow = (x, y) => { box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]; };
      cv.addEventListener('pointerdown', ev => { ev.preventDefault(); try { cv.setPointerCapture(ev.pointerId); } catch (e) { /* ok */ } down = true; [lx, ly] = pos(ev); grow(lx, ly); g.beginPath(); g.arc(lx, ly, 1.1, 0, 7); g.fill(); });
      cv.addEventListener('pointermove', ev => {
        if (!down) return; ev.preventDefault();
        const [x, y] = pos(ev);
        g.beginPath(); g.moveTo(lx, ly); g.lineTo(x, y); g.stroke(); grow(x, y); lx = x; ly = y;
      });
      const up = () => { down = false; };
      cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
      cv.addEventListener('touchmove', ev => ev.preventDefault(), { passive: false });   // iPhone: niente scorrimento mentre si firma
      const chiudi = v => { ov.remove(); blocca(false); resolve(v); };
      ov.querySelector('#sgClr').onclick = () => { g.clearRect(0, 0, cv.width, cv.height); box = null; };
      ov.querySelector('#sgNo').onclick = () => chiudi(null);
      ov.querySelector('#sgOk').onclick = () => {
        if (!box || (box[2] - box[0] < 8 && box[3] - box[1] < 8)) return;
        const p = 6, x0 = Math.max(0, (box[0] - p) * dpr), y0 = Math.max(0, (box[1] - p) * dpr);
        const x1 = Math.min(cv.width, (box[2] + p) * dpr), y1 = Math.min(cv.height, (box[3] + p) * dpr);
        const out = document.createElement('canvas'); out.width = Math.max(1, Math.round(x1 - x0)); out.height = Math.max(1, Math.round(y1 - y0));
        out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
        out.toBlob(b => chiudi(b), 'image/png');
      };
    });
  }

  // "PDF pronto": i pulsanti Condividi/Apri partono da un tocco dell'utente (necessario su iPhone)
  function mostraPdf(blob, nome) {
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.innerHTML = `<div class="fbox"><h1>📄 PDF pronto</h1><small>${esc(nome)}</small>
      <button id="pdShare">📤 Condividi / Salva</button>
      <button class="sec" id="pdOpen">👁 Apri anteprima</button>
      <button class="sec" id="pdClose">Chiudi</button></div>`;
    document.body.appendChild(ov); blocca(true);
    const f = new File([blob], nome, { type: 'application/pdf' });
    ov.querySelector('#pdShare').onclick = () => {
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        navigator.share({ files: [f], title: nome }).catch(e => { if (e.name !== 'AbortError') scarica(f); });
      } else scarica(f);
    };
    ov.querySelector('#pdOpen').onclick = () => { window.open(URL.createObjectURL(f), '_blank'); };
    ov.querySelector('#pdClose').onclick = () => { ov.remove(); blocca(false); };
  }
  function scarica(f) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  // ---------- PDF ----------
  const pulisci = s => String(s ?? '').replace(/[^\x20-\x7E -ÿ–—‘’“”€•…]/g, '?').replace(/\s+/g, ' ').trim();
  const cacheFile = {};
  const carica = async (f) => cacheFile[f] || (cacheFile[f] = await (await fetch(f)).arrayBuffer());

  async function buildPdf(t, opts) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const o = t.ore, L = LAYOUT[o.layout] || LAYOUT.fosber, dy = L.dy;
    const tmpl = await PDFDocument.load(await carica(L.tpl));
    const out = await PDFDocument.create();
    const fB = await out.embedFont(StandardFonts.HelveticaBold);
    const fBI = await out.embedFont(StandardFonts.HelveticaBoldOblique);
    const fR = await out.embedFont(StandardFonts.Helvetica);
    const sig = o.firma ? await out.embedPng(await (await bGet(o.firma)).arrayBuffer()) : null;
    const fT = (await firmaSalvata()) || (o.firmaTec ? await bGet(o.firmaTec) : null);
    const sigTec = fT ? await out.embedPng(await fT.arrayBuffer()) : null;
    const nero = rgb(0, 0, 0), bianco = rgb(1, 1, 1);
    const giorni = (opts && opts.righe) || o.giorni, pagine = Math.max(1, Math.ceil(giorni.length / PER_PAGINA));
    const tecnici = (opts && opts.tecnici) || [o.tecnicoNome || ME().name, ...o.extra].join(', ');

    for (let p = 0; p < pagine; p++) {
      const [pg] = await out.copyPages(tmpl, [0]);
      out.addPage(pg);
      const tx = (s, x, base, font, size, maxW) => {          // base = distanza dall'alto della pagina, in punti
        s = pulisci(s); if (!s) return;
        let sz = size;
        if (maxW) while (sz > 6 && font.widthOfTextAtSize(s, sz) > maxW) sz -= 0.25;
        pg.drawText(s, { x, y: H - base, size: sz, font, color: nero });
      };
      if (L.intestazione) {                                    // modello Fosber: testo dell'intestazione
        const head = 'CUSTOMER CARE DEPARTMENT', hs = 167.9 / fB.widthOfTextAtSize(head, 1);
        pg.drawText(head, { x: 313.95, y: H - (27.38 + 0.905 * hs), size: hs, font: fB, color: nero });
      }
      tx(o.cliente || t.name, 115.3, 134.5, fBI, 10, 330);
      if (L.extra) tx(o.bes, 455.85, 134.5, fBI, 10, 104);
      tx(o.contatto, 105.87, 146.5, fBI, 10, 340);
      tx(tecnici, 174.22, 158.5, fBI, 10, 380);
      tx(o.jobs, L.jobsX, 170.5, fB, 10, 320);
      if (L.extra) {
        if (o.garanzia === 'si') tx('X', 519.5, 182.5, fB, 10);
        if (o.garanzia === 'no') tx('X', 548.3, 182.5, fB, 10);
      }

      const righe = giorni.slice(p * PER_PAGINA, (p + 1) * PER_PAGINA);
      righe.forEach((g, r) => {
        const base = 206.5 + 13.95 * r;
        tx(fmtData(g.d), 62.55, base, fR, 10.5);
        [[g.a1, 122.75], [g.b1, 165.25], [g.a2, 207.75], [g.b2, 250.35]].forEach(([v, x]) => tx(fmtOra(v), x, base, fB, 10));
        tx(g.nn !== undefined ? g.nn : (g.n === 'Other' ? g.x : g.n), 292.85, base + 1.9, fB, 10, 212);
        tx(g.hh !== undefined ? g.hh : fmtOre(minuti(g)), 512.55, base, fB, 10);
      });

      if (L.extra) {                                           // safety (solo modello Fosber)
        const box = (x, on) => {
          pg.drawRectangle({ x, y: H - 356.8, width: 7, height: 7, borderColor: nero, borderWidth: 0.8 });
          if (on) {
            pg.drawLine({ start: { x: x + 1.3, y: H - 353.2 }, end: { x: x + 3, y: H - 355.3 }, thickness: 1, color: nero });
            pg.drawLine({ start: { x: x + 3, y: H - 355.3 }, end: { x: x + 6.2, y: H - 350.6 }, thickness: 1, color: nero });
          }
        };
        box(413, o.safety === 'ok'); box(530.5, o.safety === 'notok');
      }

      // firma del tecnico: copro quella stampata nel modello e metto quella salvata o fatta a schermo
      {
        pg.drawRectangle({ x: 112, y: H - (465.7 + dy), width: 95, height: 28.2, color: bianco });
        pg.drawRectangle({ x: 112, y: H - (469.3 + dy), width: 95, height: 2.0, color: bianco });
        if (sigTec) {
          const maxW = 90, maxH = 27.5, k = Math.min(maxW / sigTec.width, maxH / sigTec.height);
          const w = sigTec.width * k, h = sigTec.height * k;
          pg.drawImage(sigTec, { x: 159 - w / 2, y: H - (465 + dy) + (maxH - h) / 2 - 0.5, width: w, height: h });
        }
      }
      // data e firma del cliente
      if (o.dataFirma) {
        const d = fmtData(o.dataFirma), w = fB.widthOfTextAtSize(d, 10);
        tx(d, 312.2 - w / 2, 461.6 + dy, fB, 10);
      }
      if (sig) {
        const maxW = 126, maxH = 27, k = Math.min(maxW / sig.width, maxH / sig.height);
        const w = sig.width * k, h = sig.height * k;
        pg.drawImage(sig, { x: 471.3 - w / 2, y: H - (464.5 + dy) + (maxH - h) / 2, width: w, height: h });
      }
      if (pagine > 1) {                                        // numero di pagina
        if (L.intestazione) pg.drawRectangle({ x: 532, y: H - 807, width: 26, height: 13, color: bianco });
        const s = `${p + 1} / ${pagine}`;
        pg.drawText(s, { x: 553 - fR.widthOfTextAtSize(s, 9), y: H - 803.4, size: 9, font: fR, color: nero });
      }
    }
    out.setTitle(`Technical Intervention Report - ${pulisci(t.name)}`);
    return new Blob([await out.save()], { type: 'application/pdf' });
  }

  async function esporta(id, salva) {
    const t = await tGet(id);
    if (!window.PDFLib) throw new Error('Libreria PDF non caricata: riapri l\'app con la rete attiva una volta.');
    const blob = await buildPdf(t);
    const dd = (t.ore.dataFirma || iso(new Date())).split('-').reverse().join('-');
    const nome = (clean(t.name) || 'trasferta') + (t.sfx || '') + '_' + dd + '.pdf', key = `${id}/ore.pdf`;
    if (!salva) { mostraPdf(blob, nome); return; }                 // copia per il cliente: niente server
    await bPut(key, blob);
    const oo = t.ore, dati = { layout: oo.layout, cliente: oo.cliente, contatto: oo.contatto, bes: oo.bes, jobs: oo.jobs, garanzia: oo.garanzia, safety: oo.safety, extra: oo.extra || [],
      giorni: oo.giorni.map(g => ({ d: g.d, a1: g.a1 || '', b1: g.b1 || '', a2: g.a2 || '', b2: g.b2 || '', n: g.n || '', x: g.x || '' })) };     // gli orari partono insieme al PDF: servono al report unico
    await mutate(id, x => { x.rep = { key, name: nome, sv: false, omod: x.omod || 0, dati }; });
    srvKick();
    ui.msg = navigator.onLine ? 'PDF salvato: sta partendo verso la cartella della trasferta.' : 'PDF creato: sarà salvato sul server appena c\'è rete.';
  }


  // ---------- report unico (trasferte con più tecnici) ----------
  const memo = {};
  async function statoUnico(t) {
    if (!t || !t.sid) return null;
    const k = 'nc_unico_' + t.sid;
    if (memo[t.sid] && Date.now() - memo[t.sid].ts < 20000) return memo[t.sid].S;
    try {
      if (typeof SRV !== 'undefined' && SRV.on() && navigator.onLine) {
        const S = await (await SRV.call('/api/ore/trasferta?uid=' + encodeURIComponent(t.sid), { timeout: 4000 })).json();
        memo[t.sid] = { ts: Date.now(), S };
        try { localStorage.setItem(k, JSON.stringify({ ...S, tecnici: S.tecnici.map(({ dati, ...x }) => x) })); } catch (e) { /* niente */ }
        return S;
      }
    } catch (e) { /* offline o server non aggiornato */ }
    try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; }
  }
  const nomeNota = g => g.n === 'Other' ? (g.x || '') : (g.n || '');
  // stessa giornata + stessi orari + stessa voce = una riga sola con tutti i cognomi; orari diversi = righe separate
  function righeUnite(elenco) {
    const m = new Map();
    for (const e of elenco) for (const g of (e.giorni || [])) {
      if (!(g.a1 || g.b1 || g.a2 || g.b2 || g.n)) continue;
      const k = [g.d, g.a1 || '', g.b1 || '', g.a2 || '', g.b2 || '', nomeNota(g)].join('|');
      if (!m.has(k)) m.set(k, { d: g.d, a1: g.a1 || '', b1: g.b1 || '', a2: g.a2 || '', b2: g.b2 || '', n: g.n || '', x: g.x || '', cogn: [], ord: m.size });
      const r = m.get(k); if (!r.cogn.includes(e.cognome)) r.cogn.push(e.cognome);
    }
    return [...m.values()].sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.ord - b.ord).map(r => {
      const nota = nomeNota(r);
      return { ...r, nn: (nota ? nota + ' - ' : '') + r.cogn.join(', '), hh: fmtOre(minuti(r)) };
    });
  }
  function boxUnico(t, S) {
    if (!S || !S.attivo || !S.tecnici || S.tecnici.length < 2) return '';
    const me = ME().username, io = S.tecnici.find(x => x.username === me); if (!io) return '';
    const mioOk = !!(t.rep && t.rep.sv && !(t.omod && t.omod > (t.rep.omod || 0)));
    const ok = x => x.username === me ? mioOk : x.ok;
    const righe = S.tecnici.map(x => `<small>${ok(x) ? '✅' : '⏳'} ${esc(x.nome)}${x.username === me ? ' (tu)' : ''}${ok(x) ? ' · report salvato' : ' · report non ancora salvato'}</small>`).join('<br>');
    const ult = S.tecnici.find(x => x.username === S.ultimo), sono = S.ultimo === me;
    const mancano = S.tecnici.filter(x => x.username !== me && !x.ok);
    let fondo;
    if (S.unito) fondo = '<small>✅ Il report unico è già stato creato.</small>' + (sono ? '<button class="sec" data-act="oreunisci">🔗 Rifai il report unico</button>' : '');
    else if (sono) fondo = (mancano.length ? `<small style="color:#ef4444"><b>⚠️ Mancano i report di: ${esc(mancano.map(x => x.cognome || x.nome).join(', '))}.</b> Finché non li salvano non puoi creare il report unico. A loro arriva un avviso ogni ora.</small>` : '<small>Tutti i colleghi hanno salvato: puoi creare il report unico.</small>')
      + '<button data-act="oreunisci">🔗 Crea il report unico</button>';
    else fondo = `<small>Il report unico lo crea ${esc((ult && (ult.cognome || ult.nome)) || 'l\'ultimo tecnico rimasto')}, quando parte. Salva il tuo report il prima possibile.</small>`;
    return `<div class="box"${!sono && !mioOk ? ' style="border:2px solid #ef4444"' : ''}><b>👥 Report unico della trasferta</b><br>${righe}<br>${fondo}</div>`;
  }

  // ---------- azioni ----------
  const actions = {
    async repsave(el) {
      const t = await tGet(el.dataset.id);
      if (t && t.rep) mostraPdf(await bGet(t.rep.key), t.rep.name);
      return false;
    },
    ore(el) { ui.oid = el.dataset.id; ui.view = 'ore'; aperti.clear(); },          // entrando, i giorni passati ripartono chiusi
    async oreback() { const t = await tGet(ui.oid); ui.view = t && t.status === 'open' ? 'trip' : 'detail'; ui.tid = ui.oid; },
    async oreset(el) {
      const k = el.dataset.k, v = el.dataset.v;
            await upd(o => { o[k] = o[k] === v ? '' : v; });
    },
    async oretecadd() {
      const n = clean($('#tecnew').value); if (!n) return;
      await upd(o => { if (!o.extra.includes(n) && n !== ME().name) o.extra.push(n); });
    },
    async oretecdel(el) { const i = +el.dataset.i; await upd(o => { o.extra.splice(i, 1); }); },
    async oreday() {
      await upd(o => {
        const last = o.giorni.length ? o.giorni[o.giorni.length - 1].d : iso(new Date());
        const d = addDay(last, 1);
        o.skip = o.skip.filter(s => s !== d); o.giorni.push(nuovoGiorno(d, true));
      });
    },
    // cambia la data di un giorno: se è prima dell'ultimo, i giorni si rimettono in ordine
    async oredata(el) {
      const d = el.dataset.d, n = el.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(n) || n === d) return;
      const t = await tGet(ui.oid);
      if (t && t.ore && t.ore.giorni.some(x => x.d === n)) { ui.msg = `Il giorno ${fmtData(n)} c'è già.`; return; }
      await upd(o => {
        const g = o.giorni.find(x => x.d === d); if (!g) return;
        g.d = n; g.ok = true; if (aperti.delete(d)) aperti.add(n);
        o.skip = o.skip.filter(s => s !== n); if (!o.skip.includes(d)) o.skip.push(d);
        o.giorni.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
      });
    },
    async oretipo(el) {
      const d = el.dataset.d;
      await upd(o => { const g = o.giorni.find(x => x.d === d); if (g) { Object.assign(g, TIPICO); g.ok = true; } });
    },
    // giorno passato: aprirlo vale come «controllato» (l'avviso sparisce anche se non cambi niente)
    async oreapri(el) {
      const d = el.dataset.d; aperti.add(d);
      await upd(o => { const g = o.giorni.find(x => x.d === d); if (g) g.ok = true; });
    },
    orechiudi(el) { aperti.delete(el.dataset.d); },
    async oredel(el) {
      const d = el.dataset.d;
      const t = await tGet(ui.oid), g = t.ore && t.ore.giorni.find(x => x.d === d);
      if (g && (g.a1 || g.b1 || g.a2 || g.b2 || g.n) && !confirm(`Togliere il giorno ${fmtData(d)} con le ore già inserite?`)) return false;
      await upd(o => { o.giorni = o.giorni.filter(x => x.d !== d); if (!o.skip.includes(d)) o.skip.push(d); });
    },
    async orefirma() {
      const oggi = iso(new Date());                    // la data è quella del momento in cui si preme il tasto
      const t0 = await tGet(ui.oid);
      if (!(await firmaSalvata()) && !(t0.ore && t0.ore.firmaTec)) { ui.msg = 'Prima firma il tecnico (riquadro «Firma del tecnico»), poi il cliente.'; return; }
      if (!confermaRilascio(t0)) return false;
      const png = await chiediFirma('Firma del cliente');
      if (!png) return false;
      const id = ui.oid, key = `${id}/firma`;
      await bPut(key, png);
      await upd(o => { o.firma = key; o.dataFirma = oggi; });
      busy(true);
      try { await esporta(id); } catch (e) { ui.msg = 'Errore PDF: ' + (e.message || e); }
      busy(false);
    },
    async oretfirma() {
      const png = await chiediFirma('Firma del tecnico');
      if (!png) return false;
      const key = `${ui.oid}/firmaT`;
      await bPut(key, png);
      await upd(o => { o.firmaTec = key; });
    },
    oretfile() { document.getElementById('sigfile').click(); return false; },
    async oresalvafirma() {
      const t = await tGet(ui.oid), b = t.ore && t.ore.firmaTec ? await bGet(t.ore.firmaTec) : null;
      if (!b) return;
      if (!confirm('Salvare questa firma come tua firma permanente? Verrà usata in automatico su tutti i documenti e non potrai più cambiarla da qui.')) return false;
      await firmaSalva(b);
      ui.msg = 'Firma salvata nella tua cartella: da ora viene usata in automatico.';
    },
    async oreunisci() {
      const t = await tGet(ui.oid); if (!t || !t.sid) { ui.msg = 'Questa trasferta non è assegnata dal titolare.'; return true; }
      if (!navigator.onLine || !SRV.on()) { ui.msg = 'Per unire i report serve la rete.'; return true; }
      if (!confermaRilascio(t)) return false;
      busy(true);
      try {
        const S = await (await SRV.call('/api/ore/trasferta?uid=' + encodeURIComponent(t.sid), { timeout: 20000 })).json();
        const me = ME().username, mancano = S.tecnici.filter(x => x.username !== me && !x.ok);
        if (mancano.length) { ui.msg = 'Mancano i report di: ' + mancano.map(x => x.cognome || x.nome).join(', ') + '. Non posso unire finché non li salvano.'; busy(false); return true; }
        if (!t.ore || !t.ore.giorni.length) { ui.msg = 'Il tuo report non ha giorni.'; busy(false); return true; }
        const elenco = S.tecnici.map(x => ({ cognome: x.cognome || x.nome, giorni: x.username === me ? t.ore.giorni : ((x.dati && x.dati.giorni) || []) }));
        const blob = await buildPdf(t, { righe: righeUnite(elenco), tecnici: S.tecnici.map(x => x.nome).join(', ') });
        const dd = (t.ore.dataFirma || iso(new Date())).split('-').reverse().join('-'), nome = (clean(t.name) || 'trasferta') + '_UNICO_' + dd + '.pdf';
        if (t.sdir) {
          await SRV.put(t.sdir, nome, blob);
          await SRV.call('/api/ore/unito', { method: 'POST', body: JSON.stringify({ uid: t.sid }), headers: { 'Content-Type': 'application/json' } });
          memo[t.sid] = null; ui.msg = 'Report unico salvato nella cartella della trasferta.';
        } else ui.msg = 'Report unico creato, ma la cartella della trasferta non è associata: non l\'ho salvato sul server.';
        mostraPdf(blob, nome);
      } catch (e) { ui.msg = 'Errore: ' + (e.message || e); }
      busy(false); return true;
    },
    async orepdf() {
      if (!confermaRilascio(await tGet(ui.oid))) return false;
      busy(true);
      try { await esporta(ui.oid, false); } catch (e) { ui.msg = 'Errore PDF: ' + (e.message || e); }
      busy(false); return true;
    },
    async oresrv() {
      if (!confermaRilascio(await tGet(ui.oid))) return false;
      busy(true);
      try { await esporta(ui.oid, true); } catch (e) { ui.msg = 'Errore PDF: ' + (e.message || e); }
      busy(false); return true;
    }
  };

  // firma da immagine: sfondo bianco reso trasparente, ritagliata sul tratto, PNG
  async function firmaDaFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('immagine non leggibile')); i.src = url; });
      const k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h), p = d.data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, lum = (p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11);
        if (p[i + 3] < 20 || lum > 215) { p[i + 3] = 0; continue; }
        if (lum > 150) p[i + 3] = Math.round(255 * (215 - lum) / 65);
        if (p[i + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) throw new Error('non trovo la firma nell\u2019immagine: usa una foto con firma scura su sfondo chiaro');
      g.putImageData(d, 0, 0);
      const m = 6, cw = x1 - x0 + 1 + 2 * m, ch = y1 - y0 + 1 + 2 * m, c2 = document.createElement('canvas'); c2.width = cw; c2.height = ch;
      c2.getContext('2d').drawImage(cv, x0 - m, y0 - m, cw, ch, 0, 0, cw, ch);
      return await new Promise((ok, ko) => c2.toBlob(b => b ? ok(b) : ko(new Error('conversione non riuscita')), 'image/png'));
    } finally { URL.revokeObjectURL(url); }
  }
  document.addEventListener('change', async e => {
    if (e.target.id !== 'sigfile') return;
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      busy(true); const png = await firmaDaFile(f); busy(false);
      if (confirm('Vuoi salvare questa firma nel tuo profilo?\n\nOK = salvata e usata in automatico su tutti i rapporti (poi non la puoi più cambiare da qui).\nAnnulla = la uso solo per questo rapporto.')) {
        await firmaSalva(png); ui.msg = 'Firma salvata nel tuo profilo: da ora viene usata in automatico.';
      } else {
        const key = `${ui.oid}/firmaT`; await bPut(key, png); await upd(o => { o.firmaTec = key; }); ui.msg = 'Firma caricata solo per questo rapporto.';
      }
    } catch (x) { busy(false); ui.msg = 'Errore: ' + (x.message || x); }
    render();
  });
  return { view, actions, ensure, minutiGiorno: minuti, mostraPdf, chiediFirma, firmaSalvata, firmaSalva, firmaInvia };
})();
