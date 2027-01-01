'use strict';
/* Nova Tecnici — (derivata da Nova Trasferta) tutto nel telefono: foto, collage e archivio restano in IndexedDB.
   OneDrive è opzionale (accesso Microsoft con PKCE, nessun server). */

const PER = 3, MAXH = 2000, PAD = 24;

// ---------- archivio locale (IndexedDB) ----------
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('nova-tecnico', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    d.createObjectStore('kv'); d.createObjectStore('blobs'); d.createObjectStore('trips', { keyPath: 'id' });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
function tx(store, mode, fn) {
  return dbp.then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req ? req.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}
const kvGet = k => tx('kv', 'readonly', s => s.get(k));
const kvSet = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
const bGet = k => tx('blobs', 'readonly', s => s.get(k));
const bPut = (k, v) => tx('blobs', 'readwrite', s => s.put(v, k));
const bDel = k => tx('blobs', 'readwrite', s => s.delete(k));
const tGet = id => tx('trips', 'readonly', s => s.get(id));
const tAll = () => tx('trips', 'readonly', s => s.getAll());
const tPut = t => tx('trips', 'readwrite', s => s.put(t));
const tDel = id => tx('trips', 'readwrite', s => s.delete(id));
// aggiorna sempre partendo dalla versione salvata (evita sovrascritture tra sync e interfaccia)
async function mutate(id, fn) {
  const t = await tGet(id);
  if (!t) return null;
  fn(t); await tPut(t); return t;
}

// ---------- utilità ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = n => (n || '').replace(/[^\p{L}\p{N}_\- ]/gu, '').trim().slice(0, 60);
const pad2 = n => String(n).padStart(2, '0');
function tempName() {
  const d = new Date();
  return `Provvisoria_${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}
const isTemp = t => t.name.startsWith('Provvisoria_');
const busy = on => { $('#busy').hidden = !on; };

// ---------- ritaglio automatico dello scontrino ----------
// Cerca la zona chiara più grande (la carta) e restituisce il rettangolo che la contiene.
// Se non trova un contrasto netto, restituisce null e la foto resta intera.
function findPaperBox(bm) {
  const S = 320, sc = Math.min(1, S / Math.max(bm.width, bm.height));
  const w = Math.max(2, Math.round(bm.width * sc)), h = Math.max(2, Math.round(bm.height * sc));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bm, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, n = w * h;
  const L = new Uint8Array(n), hist = new Float64Array(256);
  for (let i = 0; i < n; i++) { const v = (d[4 * i] * 77 + d[4 * i + 1] * 150 + d[4 * i + 2] * 29) >> 8; L[i] = v; hist[v]++; }
  // soglia di Otsu
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = -1, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; t = i; }
  }
  let sB2 = 0, nB = 0, sF2 = 0, nF = 0;
  for (let i = 0; i < n; i++) { if (L[i] > t) { sF2 += L[i]; nF++; } else { sB2 += L[i]; nB++; } }
  if (!nB || !nF || sF2 / nF - sB2 / nB < 45) return null;           // contrasto troppo basso
  // componente chiara più grande (riempimento a pila)
  const lab = new Int32Array(n), stack = new Int32Array(n);
  let bestSize = 0, bestId = 0, id = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (L[s0] <= t || lab[s0]) continue;
    id++; let sp = 0, size = 0;
    stack[sp++] = s0; lab[s0] = id;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p / w) | 0; size++;
      if (x > 0 && L[p - 1] > t && !lab[p - 1]) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && L[p + 1] > t && !lab[p + 1]) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && L[p - w] > t && !lab[p - w]) { lab[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && L[p + w] > t && !lab[p + w]) { lab[p + w] = id; stack[sp++] = p + w; }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
  }
  if (bestSize < n * 0.06) return null;                              // niente di abbastanza grande
  // punti di contorno della carta
  const pts = [];
  for (let p = 0; p < n; p++) {
    if (lab[p] !== bestId) continue;
    const x = p % w, y = (p / w) | 0;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || lab[p - 1] !== bestId || lab[p + 1] !== bestId || lab[p - w] !== bestId || lab[p + w] !== bestId) pts.push(x, y);
  }
  // rettangolo di area minima (anche inclinato): prova gli angoli da -45° a +45°
  const fit = ang => {
    const co = Math.cos(ang), si = Math.sin(ang);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (let i = 0; i < pts.length; i += 2) {
      const u = pts[i] * co + pts[i + 1] * si, v = -pts[i] * si + pts[i + 1] * co;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    return { ang, u0, u1, v0, v1, area: (u1 - u0) * (v1 - v0) };
  };
  let r = null;
  for (let deg = -45; deg <= 45; deg++) { const f = fit(deg * Math.PI / 180); if (!r || f.area < r.area) r = f; }
  const c0 = r.ang;
  for (let d = -1; d <= 1.001; d += 0.2) { const f = fit(c0 + d * Math.PI / 180); if (f.area < r.area) r = f; }
  if (Math.abs(r.ang) < 0.7 * Math.PI / 180) r = fit(0);            // praticamente dritto: niente rotazione
  const inset = Math.max(1.5, 0.005 * Math.max(w, h));              // taglia il bordo sfumato
  const u0 = r.u0 + inset, u1 = r.u1 - inset, v0 = r.v0 + inset, v1 = r.v1 - inset;
  const rw = u1 - u0 + 1, rh = v1 - v0 + 1;
  if (rw < 8 || rh < 8) return null;
  if (r.ang === 0 && rw > w * 0.95 && rh > h * 0.95) return null;  // già a tutto schermo
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, co = Math.cos(r.ang), si = Math.sin(r.ang);
  return { cx: (cu * co - cv * si) / sc, cy: (cu * si + cv * co) / sc,
           w: Math.round(rw / sc), h: Math.round(rh / sc), ang: r.ang };
}

// ritaglia (e raddrizza) la carta in un canvas a parte
function cropToCanvas(bm, box) {
  const c = document.createElement('canvas'); c.width = box.w; c.height = box.h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.translate(box.w / 2, box.h / 2); g.rotate(-box.ang); g.drawImage(bm, -box.cx, -box.cy);
  return c;
}

// ---------- collage ----------
async function makeCollageBlob(blobs, crop) {
  const parts = [];
  for (const b of blobs) {
    const bm = await createImageBitmap(b, { imageOrientation: 'from-image' });
    const box = crop ? findPaperBox(bm) : null;
    if (box) { const cv = cropToCanvas(bm, box); bm.close(); parts.push({ bm: cv, sx: 0, sy: 0, sw: cv.width, sh: cv.height }); }
    else parts.push({ bm, sx: 0, sy: 0, sw: bm.width, sh: bm.height });
  }
  const h = Math.min(Math.max(...parts.map(p => p.sh)), MAXH);
  const ws = parts.map(p => Math.round(p.sw * h / p.sh));
  const W = ws.reduce((a, b) => a + b, 0) + PAD * (parts.length + 1);
  const c = document.createElement('canvas');
  c.width = W; c.height = h + 2 * PAD;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  let x = PAD;
  parts.forEach((p, i) => { g.drawImage(p.bm, p.sx, p.sy, p.sw, p.sh, x, PAD, ws[i], h); x += ws[i] + PAD; if (p.bm.close) p.bm.close(); else p.bm.width = p.bm.height = 0; });
  const out = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Collage non riuscito')), 'image/jpeg', 0.92));
  c.width = c.height = 0;
  return out;
}

const numC = c => +((/\/c(\d+)$/.exec(c.key) || [])[1] || 0);
async function flush(id) {
  const t = await tGet(id);
  if (!t || !t.pending.length) return false;
  const blobs = [];
  const keys = t.pending.slice(0, PER);                                // al massimo 3 foto per collage
  for (const k of keys) blobs.push(await bGet(k));
  const crop = (await kvGet('crop')) !== false;
  const out = await makeCollageBlob(blobs, crop);
  const n = t.riusa || t.nCollage + 1, key = `${t.id}/c${n}`;          // collage disfatto: stesso numero e stesso nome, così su OneDrive sostituisce quello di prima
  await bPut(key, out);
  await mutate(id, x => {
    x.nCollage = Math.max(x.nCollage, n); x.pending = x.pending.filter(k => !keys.includes(k)); delete x.riusa;
    x.collages.push({ key, name: `scontrini_${pad2(n)}.jpg`, up: false, keys, crop, v: Date.now() });
    x.collages.sort((a, b) => numC(a) - numC(b));
  });
  return true;
}

// «Rifai»: la foto nuova prende il posto di quella sbagliata
async function rifaiFoto(vecchia, f) {
  const id = await kvGet('cur');
  if (!id || !f || !vecchia) return;
  busy(true);
  try {
    const t = await tGet(id);
    if (!t.pending.includes(vecchia)) throw new Error('La foto è già in un collage');
    const n = t.nPhoto + 1, key = `${id}/p${n}`, sost = k => k === vecchia ? key : k;
    await bPut(key, f);
    await mutate(id, x => { x.nPhoto = n; x.photos = x.photos.map(sost); x.pending = x.pending.map(sost); });
    await bDel(vecchia);
  } catch (e) { ui.msg = 'Errore: ' + (e.message || e); }
  busy(false);
  await render();
}

async function addPhotos(files) {
  const id = await kvGet('cur');
  if (!id || !files.length) return;
  busy(true);
  try {
    for (const f of files) {
      const t = await tGet(id);
      const n = t.nPhoto + 1, key = `${id}/p${n}`;
      await bPut(key, f);
      await mutate(id, x => { x.nPhoto = n; x.photos.push(key); x.pending.push(key); });
      if (!t.riusa && t.pending.length + 1 >= PER) await flush(id);      // con un collage disfatto si aspetta «Rifai il collage»
    }
  } catch (e) { ui.msg = 'Errore: ' + (e.message || e); }
  busy(false);
  await render(); sync();
}

// ---------- salva / condividi ----------
async function saveFiles(t, items) {
  const files = [];
  for (const c of items) files.push(new File([await bGet(c.key)], `${t.name}_${c.name}`, { type: 'image/jpeg' }));
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files, title: t.name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    await new Promise(r => setTimeout(r, 400));
  }
}

// ---------- OneDrive (opzionale) ----------
const OD = {
  auth: 'https://login.microsoftonline.com/common/oauth2/v2.0',
  graph: 'https://graph.microsoft.com/v1.0',
  scope: 'Files.ReadWrite offline_access',
  redirect: location.origin + location.pathname,
  async clientId() { return (await kvGet('od_cid')) || ''; },
  async connected() { return false; },          // il tecnico non usa OneDrive in prima persona: crea cartelle e nomi solo il titolare o un amministratore (via server)
  b64(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  async login() {
    const cid = await this.clientId();
    const ver = this.b64(crypto.getRandomValues(new Uint8Array(48)));
    const chal = this.b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)));
    localStorage.setItem('od_ver', ver);
    location.href = this.auth + '/authorize?' + new URLSearchParams({
      client_id: cid, response_type: 'code', redirect_uri: this.redirect, response_mode: 'query',
      scope: this.scope, code_challenge: chal, code_challenge_method: 'S256', state: 'nova'
    });
  },
  async tokenCall(params) {
    const r = await fetch(this.auth + '/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: await this.clientId(), scope: this.scope, ...params })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error_description || ('Errore ' + r.status)); e.code = j.error; throw e; }
    const old = await kvGet('od_tok');
    await kvSet('od_tok', { access: j.access_token, refresh: j.refresh_token || (old && old.refresh) || '', exp: Date.now() + j.expires_in * 1000 });
    return j.access_token;
  },
  async handleRedirect() {
    const p = new URLSearchParams(location.search);
    if (p.get('state') !== 'nova' || !(p.get('code') || p.get('error'))) return;
    history.replaceState(null, '', location.pathname);
    if (p.get('error')) { ui.msg = 'OneDrive: ' + (p.get('error_description') || p.get('error')); ui.view = 'od'; return; }
    try {
      await this.tokenCall({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: this.redirect, code_verifier: localStorage.getItem('od_ver') || '' });
      ui.msg = 'OneDrive collegato.';
    } catch (e) { ui.msg = 'OneDrive: ' + e.message; }
    ui.view = 'od';
  },
  async token() {
    const t = await kvGet('od_tok');
    if (!t) throw new Error('LOGIN');
    if (t.exp > Date.now() + 60000) return t.access;
    try { return await this.tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh }); }
    catch (e) {
      if (e.code) { await kvSet('od_tok', null); throw new Error('LOGIN'); }   // rifiutato dal server
      throw e;                                                                  // rete assente
    }
  },
  async req(path, opt = {}) {
    const url = path.startsWith('http') ? path : this.graph + path;
    const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + await this.token() } });
    if (r.status === 401) { await kvSet('od_tok', null); throw new Error('LOGIN'); }
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || ('Errore ' + r.status)); }
    return r;
  },
  base: id => id ? `/me/drive/items/${id}` : '/me/drive/root',
  async folders(id) {
    let url = this.base(id) + '/children?$select=id,name,folder,webUrl&$top=200', out = [];
    while (url) {
      const j = await (await this.req(url)).json();
      out.push(...j.value.filter(i => i.folder).map(i => ({ id: i.id, name: i.name, url: i.webUrl || '' })));
      url = j['@odata.nextLink'];
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  async ensureFolder(pid, name) {
    const f = (await this.folders(pid)).find(x => x.name.toLowerCase() === name.toLowerCase());
    if (f) return f;
    const j = await (await this.req(this.base(pid) + '/children', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' })
    })).json();
    return { id: j.id, name: j.name, url: j.webUrl || '' };
  },
  async rename(id, name) {
    const j = await (await this.req(this.base(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })).json();
    return j.webUrl || '';
  },
  async upload(pid, name, blob) {
    const p = `${this.base(pid)}:/${encodeURIComponent(name)}:`;
    if (blob.size <= 3.5e6) {
      await this.req(p + '/content?@microsoft.graph.conflictBehavior=replace', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: blob });
      return;
    }
    const s = await (await this.req(p + '/createUploadSession', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) })).json();
    const CH = 3276800;   // multiplo di 320 KiB
    for (let pos = 0; pos < blob.size; pos += CH) {
      const end = Math.min(pos + CH, blob.size);
      const r = await fetch(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${pos}-${end - 1}/${blob.size}` }, body: blob.slice(pos, end) });
      if (!r.ok) throw new Error('Caricamento fallito (' + r.status + ')');
    }
  }
};

