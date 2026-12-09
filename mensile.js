'use strict';
/* Nova Tecnici — rapporto ore mensile (intestazione Nova).
   Ogni riga = una data + una voce (Lavoro, Viaggio, Ferie, Hr di permesso…) + ore. Nello stesso giorno si possono avere più righe
   (es. 6 ore di lavoro + 2 ore di permesso). I dati restano nel telefono e vanno al server (JSON automatico, PDF quando lo crei). */
const MESE = (() => {
  const VOCI = ['Viaggio', 'Lavoro', 'Ferie', 'Malattia', 'Hr di permesso', 'Riposo Compensativo'];
  const DEF8 = new Set(['Viaggio', 'Lavoro']);              // ore proposte da sole; le altre le scrive sempre il tecnico
  const LUOGHI = ['Ufficio', 'Trasferta Italia', 'Trasferta EU', 'Trasferta Extra EU'];   // dove: obbligatorio per Lavoro e Viaggio
  const LUOGO_TT = { uff: 'Ufficio', ita: 'Trasferta Italia', eu: 'Trasferta EU', noeu: 'Trasferta Extra EU' };   // tipo scelto all'avvio della trasferta
  const CON_LUOGO = new Set(['Viaggio', 'Lavoro']);
  const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
  const MESI_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];

  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const fmt = s => { const [y, m, d] = s.split('-').map(Number); return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`; };
  const addDay = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
  const lab = s => `${GG[parse(s).getDay()]} ${fmt(s)}`;
  const mk = s => s.slice(0, 7);
  const nh = h => (h === '' || h == null) ? null : Number(String(h).replace(',', '.'));
  const fh = h => String(Math.round(h * 100) / 100).replace('.', ',');
  const gg = h => fh(h / 8) + ' gg';                       // giornata = 8 ore
  const rid = () => 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  let cur = mk(iso(new Date()));
  const S = { chiave: null };

  // ---------- dati ----------
  let coda = Promise.resolve();
  const load = async () => {
    const all = (await kvGet('mesi')) || {};
    for (const k in all) for (const r of (all[k].rows || [])) if (r.n === 'Ufficio') { r.n = 'Lavoro'; r.l = 'Ufficio'; }   // vecchia voce «Ufficio»
    return all;
  };
  const upd = (m, fn) => (coda = coda.then(async () => {
    const all = await load(); const x = all[m] || (all[m] = { rows: [], mod: 0, svmod: 0, rep: null });
    fn(x); x.mod = Date.now(); await kvSet('mesi', all);
  }).catch(() => {}));

  const ordina = rows => rows.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);   // sort stabile: l'ordine d'inserimento resta nello stesso giorno

  function controlla(rows) {
    const err = [], perGiorno = {};
    for (const r of rows) {
      const h = nh(r.h);
      if (!r.n) err.push(`${fmt(r.d)}: manca la voce`);
      if (h == null || isNaN(h) || h <= 0) err.push(`${fmt(r.d)}${r.n ? ' · ' + r.n : ''}: scrivi le ore`);
      else if (h > 24) err.push(`${fmt(r.d)}: più di 24 ore`);
      if (CON_LUOGO.has(r.n) && !r.l) err.push(`${fmt(r.d)} · ${r.n}: scegli il luogo`);
      if (h > 0) perGiorno[r.d] = (perGiorno[r.d] || 0) + h;
    }
    for (const d in perGiorno) if (perGiorno[d] > 24) err.push(`${fmt(d)}: totale del giorno ${fh(perGiorno[d])} ore (oltre 24)`);
    const visti = new Set();
    for (const r of rows) { const k = r.d + '|' + r.n + '|' + (r.l || ''); if (r.n && visti.has(k)) err.push(`${fmt(r.d)}: voce «${r.n}»${r.l ? ' (' + r.l + ')' : ''} ripetuta`); visti.add(k); }
    return { err, perGiorno };
  }
  const totali = rows => { const t = {}, tl = {}; let tot = 0; for (const r of rows) { const h = nh(r.h); if (h > 0) { t[r.n] = (t[r.n] || 0) + h; tot += h; if (CON_LUOGO.has(r.n) && r.l) tl[r.l] = (tl[r.l] || 0) + h; } } return { t, tl, tot }; };

  // ---------- schermata ----------
  const optLuogo = sel => `<option value="">—</option>` + LUOGHI.map(v => `<option${v === sel ? ' selected' : ''}>${v}</option>`).join('');
  const optVoce = sel => `<option value="">—</option>` + VOCI.map(v => `<option${v === sel ? ' selected' : ''}>${v}</option>`).join('');

  async function view() {
    const all = await load(), x = all[cur] || { rows: [] };
    const rows = x.rows, { err, perGiorno } = controlla(rows), { t, tl, tot } = totali(rows), oreLav = Object.values(tl).reduce((a, b) => a + b, 0);
    const [y, m] = cur.split('-').map(Number);
    const stato = x.rep ? (x.rep.sv ? '✅ Rapporto inviato a OneDrive.' : '⏳ Rapporto creato: parte appena c\'è rete.') : '';
    const adesso = mk(iso(new Date())), [ay, am] = adesso.split('-').map(Number), precedente = mk(iso(new Date(ay, am - 2, 1)));
    const puoIndietro = cur === adesso && !(all[precedente] && all[precedente].rep);   // solo il mese scorso, e solo se il suo rapporto non è ancora stato inviato
    const card = r => {
      const multi = rows.filter(q => q.d === r.d).length > 1;
      const html = `<div class="box day" id="mr-${r.id}">
        <div class="dayh"><b>${lab(r.d)}</b><label class="dcal" title="Cambia la data">📅<input type="date" data-mr="${r.id}" data-mk="d" value="${r.d}"></label>
          ${multi ? `<small>giorno: ${fh(perGiorno[r.d] || 0)} h</small>` : ''}<a class="x" data-act="mdel" data-id="${r.id}" title="Togli">✕</a></div>
        <div class="tgrid">
          <label>Voce<select data-mr="${r.id}" data-mk="n">${optVoce(r.n)}</select></label>
          <label>Luogo<select data-mr="${r.id}" data-mk="l"${CON_LUOGO.has(r.n) ? '' : ' disabled'}>${optLuogo(CON_LUOGO.has(r.n) ? r.l : '')}</select></label>
          <label>Ore<input type="text" inputmode="decimal" data-mr="${r.id}" data-mk="h" value="${esc(r.h)}" placeholder="es. 8 o 2,5" autocomplete="off"></label>
        </div>
        <button class="sec small" data-act="msame" data-id="${r.id}">+ altra voce nello stesso giorno</button>
      </div>`;
      return html;
    };
    const nGg = new Date(y, m, 0).getDate(), primo = (new Date(y, m - 1, 1).getDay() + 6) % 7, oggi = iso(new Date());
    const segnati = new Set(rows.filter(r => r.n).map(r => r.d));
    let celle = '<i></i>'.repeat(primo);
    for (let d = 1; d <= nGg; d++) {
      const ds = `${cur}-${String(d).padStart(2, '0')}`, wd = parse(ds).getDay();
      celle += `<a class="cd${segnati.has(ds) ? ' ok' : ''}${wd === 0 || wd === 6 ? ' we' : ''}${ds === oggi ? ' oggi' : ''}" data-act="mday" data-d="${ds}">${d}</a>`;
    }
    const mancano = [...Array(nGg)].map((_, i) => `${cur}-${String(i + 1).padStart(2, '0')}`).filter(d => ![0, 6].includes(parse(d).getDay()) && d <= oggi && !segnati.has(d)).length;
    const calendario = `<div class="box"><div class="calh"><span>L</span><span>M</span><span>M</span><span>G</span><span>V</span><span>S</span><span>D</span></div><div class="calg">${celle}</div>
      <small>🟩 giorni già inseriti · ${mancano ? `<b style="color:#f59e0b">${mancano} giorni feriali senza ore</b> (tocca un giorno per aggiungerlo)` : 'nessun giorno feriale mancante'}</small></div>`;
    return `<h1>🗓 Ore mensili</h1>
    <div class="row"><button class="sec small" data-act="mprev"${puoIndietro ? '' : ' disabled'}>◀</button><div style="text-align:center;font-weight:700;align-self:center;flex:2">${MESI[m - 1]} ${y}</div><button class="sec small" data-act="mnext"${cur < adesso ? '' : ' disabled'}>▶</button></div>
    ${calendario}
    ${err.length ? `<div class="msg"><b style="color:#f59e0b">Da sistemare:</b><br>${err.slice(0, 8).map(esc).join('<br>')}${err.length > 8 ? '<br>…' : ''}</div>` : ''}
    ${rows.map(card).join('') || '<small>Nessuna riga in questo mese.</small>'}
    <button data-act="madd">+ Aggiungi giorno</button>
    <button class="sec" data-act="mimport">⬇️ Porta le ore delle trasferte</button>
    ${stato ? `<div class="box"><small>${stato}</small></div>` : ''}
    <button class="sec" data-act="mpdf" ${rows.length ? '' : 'disabled'}>📤 Invia il rapporto del mese</button>
    <small>Il rapporto va direttamente nella cartella del titolare su OneDrive: sul telefono non ne resta nessuna copia.</small>
    <button class="sec" data-act="mback" style="margin-top:14px">← Indietro</button>`;
  }

  // ---------- azioni ----------
  const actions = {
    mese() { cur = mk(iso(new Date())); ui.view = 'mese'; },
    mback() { ui.view = 'home'; },
    async mprev() {
      const adesso = mk(iso(new Date())), [ay, am] = adesso.split('-').map(Number), pr = mk(iso(new Date(ay, am - 2, 1))), all = await load();
      if (cur === adesso && !(all[pr] && all[pr].rep)) cur = pr;
    },
    mnext() { const adesso = mk(iso(new Date())); if (cur < adesso) { const [y, m] = cur.split('-').map(Number); cur = mk(iso(new Date(y, m, 1))); } },
    async mday(el) {
      const d = el.dataset.d, x = (await load())[cur];
      const ex = x && x.rows.find(r => r.d === d);
      if (ex) { const e = document.getElementById('mr-' + ex.id); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'center' }); return false; }
      await upd(cur, x => { x.rows.push({ id: rid(), d, n: 'Lavoro', l: '', h: '8' }); ordina(x.rows); });
    },
    async madd() {
      await upd(cur, x => {
        const oggi = iso(new Date());
        ordina(x.rows);
        const last = x.rows.length ? x.rows[x.rows.length - 1].d : null;
        let d = last ? addDay(last, 1) : (mk(oggi) === cur ? oggi : cur + '-01');
        while (last && [0, 6].includes(parse(d).getDay()) && mk(addDay(d, 1)) === cur) d = addDay(d, 1);   // salta sabato e domenica
        if (mk(d) !== cur) d = last || cur + '-01';
        x.rows.push({ id: rid(), d, n: 'Lavoro', l: '', h: '8' });
      });
    },
    async msame(el) {
      await upd(cur, x => {
        const i = x.rows.findIndex(r => r.id === el.dataset.id); if (i < 0) return;
        const usate = new Set(x.rows.filter(r => r.d === x.rows[i].d).map(r => r.n));
        const n = ['Hr di permesso', 'Lavoro', 'Viaggio'].find(v => !usate.has(v)) || '';
        x.rows.splice(i + 1, 0, { id: rid(), d: x.rows[i].d, n, l: x.rows[i].l || '', h: '' });
      });
    },
    async mdel(el) {
      const x = (await load())[cur], r = x && x.rows.find(q => q.id === el.dataset.id);
      if (r && (r.h) && !confirm(`Togliere la riga del ${fmt(r.d)} (${r.n || 'senza voce'}, ${r.h} h)?`)) return false;
      await upd(cur, x => { x.rows = x.rows.filter(q => q.id !== el.dataset.id); });
    },
    async mimport() {
      let n = 0;
      const [y, m] = cur.split('-').map(Number);
      const trips = await tAll();
      await upd(cur, x => {
        const have = new Set(x.rows.map(r => r.src).filter(Boolean));
        for (const t of trips) {
          if (!t.ore || t.rtype === 'none') continue;
          for (const g of t.ore.giorni) {
            if (mk(g.d) !== cur) continue;
            const min = ORE.minutiGiorno(g); if (!min) continue;
            const src = `${t.id}:${g.d}`;
            if (have.has(src)) { const ex = x.rows.find(r => r.src === src); if (ex && !ex.l && LUOGO_TT[t.ttype]) ex.l = LUOGO_TT[t.ttype]; continue; }   // righe già importate: completo il luogo se mancava
            x.rows.push({ id: rid(), d: g.d, n: g.n === 'Travel' ? 'Viaggio' : 'Lavoro', l: LUOGO_TT[t.ttype] || '', h: fh(min / 60).replace(',', '.'), src }); n++;
          }
        }
        ordina(x.rows);
      });
      ui.msg = n ? `Aggiunte ${n} righe dalle ore delle trasferte.` : 'Niente di nuovo da portare.';
    },
    async mpdf() {
      await coda;
      const x = (await load())[cur]; const { err } = controlla(x.rows);
      if (err.length) { ui.msg = 'Prima sistema: ' + err[0] + (err.length > 1 ? ` (e altre ${err.length - 1})` : ''); return; }
      busy(true);
      try { await esporta(cur); } catch (e) { ui.msg = 'Errore PDF: ' + (e.message || e); }
      busy(false);
    }
  };

  // modifiche dai campi (senza ridisegnare mentre scrivi)
  document.addEventListener('input', e => {
    const el = e.target;
    if (ui.view !== 'mese' || el.dataset.mk !== 'h') return;
    const id = el.dataset.mr, v = el.value.replace(/[^\d.,]/g, '');
    upd(cur, x => { const r = x.rows.find(q => q.id === id); if (r) r.h = v; });
  });
  document.addEventListener('change', async e => {
    const el = e.target;
    if (ui.view !== 'mese' || !el.dataset.mk) return;
    const id = el.dataset.mr, k = el.dataset.mk, v = el.value;
    if (k === 'd') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
      const nm = mk(v);
      await upd(cur, x => { const r = x.rows.find(q => q.id === id); if (r) { r.d = v; ordina(x.rows); } });
      if (nm !== cur) {            // la data è finita in un altro mese: sposto la riga
        const all = await load(), from = all[cur]; const r = from.rows.find(q => q.id === id);
        if (r) { await upd(cur, x => { x.rows = x.rows.filter(q => q.id !== id); }); await upd(nm, x => { x.rows.push(r); ordina(x.rows); }); cur = nm; }
      }
    } else if (k === 'l') {
      await upd(cur, x => { const r = x.rows.find(q => q.id === id); if (r) r.l = v; });
    } else if (k === 'n') {
      await upd(cur, x => { const r = x.rows.find(q => q.id === id); if (r) { r.n = v; if (!CON_LUOGO.has(v)) r.l = ''; if (!r.h && DEF8.has(v)) r.h = '8'; } });
    }
    render();
  });

  // ---------- PDF ----------
  const pul = s => String(s ?? '').replace(/[^\x20-\x7E -ÿ–—‘’“”€•…]/g, '?').replace(/\s+/g, ' ').trim();
  let logoBuf = null;
  async function esporta(m) {
    if (!window.PDFLib) throw new Error('Libreria PDF non caricata: riapri l\'app con la rete attiva una volta.');
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const all = await load(), x = all[m], rows = x.rows.slice();
    const u = AUTH.user(), [y, mo] = m.split('-').map(Number);
    if (!logoBuf) logoBuf = await (await fetch('modello_nova.pdf')).arrayBuffer();
    const tmpl = await PDFDocument.load(logoBuf), out = await PDFDocument.create();
    const logo = await out.embedPage(tmpl.getPage(0), { left: 50, bottom: 841.89 - 78, right: 215, top: 841.89 - 8 });
    const fB = await out.embedFont(StandardFonts.HelveticaBold), fR = await out.embedFont(StandardFonts.Helvetica), fBI = await out.embedFont(StandardFonts.HelveticaBoldOblique);
    const H = 841.89, nero = rgb(0, 0, 0), grigio = rgb(0.55, 0.55, 0.55), L = 56, R = 539;
    const RIGA = 16.5, TOP1 = 235, PAGE_ROWS = 38, PAGE_ROWS1 = 30;
    const righe = rows;
    const pagine = []; let i = 0;
    pagine.push(righe.slice(0, PAGE_ROWS1)); i = PAGE_ROWS1;
    while (i < righe.length) { pagine.push(righe.slice(i, i + PAGE_ROWS)); i += PAGE_ROWS; }
    const lv = {}; for (const r of rows) { const h = nh(r.h); if (h > 0 && CON_LUOGO.has(r.n) && r.l) { lv[r.l] = lv[r.l] || {}; lv[r.l][r.n] = (lv[r.l][r.n] || 0) + h; } }
    const { t, tl, tot } = totali(rows), oreLav = Object.values(tl).reduce((a, b) => a + b, 0);
    // spazio per riepilogo e firma: se non c'è nell'ultima pagina ne aggiungo una
    const lastRows = pagine[pagine.length - 1].length, baseUlt = pagine.length === 1 ? 215 : 120;
    const libero = 800 - (baseUlt + 17 + RIGA * lastRows), servono = 14 * Object.keys(t).length + 15 * Object.keys(tl).length + 13 * Object.values(lv).reduce((a, o) => a + Object.keys(o).length, 0) + 90;
    const extra = libero < servono ? 1 : 0;
    const totPag = pagine.length + extra;
    const txt = (pg, s, x0, base, font, size, maxW, col) => {
      s = pul(s); if (!s) return; let sz = size;
      if (maxW) while (sz > 6 && font.widthOfTextAtSize(s, sz) > maxW) sz -= 0.25;
      pg.drawText(s, { x: x0, y: H - base, size: sz, font, color: col || nero });
    };
    const testata = (pg, p) => {
      pg.drawPage(logo, { x: 50, y: H - 78, width: 165, height: 70 });
      txt(pg, 'MONTHLY HOURS REPORT', 56, 104, fB, 15);
      if (totPag > 1) { const s = `${p + 1} / ${totPag}`; pg.drawText(s, { x: R - fR.widthOfTextAtSize(s, 9), y: H - 30, size: 9, font: fR, color: nero }); }
    };
    const colonne = (pg, base) => {
      pg.drawRectangle({ x: L, y: H - (base + 13), width: R - L, height: 17, color: rgb(0.9, 0.93, 0.95), borderColor: nero, borderWidth: 0.8 });
      txt(pg, 'Date', L + 6, base + 8, fB, 10); txt(pg, 'Notes', L + 110, base + 8, fB, 10); txt(pg, 'Hours', R - 52, base + 8, fB, 10);
    };
    const pgs = [];
    for (let p = 0; p < totPag; p++) {
      const pg = out.addPage([595.28, H]); pgs.push(pg); testata(pg, p);
      let base = TOP1;
      if (p === 0) {
        pg.drawRectangle({ x: L, y: H - 190, width: R - L, height: 50, borderColor: nero, borderWidth: 1 });
        txt(pg, 'Technician:', L + 6, 156, fBI, 10.5); txt(pg, u.name, L + 78, 156, fBI, 10.5, 380);
        txt(pg, 'Month:', L + 6, 172, fBI, 10.5); txt(pg, `${MESI_EN[mo - 1]} ${y}`, L + 78, 172, fBI, 10.5, 380);
        txt(pg, 'Total hours:', L + 6, 188, fBI, 10.5); txt(pg, fh(tot) + ' h', L + 78, 188, fBI, 10.5, 200);
        base = 215;
      } else base = 120;
      colonne(pg, base);
      const lista = p < pagine.length ? pagine[p] : [];
      lista.forEach((r, k) => {
        const yb = base + 17 + RIGA * (k + 1) - 5;
        pg.drawLine({ start: { x: L, y: H - yb - 4 }, end: { x: R, y: H - yb - 4 }, thickness: 0.4, color: grigio });
        txt(pg, lab(r.d), L + 6, yb, fR, 10); txt(pg, r.n + (CON_LUOGO.has(r.n) && r.l ? ' - ' + r.l : ''), L + 110, yb, fB, 10, 250);
        const h = fh(nh(r.h)), w = fB.widthOfTextAtSize(h, 10); pg.drawText(h, { x: R - 14 - w, y: H - yb, size: 10, font: fB, color: nero });
      });
      const fine = base + 17 + RIGA * Math.max(lista.length, 1) + 6;
      if (p === totPag - 1) {                                              // riepilogo e firma
        let yb = fine + 14;
        txt(pg, 'Summary (1 day = 8 hours)', L, yb, fB, 11); yb += 4;
        for (const v of VOCI.filter(v => t[v])) { yb += 14; txt(pg, v, L + 6, yb, fR, 10); const h = fh(t[v]) + ' h  /  ' + gg(t[v]), w = fR.widthOfTextAtSize(h, 10); pg.drawText(h, { x: R - 14 - w, y: H - yb, size: 10, font: fR, color: nero }); }
        if (Object.keys(tl).length) {
          yb += 18; txt(pg, 'Working hours by location (Work and Travel shown separately)', L, yb, fB, 10.5);
          for (const v of LUOGHI.filter(v => tl[v])) {
            yb += 15; txt(pg, v, L + 6, yb, fB, 10); const h0 = fh(tl[v]) + ' h  /  ' + gg(tl[v]), w0 = fB.widthOfTextAtSize(h0, 10); pg.drawText(h0, { x: R - 14 - w0, y: H - yb, size: 10, font: fB, color: nero });
            for (const [nm, q] of [['Work', lv[v].Lavoro], ['Travel', lv[v].Viaggio]]) if (q) { yb += 13; txt(pg, nm, L + 20, yb, fR, 9.5); const h = fh(q) + ' h  /  ' + gg(q), w = fR.widthOfTextAtSize(h, 9.5); pg.drawText(h, { x: R - 14 - w, y: H - yb, size: 9.5, font: fR, color: nero }); }
          }
        }
        yb += 16; pg.drawLine({ start: { x: L, y: H - yb + 10 }, end: { x: R, y: H - yb + 10 }, thickness: 0.8, color: nero });
        txt(pg, 'Total', L + 6, yb + 2, fB, 11); const tt = fh(tot) + ' h  /  ' + gg(tot), tw = fB.widthOfTextAtSize(tt, 11); pg.drawText(tt, { x: R - 14 - tw, y: H - yb - 2, size: 11, font: fB, color: nero });
        yb += 40; txt(pg, 'Issued on', L + 6, yb, fB, 10); txt(pg, fmt(iso(new Date())), L + 70, yb, fR, 10);
      }
    }
    out.setTitle(`Monthly Hours Report - ${pul(u.name)} - ${m}`);
    const blob = new Blob([await out.save()], { type: 'application/pdf' });
    const nome = `Ore_${(clean(u.name) || 'tecnico').replace(/ /g, '_')}_${MESI[mo - 1]}_${y}.pdf`;
    await bPut(`mese/${m}/pdf`, blob);
    const all2 = await load(); all2[m].rep = { name: nome, key: `mese/${m}/pdf`, sv: false }; all2[m].mod = Date.now(); await kvSet('mesi', all2);
    srvKick();                                       // nessuna anteprima né condivisione: il file esce solo verso OneDrive
    ui.msg = navigator.onLine ? 'Rapporto creato e inviato a OneDrive.' : 'Rapporto creato: sarà inviato a OneDrive appena c\'è rete.';
  }

  // ---------- server ----------
  // JSON dei dati: Tecnici/<Nome>/Ore mensili · PDF: Report Mensili/<AAAA-MM Mese>/
  // il titolare ha riaperto o azzerato un mese: toglie il rapporto già inviato (o tutto il mese) e conferma al server
  async function riaperture() {
    let R = {}; try { R = (await (await SRV.call('/api/ore/riaperture', { timeout: 8000 })).json()).riaperture || {}; } catch { return 0; }
    let n = 0;
    for (const m of Object.keys(R)) {
      const az = !!R[m].azzera, all = await load(), x = all[m];
      if (x) {
        if (x.rep && x.rep.key) { try { await bDel(x.rep.key); } catch {} }
        if (az) delete all[m]; else { x.rep = null; x.mod = Date.now(); x.svmod = 0; }
        await kvSet('mesi', all);
      }
      try { await SRV.call('/api/ore/riaperture/ok', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mese: m }), timeout: 8000 }); } catch { continue; }
      ui.msg = (az ? 'Il titolare ha azzerato le ore di ' : 'Il titolare ha riaperto le ore di ') + MESI[+m.slice(5) - 1] + ' ' + m.slice(0, 4) + (az ? ': compilale da capo.' : ': controllale e invia di nuovo il rapporto.'); n++;
    }
    return n;
  }
  async function sync(put) {
    let n = 0;
    const u = AUTH.user(); if (!u) return 0;
    n += await riaperture();
    const dir = 'Tecnici/' + (u.folder || clean(u.name)) + '/Ore mensili';
    const all = await load();
    for (const m of Object.keys(all)) {
      const x = all[m];
      if (x.rows.length && x.mod > x.svmod) {
        const dati = { tecnico: u.name, utente: u.username, mese: m, aggiornato: new Date(x.mod).toISOString(),
          righe: x.rows.map(r => ({ data: r.d, voce: r.n, luogo: r.l || '', ore: nh(r.h) })),
          giornate: Object.fromEntries(Object.entries(totali(x.rows).t).map(([k, v]) => [k, Math.round(v / 8 * 100) / 100])) };
        await put(dir, `Ore_${m}.json`, new Blob([JSON.stringify(dati, null, 1)], { type: 'application/json' }));
        const mod = x.mod;
        const a = await load(); if (a[m]) { a[m].svmod = mod; await kvSet('mesi', a); } n++;
      }
      if (x.rep && !x.rep.sv) {
        const b = await bGet(x.rep.key);
        if (b) { await put('Report Mensili/' + m + ' ' + MESI[+m.slice(5) - 1], x.rep.name, b); await bDel(x.rep.key); const a = await load(); if (a[m] && a[m].rep) { a[m].rep.sv = true; await kvSet('mesi', a); } n++; }
      }
    }
    return n;
  }

  // stato per il promemoria: il rapporto del mese scorso è stato inviato?
  async function scorsoInviato() {
    const [y, m] = mk(iso(new Date())).split('-').map(Number), pr = mk(iso(new Date(y, m - 2, 1))), x = (await load())[pr];
    return !!(x && x.rep);
  }
  function vaiScorso() { const [y, m] = mk(iso(new Date())).split('-').map(Number); cur = mk(iso(new Date(y, m - 2, 1))); ui.view = 'mese'; }
  return { view, actions, sync, scorsoInviato, vaiScorso };
})();
