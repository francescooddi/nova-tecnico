/* Nova Tecnici — documenti personali (passaporto, carta d'identità, altro): foto dal telefono → cartella del tecnico su OneDrive.
   Li può aprire solo il titolare o un amministratore. Un nuovo caricamento sostituisce il vecchio. */
const DOC = (() => {
  const TIPI = [['passaporto', 'Passaporto', '🛂'], ['carta_identita', 'Carta d’identità', '🪪']];
  const dirDoc = () => 'Tecnici/' + (AUTH.user().folder || clean(AUTH.user().name)) + '/Documenti';
  let elenco = null, errore = '', carico = false, tipoCorrente = '', nomeAltro = '';
  async function leggi() {
    if (carico || !navigator.onLine || !SRV.on()) return;
    carico = true;
    try { elenco = (await (await SRV.call('/api/documenti', { timeout: 10000 })).json()).items; errore = ''; }
    catch (e) { errore = e.message || 'errore'; }
    carico = false;
  }
  const fData = s => s ? new Date(s * 1000).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const nomeFile = (base) => clean(base).replace(/ /g, '_').toLowerCase().slice(0, 40);
  // foto → JPG ridotto ma leggibile (max 2000 px sul lato lungo)
  async function riduci(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('immagine non leggibile')); i.src = url; });
      const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      return await new Promise((ok, ko) => cv.toBlob(b => b ? ok(b) : ko(new Error('conversione non riuscita')), 'image/jpeg', 0.85));
    } finally { URL.revokeObjectURL(url); }
  }
  async function carica(file) {
    const base = tipoCorrente === 'altro' ? nomeFile(nomeAltro) : tipoCorrente;
    if (!base) { ui.msg = 'Scrivi prima che documento è.'; return; }
    if (!navigator.onLine || !SRV.on()) { ui.msg = 'Per caricare un documento serve la rete: riprova quando sei collegato.'; return; }
    busy(true);
    try {
      const b = await riduci(file);
      await SRV.put(dirDoc(), base + '.jpg', b);
      ui.msg = 'Documento caricato: ' + base.replace(/_/g, ' ') + '.'; elenco = null; await leggi();
    } catch (e) { ui.msg = 'Errore: ' + (e.message || e); }
    busy(false); render();
  }
  async function view() {
    if (elenco === null) leggi().then(() => { if (ui.view === 'doc') render(); });
    const ha = n => (elenco || []).find(x => x.name.toLowerCase() === n + '.jpg');
    const riga = ([k, t, ic]) => { const d = ha(k); return `<div class="box"><b>${ic} ${t}</b><br><small>${d ? '✅ caricato il ' + fData(d.mtime) : (elenco === null ? '…' : 'non ancora caricato')}</small>
      <button class="sec" data-act="docfoto" data-k="${k}">📷 ${d ? 'Sostituisci con una nuova foto' : 'Scatta una foto'}</button></div>`; };
    const altri = (elenco || []).filter(x => !TIPI.some(([k]) => x.name.toLowerCase() === k + '.jpg'));
    return `<h1>🪪 I miei documenti</h1>
    <small>Foto dei tuoi documenti per l'azienda. Le possono vedere solo il titolare e gli amministratori. Se ne carichi una nuova, sostituisce la precedente.</small>
    ${TIPI.map(riga).join('')}
    <div class="box"><b>📄 Altro documento</b>
      <input type="text" id="docnome" placeholder="Che documento è? (es. patente, visto)" value="${esc(nomeAltro)}" maxlength="40" autocomplete="off">
      ${altri.length ? '<small>Già caricati: ' + altri.map(x => esc(x.name.replace(/\.jpe?g$/i, '').replace(/_/g, ' ')) + ' (' + fData(x.mtime) + ')').join(', ') + '</small>' : ''}
      <button class="sec" data-act="docfoto" data-k="altro">📷 Scatta una foto</button></div>
    ${errore ? '<div class="msg">⚠️ ' + esc(errore) + '</div>' : ''}
    <small>Serve la rete per caricare. Per usare una foto già nella galleria, nella schermata della fotocamera scegli la galleria.</small>
    <button class="sec" data-act="docback" style="margin-top:14px">← Indietro</button>`;
  }
  const actions = {
    docopen() { elenco = null; ui.view = 'doc'; },
    docback() { ui.view = 'home'; },
    docfoto(el) {
      tipoCorrente = el.dataset.k; const inp = document.getElementById('docnome'); if (inp) nomeAltro = inp.value;
      if (tipoCorrente === 'altro' && !nomeFile(nomeAltro)) { ui.msg = 'Scrivi prima che documento è.'; return; }
      document.getElementById('docin').click(); return false;
    }
  };
  document.addEventListener('input', e => { if (e.target.id === 'docnome') nomeAltro = e.target.value; });
  document.addEventListener('change', e => { if (e.target.id !== 'docin') return; const f = e.target.files[0]; e.target.value = ''; if (f) carica(f); });
  return { view, actions };
})();