let syncing = false;
async function sync() {
  SRV.sync();
  if (syncing || !navigator.onLine) return;
  const dest = await kvGet('od_dest');
  if (!dest || !(await OD.connected())) return;
  syncing = true;
  try {
    for (const t0 of await tAll()) {
      if (t0.rep && !t0.rep.up) {
        let t = await tGet(t0.id);
        if (!t.od) { const f = await OD.ensureFolder(dest.id, t.name); t = await mutate(t.id, x => { x.od = f; }); }
        const pdf = await bGet(t.rep.key);
        if (pdf) { await OD.upload(t.od.id, t.rep.name, pdf); await mutate(t.id, x => { if (x.rep && x.rep.key === t0.rep.key) x.rep.up = true; }); }
      }
      for (const c0 of t0.collages.filter(c => !c.up)) {
        let t = await tGet(t0.id);
        if (!t.od) {
          const f = await OD.ensureFolder(dest.id, t.name);
          t = await mutate(t.id, x => { x.od = f; });
        }
        await OD.upload(t.od.id, c0.name, await bGet(c0.key));
        await mutate(t.id, x => { const c = x.collages.find(k => k.key === c0.key && k.v === c0.v); if (c) c.up = true; });
      }
    }
    await kvSet('od_err', '');
  } catch (e) {
    await kvSet('od_err', e.message === 'LOGIN' ? 'Accesso scaduto: ricollega OneDrive.' : (e.message === 'Failed to fetch' ? 'Senza rete: resta in coda.' : e.message));
  }
  syncing = false;
  if (ui.view !== 'od-pick') render();
}
window.addEventListener('online', sync);

// ---------- interfaccia ----------
const ui = { view: 'home', tid: null, msg: '', uid: null, odst: [], odnames: [] };
if (/[?&]home=1/.test(location.search)) ui.nohome = true;       // aperta dall'app titolare («Mie»): parte dall'elenco delle trasferte, non da quella in corso
let urls = [];
const hero = '<div class="hero"><img src="sfondo.jpg" alt="Nova Automation"></div>';
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (ui.view === 'home') render(); });

async function odLabel() {
  const cid = await OD.clientId();
  if (!cid) return 'da configurare';
  if (!(await OD.connected())) return 'non collegato';
  const d = await kvGet('od_dest');
  const q = (await tAll()).reduce((n, t) => n + t.collages.filter(c => !c.up).length + (t.rep && !t.rep.up ? 1 : 0), 0);
  return (d ? d.path : 'scegli la cartella') + (q ? ` · in coda ${q}` : '');
}

function thumb(blob) { const u = URL.createObjectURL(blob); urls.push(u); return u; }

async function render() {
  urls.forEach(URL.revokeObjectURL); urls = [];
  const msg = ui.msg ? `<div class="msg">${esc(ui.msg)}</div>` : '';
  ui.msg = '';
  if (AUTH.needsView()) { $('#app').innerHTML = hero + msg + AUTH.view(); return; }
  if (NOTI.richiesta()) { $('#app').innerHTML = hero + msg + NOTI.schermata(); return; }
  const cur = await kvGet('cur');
  if (ui.view === 'home' && cur && !ui.nohome) { const t = await tGet(cur); if (t && t.status === 'open') { ui.view = 'trip'; } else await kvSet('cur', null); }
  ui.nohome = true;
  if (ui.view === 'trip' && !cur) ui.view = 'home';
  let h = '';
  if (ui.view === 'tv') h = await viewTv();
  else if (ui.view === 'mese') h = await MESE.view();
  else if (ui.view === 'trip') h = await viewTrip(cur);
  else if (ui.view === 'arch') h = await viewArchivio();
  else if (ui.view === 'detail') h = await viewDetail();
  else if (ui.view === 'od') h = await viewOd();
  else if (ui.view === 'srv') h = await SRV.view();
  else if (ui.view === 'doc') h = await DOC.view();
  else if (ui.view === 'ore') h = await ORE.view();
  else h = await viewHome();
  $('#app').innerHTML = hero + msg + h;
}

const MESI_C = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MESI_L = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const isoD = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const pD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const periodo = (a, b) => { const x = pD(a), y = pD(b); return a === b ? `${x.getDate()} ${MESI_C[x.getMonth()]} ${x.getFullYear()}` : (x.getMonth() === y.getMonth() && x.getFullYear() === y.getFullYear() ? `${x.getDate()}–${y.getDate()} ${MESI_C[y.getMonth()]} ${y.getFullYear()}` : `${x.getDate()} ${MESI_C[x.getMonth()]} – ${y.getDate()} ${MESI_C[y.getMonth()]} ${y.getFullYear()}`); };
const RT = { none: 'Nessuno', fosber: 'Fosber', nova: 'Nova' };
const rtGet = uid => { try { return localStorage.getItem('tec_rt_' + uid) || 'fosber'; } catch { return 'fosber'; } };
const rtSet = (uid, v) => { try { localStorage.setItem('tec_rt_' + uid, v); } catch {} };
// tipo di trasferta (Italia / EU / Extra EU): scelto all'avvio, poi viaggia con le ore importate nel resoconto mensile
const TT = { uff: 'Ufficio', ita: 'Italia', eu: 'EU', noeu: 'Extra EU' };
const ttGet = uid => { try { return localStorage.getItem('tec_tt_' + uid) || ''; } catch { return ''; } };
const ttSet = (uid, v) => { try { localStorage.setItem('tec_tt_' + uid, v); } catch {} };
const ttSelect = (uid, sel) => `<label>Tipo di trasferta<select data-tt="${esc(uid)}"><option value="">— scegli —</option>${Object.keys(TT).map(k => `<option value="${k}"${k === sel ? ' selected' : ''}>${TT[k]}</option>`).join('')}</select></label>`;

// ---------- archivio trasferte ----------
// archiviata = chiusa dal tecnico oppure già terminata (data di fine passata)
const isArch = (x, bySid, oggi) => { const l = bySid[x.uid]; return x.fine < oggi || !!(l && l.status === 'closed'); };
// trasferte chiuse che il titolare ha poi tolto dalle assegnazioni: restano sul telefono finché non le elimini
const tolteChiuse = loc => (AUTH.stamp() && !AUTH.err()) ? loc.filter(t => t.sid && t.status === 'closed' && !AUTH.trips().some(x => x.uid === t.sid)) : [];
async function archivioElenco() {
  const oggi = isoD(new Date()), loc = await tAll(), bySid = {}; loc.forEach(t => { if (t.sid) bySid[t.sid] = t; });
  const q = (ui.aq || '').trim().toLowerCase();
  const voci = AUTH.trips().filter(x => isArch(x, bySid, oggi)).map(x => ({ a: true, uid: x.uid, nome: x.nome, luogo: x.luogo || '', inizio: x.inizio, fine: x.fine, cart: x.cartella_tecnico || '', l: bySid[x.uid] }))
    .concat(tolteChiuse(loc).map(t => ({ a: false, id: t.id, nome: t.name, luogo: t.luogo || '', inizio: t.inizio || isoD(new Date(t.created)), fine: t.fine || t.inizio || isoD(new Date(t.created)), cart: '', l: t, tolta: true })))
    .concat(loc.filter(t => !t.sid && t.status === 'closed').map(t => { const d = t.inizio || isoD(new Date(t.created)); return { a: false, id: t.id, nome: t.name, luogo: t.luogo || '', inizio: d, fine: d, cart: '', l: t }; }))
    .filter(v => !q || (v.nome + ' ' + v.luogo + ' ' + v.cart).toLowerCase().includes(q))
    .sort((a, b) => a.fine < b.fine ? 1 : a.fine > b.fine ? -1 : 0);
  if (!voci.length) return `<div class="box"><small>${q ? 'Nessuna trasferta trovata.' : 'Nessuna trasferta archiviata: qui finiscono quelle chiuse o terminate.'}</small></div>`;
  let out = '', anno = '';
  for (const v of voci) {
    const y = v.fine.slice(0, 4); if (y !== anno) { anno = y; out += `<h1 style="margin-top:14px">${y}</h1>`; }
    const l = v.l, tag = [];
    if (l && l.ore && l.ore.firma) tag.push('✍️ firmato');
    if (l && l.rep) tag.push(l.rep.sv ? '☁️ rapporto sul server' : '⏳ rapporto in coda');
    if (l && l.collages && l.collages.length) tag.push('🖼 ' + l.collages.length + ' collage');
    out += `<a class="fld" data-act="${v.a ? 'tview' : 'detail'}" ${v.a ? `data-uid="${esc(v.uid)}"` : `data-id="${esc(v.id)}"`}>📅 <b>${esc(v.nome)}</b>${l && l.status === 'closed' ? ' <small>· chiusa</small>' : ''}${v.tolta ? ' <small style="color:#f59e0b">· non più assegnata</small>' : ''}<br><small>${periodo(v.inizio, v.fine)}${v.luogo ? ' · ' + esc(v.luogo) : ''}${tag.length ? ' · ' + tag.join(' · ') : ''}</small></a>`;
  }
  return `<div class="box">${out}</div>`;
}
async function viewArchivio() {
  return `<h1>🗂 Archivio trasferte</h1><small>Trasferte chiuse o terminate: toccane una per rivedere ore, rapporto e collage.</small>
  <input type="search" id="aq" placeholder="Cerca per nome, luogo o BES" value="${esc(ui.aq || '')}" autocomplete="off" autocapitalize="off" spellcheck="false">
  <div id="archl">${await archivioElenco()}</div>
  <button class="sec" data-act="back" style="margin-top:14px">← Indietro</button>`;
}
document.addEventListener('input', e => { if (e.target.id === 'aq') { ui.aq = e.target.value; archivioElenco().then(h => { const el = document.getElementById('archl'); if (el) el.innerHTML = h; }); } });

async function viewHome() {
  const u = AUTH.user(), oggi = isoD(new Date());
  const loc = await tAll(), bySid = {};
  loc.forEach(t => { if (t.sid) bySid[t.sid] = t; });
  const tr = AUTH.trips();
  const card = x => {
    const l = bySid[x.uid], st = l ? (l.status === 'open' ? ' <small style="color:var(--verde)">● in corso</small>' : ' <small>· chiusa</small>') : '';
    return `<a class="fld" data-act="tview" data-uid="${esc(x.uid)}">📅 <b>${esc(x.nome)}</b>${st}${x.cartella_tecnico ? '' : ' <small style="color:#f59e0b">⚠️ cartella non associata</small>'}<br><small>${periodo(x.inizio, x.fine)}${x.luogo ? ' · ' + esc(x.luogo) : ''}${(x.altri || []).length ? ' · ' + x.altri.map(esc).join(', ') : ''}</small></a>`;
  };
  const prox = tr.filter(x => !isArch(x, bySid, oggi)), pass = tr.filter(x => isArch(x, bySid, oggi));
  const ts = AUTH.stamp(), err = AUTH.err();
  const nArch = pass.length + loc.filter(t => !t.sid && t.status === 'closed').length + tolteChiuse(loc).length;
  const list = DOC.banner() + `<div class="box"><small>Trasferte assegnate a te</small>${prox.length ? prox.map(card).join('') : '<br><small>Nessuna trasferta in programma.</small>'}
    ${nArch ? `<button class="sec small" data-act="archivio">🗂 Archivio trasferte (${nArch})</button>` : ''}
    <small>${ts ? 'Aggiornato ' + new Date(ts).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Mai aggiornato'}${err ? ' · ⚠️ ' + esc(err) : ''}</small>
    <button class="sec small" data-act="trefresh">🔄 Aggiorna</button></div>`;
  const chiuse = loc.filter(t => t.status === 'closed' && !t.sid).sort((a, b) => b.created - a.created);
  const tolte = AUTH.stamp() && !AUTH.err() ? loc.filter(t => t.sid && t.status !== 'closed' && !tr.some(x => x.uid === t.sid)).sort((a, b) => b.created - a.created) : [];   // il titolare le ha tolte o riassegnate
  const boxTolte = tolte.length ? `<div class="box"><small>⚠️ Non più assegnate a te</small><br><small>Il titolare ha tolto o riassegnato queste trasferte: i dati restano nel telefono ma non vengono più inviati.</small>
    ${tolte.map(t => `<a class="fld" data-act="detail" data-id="${esc(t.id)}">📅 <b>${esc(t.name)}</b>${t.status === 'open' ? ' <small>· aperta</small>' : ''}<br><small>${periodo(t.inizio, t.fine)}</small></a>`).join('')}</div>` : '';
  const bio = await AUTH.bioOk();
  return `<h1>Ciao ${esc((u.name || '').split(' ')[0])}</h1>
  ${list}
  ${boxTolte}
  <h1>Ore del mese</h1>
  <button data-act="mese">🗓 Rapporto ore mensile</button>
  <button class="sec" data-act="docopen">🪪 I miei documenti</button>
  <button class="sec" data-act="srvopen">💻 Server: ${esc(await SRV.label())}</button>
  ${bio ? `<button class="sec" data-act="bio">🔐 Sblocco impronta/viso: ${AUTH.bioOn() ? 'attivo' : 'non attivo'}</button>` : ''}
  <button class="sec" data-act="logout">🚪 Esci (${esc(u.username)})</button>
  ${installEvt ? '<button class="sec" data-act="install">📲 Installa l\'app</button>' : ''}`;
}

// calendario a mesi con i giorni della trasferta evidenziati
function calendario(a, b) {
  const x = pD(a), y = pD(b), out = [];
  let m = new Date(x.getFullYear(), x.getMonth(), 1);
  while (m <= y && out.length < 6) {
    const first = (m.getDay() + 6) % 7, days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    let cells = '<i></i>'.repeat(first);
    for (let d = 1; d <= days; d++) {
      const k = `${m.getFullYear()}-${pad2(m.getMonth() + 1)}-${pad2(d)}`;
      cells += `<span class="cd${k >= a && k <= b ? ' on' : ''}${k === isoD(new Date()) ? ' oggi' : ''}">${d}</span>`;
    }
    out.push(`<div class="cal"><b>${MESI_L[m.getMonth()]} ${m.getFullYear()}</b><div class="cg">${['L', 'M', 'M', 'G', 'V', 'S', 'D'].map(z => `<small>${z}</small>`).join('')}${cells}</div></div>`);
    m = new Date(m.getFullYear(), m.getMonth() + 1, 1);
  }
  return out.join('');
}

// meeting collegati alla trasferta dal titolare (v37; il server vecchio non manda il campo: non si vede nulla)
function meetingBox(uid) {
  const x = uid ? AUTH.trips().find(t => t.uid === uid) : null, l = x && Array.isArray(x.meeting) ? x.meeting : [];
  if (!l.length) return '';
  const oggi = isoD(new Date());
  return `<div class="box"><b>🤝 Meeting</b>${l.map(m => `<div style="margin-top:6px${m.data < oggi ? ';opacity:.55' : ''}">${esc(m.data.slice(8, 10) + '/' + m.data.slice(5, 7))} <b>${esc(m.dalle || '')}${m.alle ? '–' + esc(m.alle) : ''}</b> · ${esc(m.titolo || '')}${m.luogo ? ' <small>(' + esc(m.luogo) + ')</small>' : ''}</div>`).join('')}</div>`;
}

async function viewTv() {
  const x = AUTH.trips().find(t => t.uid === ui.uid);
  if (!x) { ui.view = 'home'; return viewHome(); }
  const l = (await tAll()).find(t => t.sid === x.uid);
  const rt = l ? (l.rtype || 'fosber') : rtGet(x.uid);
  const tt = l ? (l.ttype || '') : ttGet(x.uid);
  const altri = (x.altri && x.altri.length) ? x.altri : (x.tecnici || []).filter(n => n !== AUTH.user().username);
  const btn = l ? (l.status === 'open' ? '▶ Riprendi la trasferta' : '📁 Apri la trasferta chiusa') : '▶ Avvia trasferta';
  return `<h1>${esc(x.nome)}</h1>
  <small>${periodo(x.inizio, x.fine)}${x.luogo ? ' · ' + esc(x.luogo) : ''}${altri.length ? '<br>Con: ' + altri.map(esc).join(', ') : ''}</small>
  ${x.cartella_tecnico ? '' : '<div class="msg">⚠️ Cartella non ancora associata dal titolare: puoi lavorare normalmente, foto, collage e rapporti restano nel telefono e partono da soli appena la cartella viene associata.</div>'}
  <div class="box">${calendario(x.inizio, x.fine)}</div>
  ${meetingBox(x.uid)}
  ${DOC.tripBox(x.uid, x.cartella_tecnico)}
  <div class="box">${ttSelect(x.uid, tt)}<small>Italia / EU / Extra EU: serve per il resoconto mensile delle ore.</small></div>
  <div class="box"><label>Rapporto ore del lavoro
    <select data-rt="${esc(x.uid)}">${Object.keys(RT).map(k => `<option value="${k}"${k === rt ? ' selected' : ''}>${RT[k]}</option>`).join('')}</select></label>
    <small>Nessuno = niente rapporto ore per questo lavoro · Fosber / Nova = modello PDF salvato nella cartella della trasferta.</small></div>
  <button data-act="tstart" data-uid="${esc(x.uid)}">${btn}</button>
  <button class="sec" data-act="back" style="margin-top:14px">← Indietro</button>
  ${l && l.status === 'closed' ? `<button class="red" data-act="del" data-id="${l.id}">🗑 Elimina dall'app (collage, ore e rapporto di questo telefono)</button>` : ''}`;
}

const cropBtn = on => `<button class="sec small" data-act="togglecrop">✂️ Ritaglio automatico: ${on ? 'SÌ' : 'NO'}</button>`;

// foto scattate e non ancora nel collage: si aprono, si rifanno, si eliminano
async function attesaBox(t) {
  const l = [];
  for (const k of t.pending) { const b = await bGet(k); l.push(`<div class="fa">${b ? `<img src="${thumb(b)}" data-act="fotovedi" data-key="${esc(k)}" alt="Foto in attesa">` : '<small>foto non trovata</small>'}
    <button class="sec small" data-act="fotorifai" data-key="${esc(k)}">🔄 Rifai</button><button class="red small" data-act="fotodel" data-key="${esc(k)}">🗑 Elimina</button></div>`); }
  const dis = t.riusa ? `<div class="msg">✏️ Collage <b>scontrini_${pad2(t.riusa)}</b> disfatto: correggi le foto e poi tocca «Rifai il collage». Quello nuovo sostituisce quello di prima.</div>` : '';
  if (!l.length) return dis;
  return `${dis}<div class="box"><small>Foto in attesa: tocca una foto per vederla grande</small><div class="fatt">${l.join('')}</div></div>`;
}
const disfaBtn = (t, c) => t.status === 'open' && c.keys && c.keys.length && c.keys.every(k => t.photos.includes(k)) ? `<button class="sec small" data-act="disfa" data-id="${esc(t.id)}" data-key="${esc(c.key)}">↩️ Disfa collage</button>` : '';

async function viewTrip(id) {
  const t = await tGet(id);
  const cropOn = (await kvGet('crop')) !== false;
  const last = t.collages[t.collages.length - 1];
  const img = last ? `<div class="box"><small>Ultimo collage</small><br><img src="${thumb(await bGet(last.key))}" alt="">${disfaBtn(t, last)}</div>` : '';
  const rt = t.rtype || 'fosber';
  return `<h1>${esc(t.name)}</h1>
  ${t.sdir ? '' : '<div class="msg">⚠️ Cartella non ancora associata: tutto resta nel telefono finché il titolare non la associa.</div>'}
  <small>Collage: ${t.collages.length} · foto in attesa: ${t.pending.length}/${PER}</small>
  ${meetingBox(t.sid)}
  ${await attesaBox(t)}
  <button data-act="cam">📷 Scatta foto</button>
  <button class="sec" data-act="gal">🖼️ Dalla galleria</button>
  ${t.riusa ? (t.pending.length ? '<button data-act="collage">✅ Rifai il collage</button>' : '') : '<button class="sec" data-act="collage">Crea collage ora (1–2 foto)</button>'}
  ${rt !== 'none' ? `<button class="sec" data-act="ore" data-id="${t.id}">⏱ Ore di lavoro (${RT[rt]})</button>` : ''}
  ${t.sid ? ttSelect(t.sid, t.ttype || '') : ''}
  <label>Rapporto ore del lavoro<select data-rt="${esc(t.sid || '')}">${Object.keys(RT).map(k => `<option value="${k}"${k === rt ? ' selected' : ''}>${RT[k]}</option>`).join('')}</select></label>
  ${cropBtn(cropOn)}
  ${img}
  ${t.collages.length ? '<button class="sec" data-act="detail" data-id="' + t.id + '">Tutti i collage · salva / condividi</button>' : ''}
  <button class="red" data-act="close">Chiudi trasferta</button>
  <button class="sec" data-act="back" style="margin-top:14px">🏠 Home</button>`;
}

async function viewDetail() {
  const t = await tGet(ui.tid);
  if (!t) { ui.view = 'home'; return viewHome(); }
  const dest = await OD.connected();
  const items = [];
  for (const c of t.collages) {
    items.push(`<div class="box"><img src="${thumb(await bGet(c.key))}" alt="">
      <div class="row"><small>${esc(c.name)}${dest ? (c.up ? ' · ☁️ caricato' : ' · in coda') : ''}</small></div>
      <div class="row"><button class="sec small" data-act="save" data-key="${c.key}">Salva / condividi</button>
      ${t.status === 'open' && c.keys ? `<button class="sec small" data-act="redo" data-key="${c.key}">${c.crop === false ? '✂️ Ritaglia' : 'Senza ritaglio'}</button>` : ''}</div>${disfaBtn(t, c)}</div>`);
  }
  return `<h1>${esc(t.name)}</h1>
  <small>${t.status === 'closed' ? 'Chiusa' : 'In corso'} · ${t.collages.length} collage</small>
  ${t.collages.length ? '<button data-act="saveall" data-id="' + t.id + '">Salva / condividi tutti</button>' : ''}
  ${(t.rtype || 'fosber') !== 'none' ? `<button class="sec" data-act="ore" data-id="${t.id}">⏱ Ore di lavoro${t.ore && t.ore.firma ? ' · firmato' : ''}</button>` : ''}
  ${t.rep ? `<div class="box"><small>Foglio ore</small><br>📄 ${esc(t.rep.name)}${dest ? (t.rep.up ? ' · ☁️ caricato' : ' · in coda') : ''}
    <button class="sec small" data-act="repsave" data-id="${t.id}">Salva / condividi PDF</button></div>` : ''}
  ${items.join('')}
  <button class="sec" data-act="back" style="margin-top:14px">← Indietro</button>
  ${t.status === 'closed' ? `<button class="red" data-act="del" data-id="${t.id}">Elimina dall'app</button>` : ''}`;
}

async function viewOd() {
  const cid = await OD.clientId();
  const back = '<button class="sec" data-act="back">← Indietro</button>';
  const setup = `<div class="box"><small>ID client dell'app Azure</small>
    <input type="text" id="cid" value="${esc(cid)}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx">
    <button class="sec" data-act="savecid">Salva ID</button>
    <small>URI di reindirizzamento da registrare su Azure (tipo «Applicazione a pagina singola»):<br><code>${esc(OD.redirect)}</code></small></div>`;
  if (!cid) return `<h1>☁️ OneDrive</h1>${setup}${back}`;
  if (!(await OD.connected())) return `<h1>☁️ OneDrive</h1><button data-act="odlogin">Collega OneDrive</button>${setup}${back}`;
  const dest = await kvGet('od_dest'), err = await kvGet('od_err');
  const q = (await tAll()).reduce((n, t) => n + t.collages.filter(c => !c.up).length + (t.rep && !t.rep.up ? 1 : 0), 0);
  const st = ui.odst, names = ui.odnames, path = '/' + names.join('/');
  let list = '', off = '';
  try {
    const fs = await OD.folders(st[st.length - 1] || null);
    list = fs.map(f => `<a class="fld" data-act="odopen" data-id="${f.id}" data-name="${esc(f.name)}">📁 ${esc(f.name)}</a>`).join('');
  } catch (e) {
    off = e.message === 'LOGIN' ? '<small>Accesso scaduto: tocca «Ricollega».</small>' : '<small>Senza rete non posso sfogliare OneDrive.</small>';
  }
  return `<h1>☁️ OneDrive</h1>
  <div class="box"><small>Cartella di destinazione</small><br><b>${esc(dest ? dest.path : '— non scelta —')}</b><br>
   <small>In coda: ${q}${err ? ' · ' + esc(err) : ''}</small></div>
  <button class="sec" data-act="odsync">Sincronizza ora</button>
  <div class="box"><small>Sfoglia: ${esc(path)}</small>
   ${st.length ? '<a class="fld" data-act="odup">⬆️ Livello superiore</a>' : ''}${list}${off}
   <button data-act="odpick">Scegli questa cartella</button>
   </div>
  <button class="sec" data-act="odlogin">Ricollega</button>
  <button class="sec" data-act="odlogout">Scollega</button>
  ${setup}${back}`;
}

// ---------- azioni ----------
const actions = {
  ...ORE.actions,
  ...SRV.actions,
  ...DOC.actions,
  ...AUTH.actions,
  ...MESE.actions,
  ...NOTI.actions,
  archivio() { ui.view = 'arch'; ui.aq = ''; ui.from = ''; },
  tview(el) { ui.from = ui.view === 'arch' ? 'arch' : ''; ui.uid = el.dataset.uid; ui.view = 'tv'; },
  async tstart(el) {
    const x = AUTH.trips().find(q => q.uid === el.dataset.uid); if (!x) return;
    const l = (await tAll()).find(q => q.sid === x.uid);
    if (!l && !ttGet(x.uid)) { ui.msg = 'Scegli prima il tipo di trasferta (Italia, EU o Extra EU).'; return; }
    if (l) { if (l.status === 'open') { await kvSet('cur', l.id); ui.view = 'trip'; } else { ui.tid = l.id; ui.view = 'detail'; } return; }
    const t = { id: 't' + Date.now(), sid: x.uid, name: clean(x.nome) || 'Trasferta', sdir: x.cartella_tecnico || '', sfx: (x.tecnici || []).length > 1 ? '_' + AUTH.user().username : '', ut: '_' + AUTH.user().username, inizio: x.inizio, fine: x.fine, luogo: x.luogo || '',
      rtype: rtGet(x.uid), ttype: ttGet(x.uid), status: 'open', created: Date.now(), nPhoto: 0, nCollage: 0, photos: [], pending: [], collages: [], od: null };
    await tPut(t); await kvSet('cur', t.id); ui.view = 'trip'; sync();
  },
  cam() { $('#cam').click(); return false; },
  gal() { $('#gal').click(); return false; },
  async collage() {
    const id = await kvGet('cur');
    busy(true);
    try {
      if (!(await flush(id))) ui.msg = 'Nessuna foto in attesa.';
      while (((await tGet(id)) || { pending: [] }).pending.length >= PER) await flush(id);      // foto aggiunte mentre il collage era disfatto
    } catch (e) { ui.msg = 'Errore: ' + e.message; }
    busy(false); sync();
  },
  async fotovedi(el) {
    const b = await bGet(el.dataset.key); if (!b) return false;
    const u = URL.createObjectURL(b), o = document.createElement('div'); o.className = 'ov fgr';
    o.innerHTML = `<img src="${u}" alt="Foto"><button class="sec">✕ Chiudi</button>`;
    o.addEventListener('click', () => { o.remove(); URL.revokeObjectURL(u); });
    document.body.appendChild(o); return false;
  },
  fotorifai(el) { rifai = el.dataset.key; camr.click(); return false; },
  async fotodel(el) {
    if (!confirm('Eliminare questa foto?')) return false;
    const id = await kvGet('cur'), k = el.dataset.key;
    await mutate(id, x => { x.pending = x.pending.filter(q => q !== k); x.photos = x.photos.filter(q => q !== k); });
    await bDel(k);
  },
  async disfa(el) {
    const id = el.dataset.id, t = await tGet(id), c = t && t.collages.find(k => k.key === el.dataset.key);
    if (!c || t.status !== 'open') return false;
    if (t.riusa) { ui.msg = `Prima rifai il collage scontrini_${pad2(t.riusa)}, poi puoi disfarne un altro.`; await kvSet('cur', id); ui.view = 'trip'; return; }
    for (const k of c.keys || []) if (!(await bGet(k))) throw new Error('foto originali non più disponibili');
    if (!confirm('Disfare il collage? Le sue foto tornano in attesa: le correggi e rifai il collage, che sostituisce quello di prima.')) return false;
    await mutate(id, x => { x.collages = x.collages.filter(k => k.key !== c.key); x.pending = [...c.keys, ...x.pending]; x.riusa = numC(c); });
    await bDel(c.key); await kvSet('cur', id); ui.view = 'trip';
  },
  async togglecrop() { await kvSet('crop', (await kvGet('crop')) === false); },
  async redo(el) {
    const id = await kvGet('cur') || ui.tid;
    const t = await tGet(id), c = t.collages.find(k => k.key === el.dataset.key);
    if (!c || !c.keys) return;
    busy(true);
    try {
      const crop = c.crop === false;                                  // inverte
      const blobs = [];
      for (const k of c.keys) { const b = await bGet(k); if (!b) throw new Error('Foto originali non più disponibili'); blobs.push(b); }
      await bPut(c.key, await makeCollageBlob(blobs, crop));
      await mutate(id, x => { const y = x.collages.find(k => k.key === c.key); y.crop = crop; y.up = false; y.sv = false; y.v = Date.now(); });
    } catch (e) { ui.msg = 'Errore: ' + e.message; }
    busy(false); sync();
  },
  async close() {
    const id = await kvGet('cur'), t1 = await tGet(id);
    const avv = t1 && t1.riusa && !t1.pending.length ? `\n\nATTENZIONE: il collage scontrini_${pad2(t1.riusa)} è stato disfatto e non rifatto. Se era già su OneDrive, lì resta quello di prima.` : '';
    if (!confirm('Chiudere la trasferta? Le foto originali verranno cancellate (restano i collage).' + avv)) return false;
    busy(true);
    try {
      while (await flush(id));
      const t = await tGet(id);
      for (const k of t.photos) await bDel(k);
      await mutate(id, x => { x.photos = []; x.pending = []; x.status = 'closed'; delete x.riusa; });
      await kvSet('cur', null);
      ui.view = 'detail'; ui.tid = id; ui.msg = 'Trasferta chiusa. Originali cancellati.';
    } catch (e) { ui.msg = 'Errore: ' + e.message; }
    busy(false); sync();
  },
  detail(el) { ui.from = ui.view === 'arch' ? 'arch' : ui.from; ui.tid = el.dataset.id; ui.view = 'detail'; },
  async back() { if (ui.from === 'arch' && (ui.view === 'tv' || ui.view === 'detail')) { ui.view = 'arch'; } else { ui.view = 'home'; ui.from = ''; } },
  async save(el) {
    const t = await tGet(ui.tid);
    await saveFiles(t, t.collages.filter(c => c.key === el.dataset.key)); return false;
  },
  async saveall(el) { const t = await tGet(el.dataset.id); await saveFiles(t, t.collages); return false; },
  async del(el) {
    const t = await tGet(el.dataset.id);
    const nonUp = t.collages.some(c => !c.up) && await OD.connected();
    if (!confirm(`Eliminare «${t.name}» dall'app? ${nonUp ? 'Alcuni collage non sono ancora su OneDrive. ' : ''}Non si può annullare.`)) return false;
    for (const c of t.collages) await bDel(c.key);
    if (t.rep) await bDel(t.rep.key);
    if (t.ore && t.ore.firma) await bDel(t.ore.firma);
    await tDel(t.id); ui.view = ui.from === 'arch' ? 'arch' : 'home'; if (ui.view === 'home') ui.from = '';
  },
  install() { if (installEvt) { installEvt.prompt(); installEvt = null; } return false; },
  // OneDrive
  od() { ui.view = 'od'; ui.odst = []; ui.odnames = []; },
  async savecid() { await kvSet('od_cid', $('#cid').value.trim()); ui.msg = 'ID salvato.'; },
  async odlogin() { await OD.login(); return false; },
  async odlogout() { await kvSet('od_tok', null); ui.msg = 'OneDrive scollegato.'; },
  odopen(el) { ui.odst.push(el.dataset.id); ui.odnames.push(el.dataset.name); },
  odup() { ui.odst.pop(); ui.odnames.pop(); },
  async odpick() {
    await kvSet('od_dest', { id: ui.odst[ui.odst.length - 1] || null, path: '/' + ui.odnames.join('/') });
    for (const t of await tAll()) if (t.collages.some(c => !c.up) || (t.rep && !t.rep.up)) await mutate(t.id, x => { x.od = null; });
    ui.msg = 'Cartella di destinazione scelta.'; sync();
  },
  async odsync() {
    if (!(await kvGet('od_dest'))) ui.msg = 'Scegli prima la cartella di destinazione.';
    else { await sync(); }
  }
};

document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  ev.preventDefault();
  const f = actions[el.dataset.act];
  if (!f) return;
  try { if ((await f(el)) === false) return; } catch (e) { ui.msg = 'Errore: ' + (e.message || e); }
  render();
});
let rifai = '';                                                          // foto da sostituire con «Rifai»
const camr = document.createElement('input'); camr.type = 'file'; camr.accept = 'image/*'; camr.setAttribute('capture', 'environment'); camr.hidden = true; document.body.appendChild(camr);
camr.addEventListener('change', () => { const f = camr.files[0], k = rifai; camr.value = ''; rifai = ''; rifaiFoto(k, f); });
for (const id of ['#cam', '#gal']) {
  $(id).addEventListener('change', e => { const fs = [...e.target.files]; e.target.value = ''; addPhotos(fs); });
}

document.addEventListener('change', async e => {
  const el = e.target;
  if (!el.dataset || el.dataset.rt === undefined || el.tagName !== 'SELECT') return;
  const v = el.value, uid = el.dataset.rt;
  if (uid) rtSet(uid, v);
  const l = uid ? (await tAll()).find(q => q.sid === uid) : null;
  if (l) await mutate(l.id, x => { x.rtype = v; if (x.ore) x.ore.layout = v === 'nova' ? 'nova' : 'fosber'; });
  render();
});

document.addEventListener('change', async e => {
  const el = e.target;
  if (!el.dataset || el.dataset.tt === undefined || el.tagName !== 'SELECT') return;
  const v = el.value, uid = el.dataset.tt;
  if (uid) ttSet(uid, v);
  const l = uid ? (await tAll()).find(q => q.sid === uid) : null;
  if (l) await mutate(l.id, x => { x.ttype = v; });
  render();
});

// ---------- avvio ----------
(async () => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  SRV.fromHash();
  await AUTH.init();
  await render();
  sync();
})();
