(() => {
  'use strict';
  const B = window.Babel;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
  const reduceMotion = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const fmt = n => Number(n).toLocaleString('en-US');
  const later = fn => setTimeout(fn, 0);

  // ---- big-number conversions off the main thread -----------------------------
  const conv = (op, s) => op === 'hex2dec' ? BigInt('0x' + s).toString(10) : BigInt(s).toString(16);
  let worker = null, reqId = 0;
  const pending = new Map();
  try {
    const src = 'self.onmessage=e=>{const{id,op,s}=e.data;try{const out=op==="hex2dec"?BigInt("0x"+s).toString(10):BigInt(s).toString(16);self.postMessage({id,out})}catch(err){self.postMessage({id,error:String(err&&err.message||err)})}}';
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = e => {
      const p = pending.get(e.data.id); if (!p) return;
      pending.delete(e.data.id);
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.out);
    };
    worker.onerror = () => {
      worker = null;
      for (const [id, p] of pending) { pending.delete(id); later(() => { try { p.resolve(conv(p.op, p.s)); } catch (err) { p.reject(err); } }); }
    };
  } catch (e) { worker = null; }
  function bigConvert(op, s) {
    return new Promise((resolve, reject) => {
      if (worker) { const id = ++reqId; pending.set(id, { resolve, reject, op, s }); worker.postMessage({ id, op, s }); }
      else setTimeout(() => { try { resolve(conv(op, s)); } catch (err) { reject(err); } }, 20);
    });
  }
  async function toDec(addr) {
    const d = B.toDecimal(addr, 2048);
    if (d != null) return d;
    return bigConvert('hex2dec', B.toShortHex(addr));
  }
  function shortDigits(d, keep) {
    keep = keep || 24;
    if (d.length <= keep * 2 + 6) return d;
    return d.slice(0, keep) + '…' + d.slice(-keep) + ' (' + fmt(d.length) + ' digits)';
  }
  function sciHTML(log10) {
    const e = Math.floor(log10), m = Math.pow(10, log10 - e);
    let ms = m.toFixed(2), ee = e;
    if (ms === '10.00') { ms = '1.00'; ee++; }
    return ms + ' &times; 10<sup>' + fmt(ee) + '</sup>';
  }
  function totalHTML(F) { return F.n <= 53 ? fmt(F.total) : sciHTML(F.log10Total); }

  function download(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function flash(text) { const el = $('#flash'); el.textContent = text || ''; el.hidden = !text; }
  function note(btn, text) { const was = btn.textContent; btn.textContent = text; setTimeout(() => { btn.textContent = was; }, 1400); }

  function drawVals(canvas, F, vals) {
    if (canvas.width !== F.w || canvas.height !== F.h) { canvas.width = F.w; canvas.height = F.h; }
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(F.w, F.h);
    F.toRGBA(vals, img.data);
    ctx.putImageData(img, 0, 0);
  }

  // A small RGBA thumbnail (tw × th) of a picture, fitted inside and centered.
  // Point-sampled, so a noisy picture still looks like noise rather than averaging to gray.
  function thumbnail(F, vals, tw, th) {
    const out = new Uint8ClampedArray(tw * th * 4);
    const s = Math.min(tw / F.w, th / F.h);
    const dw = Math.max(1, Math.round(F.w * s)), dh = Math.max(1, Math.round(F.h * s));
    const ox = Math.floor((tw - dw) / 2), oy = Math.floor((th - dh) / 2);
    const rgb = F.rgb;
    for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
      const sx = Math.min(F.w - 1, Math.floor((x + 0.5) * F.w / dw)), sy = Math.min(F.h - 1, Math.floor((y + 0.5) * F.h / dh));
      const v = vals[sy * F.w + sx] * 3, o = ((oy + y) * tw + ox + x) * 4;
      out[o] = rgb[v]; out[o + 1] = rgb[v + 1]; out[o + 2] = rgb[v + 2]; out[o + 3] = 255;
    }
    return out;
  }

  // ---- shelf-number boxes ---------------------------------------------------------
  function numberBox(root, stem) {
    const count = $('.count', root), pre = $('.digits', root), title = $('.title', root);
    const copy = $('[data-act="copy"]', root), save = $('[data-act="save"]', root), full = $('[data-act="full"]', root);
    let token = 0, dec = null;
    if (save) save.hidden = framed;
    full.addEventListener('change', () => pre.classList.toggle('full', full.checked));
    copy.addEventListener('click', () => {
      if (!dec) return;
      const fallback = () => {
        const r = document.createRange(); r.selectNodeContents(pre);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        note(copy, 'Selected: press Ctrl+C');
      };
      try { navigator.clipboard.writeText(dec).then(() => note(copy, 'Copied'), fallback); } catch (e) { fallback(); }
    });
    if (save) save.addEventListener('click', () => { if (dec) download(stem + '-shelf-number.txt', new Blob([dec], { type: 'text/plain' })); });
    return {
      async set(addr) {
        const my = ++token; dec = null;
        count.textContent = '';
        if (B.significantBytes(addr) > 2048) pre.textContent = 'Writing out the digits…';
        let d = null;
        try { d = await toDec(addr); } catch (e) { d = null; }
        if (my !== token) return null;
        if (d == null) { pre.textContent = 'This browser could not write the number out in digits.'; return null; }
        dec = d;
        pre.textContent = d;
        pre.scrollTop = 0;
        count.textContent = fmt(d.length) + (d.length === 1 ? ' digit' : ' digits');
        return d;
      },
      clear(text) { token++; dec = null; pre.textContent = text || ''; count.textContent = ''; },
      title(text) { if (title) title.textContent = text; },
      get value() { return dec; },
    };
  }

  async function parseShelf(F, text) {
    const t = String(text).trim().replace(/[\s,_]/g, '');
    const last = F.n <= 53 ? fmt(F.total - 1) : 'a number ' + fmt(F.digits) + ' digits long';
    const tooBig = () => new Error('That shelf is past the end of this archive. Shelf numbers here run from 0 to ' + last + '.');
    if (!t) throw new Error('Type a shelf number, for example 42.');
    let hex;
    if (/^0x[0-9a-f]+$/i.test(t)) hex = t.slice(2);
    else if (/^\d+$/.test(t)) {
      const s = t.replace(/^0+(?=.)/, '');
      if (s.length > F.digits) throw tooBig();
      hex = s.length < 20000 ? BigInt(s).toString(16) : await bigConvert('dec2hex', s);
    } else throw new Error('A shelf number is written in digits, or in hex starting with 0x.');
    try { return B.fromHex(F, hex); } catch (e) { throw tooBig(); }
  }

  // ---- format ---------------------------------------------------------------------
  let F = B.format(640, 416, 'c12');
  const sizeSel = $('#fmt-size'), depthSel = $('#fmt-depth');
  B.SIZES.forEach(([w, h]) => sizeSel.add(new Option(w + ' × ' + h + (w === 640 ? ' (original)' : ''), w + 'x' + h)));
  Object.values(B.DEPTHS).forEach(d => depthSel.add(new Option(d.name, d.id)));
  const paths = new Map();
  function pathFor(Fm, name) {
    const key = Fm.w + 'x' + Fm.h + name;
    if (!paths.has(key)) paths.set(key, B.PATHS[name](Fm.w, Fm.h));
    return paths.get(key);
  }

  function setFormat(nf, addr) {
    const changed = nf !== F;
    F = nf;
    sizeSel.value = F.w + 'x' + F.h; depthSel.value = F.depth.id;
    $('#fmt-total').innerHTML = totalHTML(F);
    $('#shelf-no').placeholder = F.n <= 53 ? '0 to ' + fmt(F.total - 1) : 'for example 42';
    if (!changed && !addr) return;
    arch.sel = 0;
    archShow(addr || F.random());
    procReset();
    stacks.stale = true; cat.stale = true; sorter.stale = true;
    if (srch.source) runSearch();
    enterRoom(room);
  }
  function formatFromSelects() {
    const [w, h] = sizeSel.value.split('x').map(Number);
    setFormat(B.format(w, h, depthSel.value));
  }
  sizeSel.addEventListener('change', formatFromSelects);
  depthSel.addEventListener('change', formatFromSelects);

  // ---- rooms ----------------------------------------------------------------------
  const ROOMS = ['archive', 'search', 'sort', 'catalogue', 'stacks', 'procession', 'spectrum', 'about'];
  const NAMES = { archive: 'Archive', search: 'Search', sort: 'Sort', catalogue: 'Catalogue', stacks: 'Stacks', procession: 'Procession', spectrum: 'Spectrum', about: 'About' };
  let room = null;
  function showRoom() {
    const want = location.hash.slice(1);
    const id = ROOMS.includes(want) ? want : 'archive';
    if (id === room) return;
    if (room === 'procession') procPlay(false);
    if (room === 'spectrum') specPlay(false);
    if (room === 'sort') sortStop();
    room = id;
    for (const r of ROOMS) $('#room-' + r).hidden = r !== id;
    $$('#tabs a').forEach(a => { if (a.dataset.room === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('#page-name').textContent = NAMES[id];
    $('#format').hidden = id === 'spectrum' || id === 'about';
    flash('');
    enterRoom(id);
  }
  function enterRoom(id) {
    if (id === 'sort' && sorter.stale) sortFromArchive();
    if (id === 'catalogue' && cat.stale) catBuild();
    if (id === 'stacks' && stacks.stale) stacksFrom(archSelected());
  }

  // ---- archive --------------------------------------------------------------------
  const arch = { addr: null, count: 1, sel: 0, tiles: [], built: '', token: 0 };
  const archStage = $('#arch-stage');
  const archBox = numberBox($('#arch-box'), 'shelf');
  const archAddrAt = i => i === 0 ? arch.addr : B.add(F, arch.addr, i);
  const archSelected = () => archAddrAt(arch.sel);

  function buildTiles() {
    archStage.textContent = '';
    const cols = Math.sqrt(arch.count);
    archStage.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))';
    archStage.style.gridTemplateRows = 'repeat(' + cols + ', minmax(0, 1fr))';
    archStage.classList.toggle('multi', arch.count > 1);
    arch.tiles = [];
    for (let i = 0; i < arch.count; i++) {
      const cv = document.createElement('canvas');
      cv.width = F.w; cv.height = F.h;
      cv.setAttribute('aria-label', arch.count > 1 ? 'Shelf ' + (i + 1) + ' of ' + arch.count + ' on view' : 'The picture on this shelf');
      cv.addEventListener('click', () => { if (arch.count > 1) { arch.sel = i; archSelect(); } });
      cv.addEventListener('dblclick', () => { if (arch.count > 1) { const a = archAddrAt(i); arch.count = 1; $('#onview').value = '1'; arch.sel = 0; archShow(a); } });
      archStage.appendChild(cv);
      arch.tiles.push(cv);
    }
    arch.built = F.id + '/' + arch.count;
    $('#arch-multi').hidden = arch.count === 1;
  }
  function archShow(addr) {
    arch.addr = addr;
    const my = ++arch.token;
    if (arch.built !== F.id + '/' + arch.count) buildTiles();
    let i = 0;
    const step = () => {
      if (my !== arch.token) return;
      const t0 = performance.now();
      while (i < arch.count && (i === 0 || performance.now() - t0 < 24)) {
        drawVals(arch.tiles[i], F, F.unpack(F.forward(archAddrAt(i)))); i++;
      }
      if (i < arch.count) later(step);
    };
    step();
    archSelect();
  }
  function archSelect() {
    arch.tiles.forEach((t, i) => t.classList.toggle('selected', arch.count > 1 && i === arch.sel));
    archBox.title(arch.count > 1 ? 'Shelf number of the selected shelf' : 'Shelf number');
    archBox.set(archSelected()).then(updateURL);
    stacks.stale = true;
    if (room === 'sort' || sorter.fromArchive) sorter.stale = true;
  }
  function updateURL(d) {
    if (framed || d == null) return;
    try {
      const u = new URL(location.href);
      u.searchParams.set('f', F.id);
      if (d.length <= 2000) u.searchParams.set('n', d); else u.searchParams.delete('n');
      history.replaceState(null, '', u);
    } catch (e) { /* sharing by link is optional */ }
  }
  function step(delta) { arch.sel = 0; archShow(B.add(F, arch.addr, delta * arch.count)); }
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  $('#random').addEventListener('click', () => { arch.sel = 0; archShow(F.random()); });
  $('#onview').addEventListener('change', e => { arch.count = +e.target.value; arch.sel = 0; archShow(arch.addr); });
  $('#arch-sort').addEventListener('click', () => { sorter.stale = true; });
  const savePng = $('#save-png');
  savePng.hidden = framed;
  savePng.addEventListener('click', e => {
    e.preventDefault();
    const src = arch.tiles[arch.sel];
    const k = Math.max(1, Math.floor(640 / F.w));
    const cv = document.createElement('canvas'); cv.width = F.w * k; cv.height = F.h * k;
    const c = cv.getContext('2d'); c.imageSmoothingEnabled = false; c.drawImage(src, 0, 0, cv.width, cv.height);
    cv.toBlob(b => b && download('shelf-' + F.id + '.png', b), 'image/png');
  });
  document.addEventListener('keydown', e => {
    if (room !== 'archive' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'r' || e.key === 'R') { arch.sel = 0; archShow(F.random()); }
  });
  $('#shelf-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const a = await parseShelf(F, $('#shelf-no').value);
      if (location.hash !== '#archive') location.hash = 'archive';
      flash(''); arch.sel = 0; archShow(a);
    } catch (err) { flash(err.message); }
  });
  $('#load-shelf').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try { const a = await parseShelf(F, await f.text()); flash(''); arch.sel = 0; archShow(a); }
    catch (err) { flash(err.message); }
    e.target.value = '';
  });

  // ---- search ---------------------------------------------------------------------
  const srch = { source: null, name: '', vals: null, addr: null, F: null };
  const searchBox = numberBox($('#search-box'), 'found');
  function runSearch() {
    if (!srch.source) return;
    const off = document.createElement('canvas'); off.width = F.w; off.height = F.h;
    const c = off.getContext('2d', { willReadFrequently: true });
    const src = srch.source, iw = src.naturalWidth || src.width, ih = src.naturalHeight || src.height;
    const fill = $('#fit-fill').checked;
    const s = fill ? Math.max(F.w / iw, F.h / ih) : Math.min(F.w / iw, F.h / ih);
    c.fillStyle = '#000'; c.fillRect(0, 0, F.w, F.h);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(src, (F.w - iw * s) / 2, (F.h - ih * s) / 2, iw * s, ih * s);
    srch.vals = F.quantize(c.getImageData(0, 0, F.w, F.h).data, $('#dither').checked);
    srch.F = F;
    srch.addr = F.inverse(F.pack(srch.vals));
    drawVals($('#search-canvas'), F, srch.vals);
    $('#search-source').textContent = srch.name;
    searchBox.set(srch.addr);
  }
  function loadFile(file) {
    if (!file || !/^image\//.test(file.type)) { flash('That file is not a picture. Try a PNG, JPEG, GIF or WebP file.'); return; }
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { srch.source = img; srch.name = 'Searched: ' + (file.name || 'pasted picture'); flash(''); runSearch(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => { flash('This browser could not open that picture. Try saving it as PNG or JPEG first.'); URL.revokeObjectURL(url); };
    img.src = url;
  }
  const drop = $('#drop');
  $('#search-file').addEventListener('change', e => { loadFile(e.target.files && e.target.files[0]); e.target.value = ''; });
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => loadFile(e.dataTransfer && e.dataTransfer.files[0]));
  document.addEventListener('paste', e => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) if (it.kind === 'file' && /^image\//.test(it.type)) {
      e.preventDefault();
      if (room !== 'search') location.hash = 'search';
      loadFile(it.getAsFile()); return;
    }
  });
  $$('input[name="fit"], #dither').forEach(el => el.addEventListener('change', runSearch));
  $('#open-shelf').addEventListener('click', () => {
    if (!srch.addr) return;
    arch.count = 1; $('#onview').value = '1'; arch.sel = 0; archShow(srch.addr); location.hash = 'archive';
  });
  $('#search-sort').addEventListener('click', () => {
    if (!srch.vals) return;
    sortSetSource(srch.vals, 'Sorting the searched picture.', false); location.hash = 'sort';
  });
  function samplePicture() {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 416;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, 416);
    g.addColorStop(0, '#336699'); g.addColorStop(1, '#99ccff');
    c.fillStyle = g; c.fillRect(0, 0, 640, 416);
    c.strokeStyle = '#ffffff'; c.lineWidth = 6;
    c.beginPath();
    for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i, x = 320 + 170 * Math.cos(a), y = 208 + 170 * Math.sin(a); i ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.closePath(); c.stroke();
    c.fillStyle = '#ff9900'; c.beginPath(); c.arc(320, 208, 16, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffffff'; c.textAlign = 'center';
    c.font = 'bold 34px Georgia, Gelasio, serif'; c.fillText('I was already here.', 320, 120);
    c.font = 'bold 14px Verdana, "DejaVu Sans", sans-serif'; c.fillText('A PICTURE FROM THE PINACOTHECA OF BABEL', 320, 330);
    return cv;
  }

  // ---- sort -----------------------------------------------------------------------
  const sorter = { stale: true, fromArchive: true, vals: null, F: null, timer: null, seq: null, tmp: null, width: 1, seg: 0, passes: 0, pass: 0, path: null, inv: null, out: null, done: false, addr: null };
  const sortBox = numberBox($('#sort-box'), 'sorted');
  function sortFromArchive() {
    const a = archSelected();
    sortSetSource(F.unpack(F.forward(a)), 'Sorting the selected shelf of the archive.', true);
  }
  function sortSetSource(vals, label, fromArchive) {
    sortStop();
    sorter.vals = vals; sorter.F = F; sorter.fromArchive = fromArchive; sorter.stale = false;
    $('#sort-source').textContent = label;
    sortReset();
  }
  function sortReset() {
    sortStop();
    const Fm = sorter.F, key = $('#sort-key').value, layout = $('#sort-path').value, lines = $('#sort-lines').checked;
    const { rank, inv } = B.ranks(Fm, key);
    sorter.inv = inv;
    sorter.path = pathFor(Fm, layout);
    sorter.seg = lines ? (layout === 'columns' ? Fm.h : Fm.w) : Fm.P;
    sorter.seq = new Uint16Array(Fm.P); sorter.tmp = new Uint16Array(Fm.P);
    for (let i = 0; i < Fm.P; i++) sorter.seq[i] = rank[sorter.vals[sorter.path[i]]];
    sorter.width = 1; sorter.pass = 0; sorter.done = false; sorter.addr = null;
    sorter.passes = sorter.seg > 1 ? Math.ceil(Math.log2(sorter.seg)) : 0;
    sortRender();
    $('#sort-status').textContent = 'Unsorted. ' + sorter.passes + ' passes to go.';
    sortBox.clear('Sort the picture to find the shelf it lands on.');
    $('#sort-open').disabled = true;
  }
  function sortRender() {
    const Fm = sorter.F, out = new Uint16Array(Fm.P), p = sorter.path, s = sorter.seq, inv = sorter.inv;
    for (let i = 0; i < Fm.P; i++) out[p[i]] = inv[s[i]];
    sorter.out = out;
    drawVals($('#sort-canvas'), Fm, out);
  }
  function sortPass() {
    B.mergePass(sorter.seq, sorter.tmp, sorter.width, sorter.seg);
    [sorter.seq, sorter.tmp] = [sorter.tmp, sorter.seq];
    sorter.width *= 2; sorter.pass++;
  }
  function sortTick() {
    if (sorter.width >= sorter.seg) return sortFinish();
    sortPass(); sortRender();
    $('#sort-status').textContent = 'Pass ' + sorter.pass + ' of ' + sorter.passes + ': sorted runs of ' + fmt(Math.min(sorter.width, sorter.seg)) + ' pixels.';
    if (sorter.width >= sorter.seg) sortFinish();
  }
  function sortFinish() {
    sortStop();
    sorter.done = true;
    $('#sort-status').textContent = 'Sorted in ' + sorter.pass + (sorter.pass === 1 ? ' pass.' : ' passes.');
    sorter.addr = sorter.F.inverse(sorter.F.pack(sorter.out));
    sortBox.set(sorter.addr);
    $('#sort-open').disabled = false;
  }
  function sortStop() { clearInterval(sorter.timer); sorter.timer = null; $('#sort-go').textContent = 'Sort'; }
  $('#sort-go').addEventListener('click', () => {
    if (sorter.timer) { sortStop(); return; }
    if (sorter.done) sortReset();
    if (reduceMotion) { while (sorter.width < sorter.seg) sortPass(); sortRender(); sortFinish(); return; }
    sorter.timer = setInterval(sortTick, 240);
    $('#sort-go').textContent = 'Pause';
  });
  $('#sort-now').addEventListener('click', () => {
    sortStop(); if (sorter.done) sortReset();
    while (sorter.width < sorter.seg) sortPass();
    sortRender(); sortFinish();
  });
  $('#sort-reset').addEventListener('click', sortReset);
  ['#sort-key', '#sort-path', '#sort-lines'].forEach(s => $(s).addEventListener('change', sortReset));
  $('#sort-open').addEventListener('click', () => {
    if (!sorter.addr) return;
    if (sorter.F !== F) setFormat(sorter.F, sorter.addr); else { arch.count = 1; $('#onview').value = '1'; arch.sel = 0; archShow(sorter.addr); }
    location.hash = 'archive';
  });

  // ---- catalogue --------------------------------------------------------------------
  const cat = { stale: true, token: 0, F: null, whole: false, N: 0, items: null, order: null, cells: null, cols: 0, rows: 0, tw: 0, th: 0, gap: 0, scale: 1, pinned: -1, shown: -1 };
  const catCanvas = $('#cat-canvas');
  function catBuild() {
    cat.stale = false;
    const my = ++cat.token, Fm = F;
    cat.F = Fm; cat.whole = Fm.n <= 16; cat.pinned = -1;
    $('#cat-resample').hidden = cat.whole;
    const status = $('#cat-status');
    if (cat.whole) {
      const N = Fm.total;
      const call = new Float64Array(N), light = new Float32Array(N), hue = new Float32Array(N), sym = new Float32Array(N), busy = new Float32Array(N);
      for (let v = 0; v < N; v++) {
        call[v] = Fm.invNum(v);
        const m = B.measure(Fm, Fm.unpackNum(v));
        light[v] = m.lightness; hue[v] = m.hue; sym[v] = m.symmetry; busy[v] = m.busyness;
      }
      cat.N = N;
      cat.items = { call, light, hue, sym, busy };
      catLayout(); catRender();
      return;
    }
    const K = Fm.P <= 1024 ? 1024 : Fm.P <= 16640 ? 256 : 64;
    const tw = Math.min(64, Fm.w), th = Math.max(1, Math.round(tw * Fm.h / Fm.w));
    const items = { addr: [], img: [], thumb: [], light: new Float32Array(K), hue: new Float32Array(K), sym: new Float32Array(K), busy: new Float32Array(K), tw, th };
    let i = 0;
    const chunk = () => {
      if (my !== cat.token) return;
      const t0 = performance.now();
      while (i < K && performance.now() - t0 < 30) {
        const a = Fm.random(), img = Fm.forward(a), vals = Fm.unpack(img), m = B.measure(Fm, vals);
        items.addr.push(a); items.img.push(img); items.thumb.push(thumbnail(Fm, vals, tw, th));
        items.light[i] = m.lightness; items.hue[i] = m.hue; items.sym[i] = m.symmetry; items.busy[i] = m.busyness;
        i++;
      }
      status.textContent = 'Drawing a random sample: ' + fmt(i) + ' of ' + fmt(K) + ' shelves…';
      if (i < K) { later(chunk); return; }
      cat.N = K; cat.items = items;
      catLayout(); catRender();
    };
    chunk();
  }
  function catLayout() {
    const Fm = cat.F, N = cat.N;
    let tw, th, gap;
    if (cat.whole) {
      const cols0 = Math.max(1, Math.round(Math.sqrt(N * (640 / 416) * Fm.h / Fm.w)));
      const s = Math.max(1, Math.floor(1024 / (cols0 * Fm.w)));
      tw = Fm.w * s; th = Fm.h * s; gap = N <= 4096 ? Math.max(1, Math.round(tw / 8)) : 0; cat.scale = s;
    } else { tw = cat.items.tw; th = cat.items.th; gap = 2; cat.scale = 1; }
    const cols = Math.max(1, Math.round(Math.sqrt(N * (640 / 416) * th / tw)));
    const rows = Math.ceil(N / cols);
    Object.assign(cat, { tw, th, gap, cols, rows });
    catCanvas.width = cols * (tw + gap) + gap; catCanvas.height = rows * (th + gap) + gap;
  }
  function catKeyArray(key) {
    const it = cat.items;
    return key === 'lightness' ? it.light : key === 'hue' ? it.hue : key === 'symmetry' ? it.sym : key === 'busyness' ? it.busy : null;
  }
  function catSortOrder() {
    const key = $('#cat-key').value, N = cat.N, it = cat.items;
    const idx = Array.from({ length: N }, (_, i) => i);
    const byCall = cat.whole ? (a, b) => it.call[a] - it.call[b] : (a, b) => B.compare(it.addr[a], it.addr[b]);
    if (key === 'call') idx.sort(byCall);
    else if (key === 'picture') { if (!cat.whole) idx.sort((a, b) => B.compare(it.img[a], it.img[b])); }
    else { const k = catKeyArray(key); idx.sort((a, b) => (k[a] - k[b]) || byCall(a, b)); }
    return idx;
  }
  function catRender() {
    const Fm = cat.F, N = cat.N, it = cat.items;
    const order = catSortOrder();
    const cellPath = $('#cat-path').value === 'curve' ? B.PATHS.curve(cat.cols, cat.rows) : B.PATHS.rows(cat.cols, cat.rows);
    const cells = new Int32Array(cat.cols * cat.rows).fill(-1);
    for (let i = 0; i < N; i++) cells[cellPath[i]] = order[i];
    cat.cells = cells;
    const ctx = catCanvas.getContext('2d');
    const img = ctx.createImageData(catCanvas.width, catCanvas.height);
    const o32 = new Uint32Array(img.data.buffer);
    o32.fill(0xff999999);
    const W = catCanvas.width, { tw, th, gap, scale: s } = cat;
    for (let c = 0; c < cells.length; c++) {
      const item = cells[c]; if (item < 0) continue;
      const x0 = gap + (c % cat.cols) * (tw + gap), y0 = gap + Math.floor(c / cat.cols) * (th + gap);
      if (cat.whole) {
        const vals = Fm.unpackNum(item);
        for (let y = 0; y < th; y++) { const row = (y0 + y) * W + x0, sy = Math.floor(y / s) * Fm.w; for (let x = 0; x < tw; x++) o32[row + x] = Fm.pal32[vals[sy + Math.floor(x / s)]]; }
      } else {
        const t = new Uint32Array(it.thumb[item].buffer);
        for (let y = 0; y < th; y++) o32.set(t.subarray(y * tw, y * tw + tw), (y0 + y) * W + x0);
      }
    }
    ctx.putImageData(img, 0, 0);
    const key = $('#cat-key');
    const keyName = key.options[key.selectedIndex].text.toLowerCase();
    $('#cat-status').innerHTML = (cat.whole
      ? 'The whole archive: ' + fmt(N) + ' shelves, ordered by ' + keyName + '.'
      : 'A random sample of ' + fmt(N) + ' shelves out of ' + totalHTML(Fm) + ', ordered by ' + keyName + '.')
      + ' Point at a picture to inspect it. Click to keep it.';
    catInspect(cat.pinned >= 0 ? cat.pinned : order[0]);
  }
  let catDecToken = 0;
  function catInspect(item) {
    if (item == null || item < 0 || !cat.items) return;
    cat.shown = item;
    const Fm = cat.F, it = cat.items, zoom = $('#cat-zoom');
    let vals;
    if (cat.whole) vals = Fm.unpackNum(item); else vals = Fm.unpack(it.img[item]);
    drawVals(zoom, Fm, vals);
    zoom.style.aspectRatio = Fm.w + ' / ' + Fm.h;
    const pct = x => (x * 100).toFixed(1) + '%';
    $('#ci-light').textContent = pct(it.light[item]);
    $('#ci-hue').textContent = it.hue[item] >= 400 ? 'none (gray)' : Math.round(it.hue[item]) + '°';
    $('#ci-sym').textContent = pct(it.sym[item]);
    $('#ci-busy').textContent = pct(it.busy[item]);
    $('#cat-pin').textContent = cat.pinned === item ? 'kept' : '';
    if (cat.whole) { $('#ci-call').textContent = fmt(it.call[item]); $('#ci-pic').textContent = fmt(item); return; }
    const my = ++catDecToken;
    $('#ci-call').textContent = '…'; $('#ci-pic').textContent = '…';
    Promise.all([toDec(it.addr[item]), toDec(it.img[item])]).then(([c, p]) => {
      if (my !== catDecToken) return;
      $('#ci-call').textContent = shortDigits(c); $('#ci-pic').textContent = shortDigits(p);
    }, () => {});
  }
  function catItemAt(e) {
    if (!cat.cells) return -1;
    const r = catCanvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * catCanvas.width / r.width, y = (e.clientY - r.top) * catCanvas.height / r.height;
    const cx = Math.floor((x - cat.gap / 2) / (cat.tw + cat.gap)), cy = Math.floor((y - cat.gap / 2) / (cat.th + cat.gap));
    if (cx < 0 || cy < 0 || cx >= cat.cols || cy >= cat.rows) return -1;
    return cat.cells[cy * cat.cols + cx];
  }
  let catHoverPending = false, catHoverEvt = null;
  catCanvas.addEventListener('mousemove', e => {
    if (cat.pinned >= 0) return;
    catHoverEvt = e;
    if (catHoverPending) return;
    catHoverPending = true;
    requestAnimationFrame(() => { catHoverPending = false; const i = catItemAt(catHoverEvt); if (i >= 0 && i !== cat.shown) catInspect(i); });
  });
  catCanvas.addEventListener('click', e => {
    const i = catItemAt(e); if (i < 0) return;
    cat.pinned = cat.pinned === i ? -1 : i;
    catInspect(i);
  });
  $('#cat-key').addEventListener('change', () => cat.items && catRender());
  $('#cat-path').addEventListener('change', () => cat.items && catRender());
  $('#cat-resample').addEventListener('click', catBuild);
  $('#cat-open').addEventListener('click', () => {
    const i = cat.shown; if (i < 0 || !cat.items) return;
    const a = cat.whole ? B.fromNumber(cat.F, cat.items.call[i]) : cat.items.addr[i];
    arch.count = 1; $('#onview').value = '1'; arch.sel = 0; archShow(a); location.hash = 'archive';
  });

  // ---- stacks -------------------------------------------------------------------------
  const PER_HEX = 640, PER_WALL = 160, PER_SHELF = 32;
  const stacks = { stale: true, F: null, q: null, wall: 0, sel: 0, maxQ: null, lastR: 0, token: 0 };
  const wallCanvas = $('#wall');
  const CELL_W = 22, CELL_H = 15, PLANK = 5;
  function stacksFrom(addr) {
    stacks.stale = false;
    stacks.F = F;
    const { q, r } = B.divmod(addr, PER_HEX);
    stacks.q = q; stacks.wall = Math.floor(r / PER_WALL); stacks.sel = r % PER_WALL;
    const max = new Uint8Array(F.nb).fill(255); max[0] &= F.topMask;
    const m = B.divmod(max, PER_HEX); stacks.maxQ = m.q; stacks.lastR = m.r;
    stacksRender();
  }
  function slotAddr(j) {
    const off = stacks.wall * PER_WALL + j;
    if (B.compare(stacks.q, stacks.maxQ) === 0 && off > stacks.lastR) return null;
    return B.mulAdd(stacks.F, stacks.q, PER_HEX, off);
  }
  // Floor plan: a pointy-top hexagon. Sides 0, 2, 3, 5 are walls; 1 and 4 are open.
  const HEX_WALLS = [{ side: 5, n: 1 }, { side: 0, n: 2 }, { side: 2, n: 3 }, { side: 3, n: 4 }];
  function hexPt(i, r) { const a = (-90 + 60 * i) * Math.PI / 180; return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]; }
  function buildPlan() {
    const svg = $('#hexplan'), NS = 'http://www.w3.org/2000/svg', R = 80, RI = 64;
    const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); (parent || svg).appendChild(e); return e; };
    const poly = pts => pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
    el('polygon', { class: 'floor', points: poly([0, 1, 2, 3, 4, 5].map(i => hexPt(i, R))) });
    HEX_WALLS.forEach((wdef, w) => {
      const i = wdef.side, j = (i + 1) % 6;
      const g = el('g', {});
      const band = el('polygon', { class: 'wall', points: poly([hexPt(i, R), hexPt(j, R), hexPt(j, RI), hexPt(i, RI)]), tabindex: '0', role: 'button', 'aria-label': 'Wall ' + wdef.n }, g);
      band.dataset.wall = w;
      for (let k = 1; k < 5; k++) { const r = RI + (R - RI) * k / 5; el('line', { class: 'shelfline', x1: hexPt(i, r)[0], y1: hexPt(i, r)[1], x2: hexPt(j, r)[0], y2: hexPt(j, r)[1] }, g); }
      const mid = [(hexPt(i, RI - 10)[0] + hexPt(j, RI - 10)[0]) / 2, (hexPt(i, RI - 10)[1] + hexPt(j, RI - 10)[1]) / 2];
      el('text', { x: mid[0], y: mid[1] + 3, 'text-anchor': 'middle' }, g).textContent = String(wdef.n);
      const pick = () => { stacks.wall = w; stacks.sel = Math.min(stacks.sel, PER_WALL - 1); stacksRender(); };
      band.addEventListener('click', pick);
      band.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    });
    [{ side: 1, dir: 1, label: 'next' }, { side: 4, dir: -1, label: 'previous' }].forEach(d => {
      const i = d.side, j = (i + 1) % 6;
      const a = hexPt(i, R), b = hexPt(j, R), dx = d.dir * 16;
      const door = el('polygon', { class: 'door', points: poly([[a[0], a[1] + 18], [a[0] + dx, a[1] + 18], [b[0] + dx, b[1] - 18], [b[0], b[1] - 18]]), tabindex: '0', role: 'button', 'aria-label': 'Go to the ' + d.label + ' hexagon' });
      el('text', { x: a[0] + dx / 2, y: 104, 'text-anchor': 'middle' }).textContent = d.dir > 0 ? '»' : '«';
      const go = () => hexStep(d.dir);
      door.addEventListener('click', go);
      door.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    const shaft = el('polygon', { class: 'shaft', points: poly([0, 1, 2, 3, 4, 5].map(i => hexPt(i, 20))), tabindex: '0', role: 'button', 'aria-label': 'Drop down the shaft to a random hexagon' });
    shaft.addEventListener('click', hexRandom);
    shaft.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hexRandom(); } });
  }
  function hexStep(dir) {
    const Fm = stacks.F;
    if (dir > 0) stacks.q = B.compare(stacks.q, stacks.maxQ) >= 0 ? new Uint8Array(Fm.nb) : B.add(Fm, stacks.q, 1);
    else stacks.q = stacks.q.every(b => b === 0) ? new Uint8Array(stacks.maxQ) : B.add(Fm, stacks.q, -1);
    stacksRender();
  }
  function hexRandom() { stacksFrom(stacks.F.random()); }
  let hexDecToken = 0, markedRect = null;
  function stacksRender() {
    const Fm = stacks.F, my = ++stacks.token;
    markedRect = null;
    $$('#hexplan .wall').forEach(p => p.classList.toggle('on', +p.dataset.wall === stacks.wall));
    const W = 32 * CELL_W, H = 5 * (CELL_H + PLANK) + PLANK;
    wallCanvas.width = W; wallCanvas.height = H;
    const ctx = wallCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#003366';
    for (let s = 0; s <= 5; s++) ctx.fillRect(0, s * (CELL_H + PLANK), W, PLANK);
    const tw = CELL_W - 2, th = CELL_H - 2;
    let j = 0;
    const chunk = () => {
      if (my !== stacks.token) return;
      const t0 = performance.now();
      while (j < PER_WALL && performance.now() - t0 < 24) {
        const x = (j % PER_SHELF) * CELL_W, y = PLANK + Math.floor(j / PER_SHELF) * (CELL_H + PLANK);
        const a = slotAddr(j);
        if (a) {
          ctx.fillStyle = '#000000'; ctx.fillRect(x, y, CELL_W, CELL_H);
          const t = thumbnail(Fm, Fm.unpack(Fm.forward(a)), tw, th);
          ctx.putImageData(new ImageData(t, tw, th), x + 1, y + 1);
        } else { ctx.fillStyle = '#cccccc'; ctx.fillRect(x + 1, y + 1, tw, th); }
        j++;
      }
      if (j < PER_WALL) later(chunk); else wallMark();
    };
    chunk();
    stacksInfo();
    const myDec = ++hexDecToken;
    $('#st-hex').textContent = '…';
    toDec(stacks.q).then(d => {
      if (myDec !== hexDecToken) return;
      $('#st-hex').textContent = shortDigits(d);
      $('#crumbs').innerHTML = '';
      const parts = ['Hexagon ' + shortDigits(d, 8), 'Wall ' + HEX_WALLS[stacks.wall].n, 'Shelf ' + (Math.floor(stacks.sel / PER_SHELF) + 1), 'Frame ' + (stacks.sel % PER_SHELF + 1)];
      parts.forEach((p, i) => { if (i) $('#crumbs').append(' › '); const b = document.createElement(i === parts.length - 1 ? 'b' : 'span'); b.textContent = p; $('#crumbs').append(b); });
    }, () => {});
  }
  function wallMark() {
    const ctx = wallCanvas.getContext('2d');
    if (markedRect) { const [x, y, img] = markedRect; ctx.putImageData(img, x, y); }
    const x = (stacks.sel % PER_SHELF) * CELL_W, y = PLANK + Math.floor(stacks.sel / PER_SHELF) * (CELL_H + PLANK);
    markedRect = [x, y, ctx.getImageData(x, y, CELL_W, CELL_H)];
    ctx.strokeStyle = '#ff9900'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, CELL_W - 2, CELL_H - 2);
  }
  let stDecToken = 0;
  function stacksInfo() {
    $('#st-wall').textContent = HEX_WALLS[stacks.wall].n + ' of 4';
    $('#st-shelf').textContent = (Math.floor(stacks.sel / PER_SHELF) + 1) + ' of 5';
    $('#st-frame').textContent = (stacks.sel % PER_SHELF + 1) + ' of 32';
    const a = slotAddr(stacks.sel), my = ++stDecToken;
    $('#st-open').disabled = !a;
    if (!a) { $('#st-call').textContent = 'empty: past the last shelf'; return; }
    $('#st-call').textContent = '…';
    toDec(a).then(d => { if (my === stDecToken) $('#st-call').textContent = shortDigits(d); }, () => {});
    const crumbs = $$('#crumbs b, #crumbs span');
    if (crumbs.length === 4) {
      crumbs[1].textContent = 'Wall ' + HEX_WALLS[stacks.wall].n;
      crumbs[2].textContent = 'Shelf ' + (Math.floor(stacks.sel / PER_SHELF) + 1);
      crumbs[3].textContent = 'Frame ' + (stacks.sel % PER_SHELF + 1);
    }
  }
  wallCanvas.addEventListener('click', e => {
    const r = wallCanvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * wallCanvas.width / r.width, y = (e.clientY - r.top) * wallCanvas.height / r.height;
    const col = Math.floor(x / CELL_W), row = Math.floor((y - PLANK) / (CELL_H + PLANK));
    if (col < 0 || col >= PER_SHELF || row < 0 || row >= 5) return;
    stacks.sel = row * PER_SHELF + col;
    wallMark(); stacksInfo();
  });
  wallCanvas.addEventListener('dblclick', () => $('#st-open').click());
  $('#hex-prev').addEventListener('click', () => hexStep(-1));
  $('#hex-next').addEventListener('click', () => hexStep(1));
  $('#hex-random').addEventListener('click', hexRandom);
  $('#st-open').addEventListener('click', () => {
    const a = slotAddr(stacks.sel); if (!a) return;
    arch.count = 1; $('#onview').value = '1'; arch.sel = 0; archShow(a); location.hash = 'archive';
  });
  buildPlan();

  // ---- procession ---------------------------------------------------------------------
  const proc = { addr: null, n: 0n, timer: null };
  const procBtn = $('#proc-play'), procRate = $('#proc-rate');
  function procMax() { return F.P < 4096 ? 3 : 24; }
  function procRender() { drawVals($('#proc-canvas'), F, F.unpack(F.forward(proc.addr))); $('#proc-n').textContent = proc.n.toLocaleString('en-US'); }
  function procReset() {
    procPlay(false);
    proc.addr = F.zero(); proc.n = 0n;
    const max = procMax();
    Array.from(procRate.options).forEach(o => { o.disabled = +o.value > max; });
    if (+procRate.value > max) procRate.value = String(max);
    $('#proc-limit').hidden = max >= 24;
    $('#proc-total').innerHTML = totalHTML(F);
    $('#proc-done').hidden = true;
    procEta(); procRender();
  }
  function procEta() {
    const rate = +procRate.value;
    const log10s = F.log10Total - Math.log10(rate);
    let text;
    if (log10s > Math.log10(3.15576e7 * 1e6)) {
      const y = log10s - Math.log10(3.15576e7);
      text = sciHTML(y) + ' years';
    } else {
      const s = Math.pow(10, log10s);
      text = s < 120 ? Math.round(s) + ' seconds' : s < 7200 ? Math.round(s / 60) + ' minutes' : s < 172800 ? Math.round(s / 3600) + ' hours' : s < 3.15576e7 * 2 ? fmt(Math.round(s / 86400)) + ' days' : fmt(Math.round(s / 3.15576e7)) + ' years';
    }
    $('#proc-eta').innerHTML = text;
  }
  function procStep() {
    proc.addr = B.add(F, proc.addr, 1); proc.n += 1n;
    if (F.totalBig && proc.n >= F.totalBig) { proc.n = 0n; $('#proc-done').hidden = false; }
    procRender();
  }
  function procPlay(on) {
    clearInterval(proc.timer); proc.timer = null;
    if (on) proc.timer = setInterval(procStep, 1000 / Math.min(+procRate.value, procMax()));
    procBtn.setAttribute('aria-pressed', String(!!on));
    procBtn.textContent = on ? 'Pause' : (proc.n > 0n ? 'Resume' : 'Start');
  }
  procBtn.addEventListener('click', () => procPlay(!proc.timer));
  $('#proc-reset').addEventListener('click', () => { const was = !!proc.timer; procReset(); if (was) procPlay(true); });
  procRate.addEventListener('change', () => { procEta(); if (proc.timer) procPlay(true); });

  // ---- spectrum -----------------------------------------------------------------------
  const TOTAL = 1 << 24;
  const spec = { perm: null, start: 0, step: 0, timer: null };
  const ribbon = $('#ribbon');
  for (let i = 0; i < 48; i++) ribbon.appendChild(document.createElement('div'));
  function colorPerm(key) {
    const k = [key >>> 0, Math.imul(key, 0x85ebca6b) >>> 0, Math.imul(key, 0xc2b2ae35) >>> 0, Math.imul(key ^ 0x27d4eb2f, 0x165667b1) >>> 0];
    const f = (x, r) => { let h = Math.imul(x ^ k[r], 0x45d9f3b); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 13; return h & 0xfff; };
    return i => { let L = (i >>> 12) & 0xfff, R = i & 0xfff; for (let r = 0; r < 4; r++) { const t = L ^ f(R, r); L = R; R = t; } return (L << 12) | R; };
  }
  const hex6 = c => '#' + c.toString(16).padStart(6, '0');
  const specAt = s => spec.perm((spec.start + s) % TOTAL);
  function specRender() {
    const c = specAt(spec.step), r = c >> 16, g = (c >> 8) & 255, b = c & 255;
    const sw = $('#swatch');
    sw.style.background = hex6(c);
    sw.style.color = (0.2126 * r + 0.7152 * g + 0.0722 * b) > 140 ? '#000000' : '#ffffff';
    $('#swatch-hex').textContent = hex6(c);
    $('#swatch-rgb').textContent = 'rgb ' + r + ' ' + g + ' ' + b;
    $('#spec-step').textContent = fmt(spec.step + 1) + ' of ' + fmt(TOTAL);
    const cells = ribbon.children;
    for (let i = 0; i < 48; i++) cells[i].style.background = hex6(specAt((spec.step - 47 + i + TOTAL) % TOTAL));
  }
  function specEta() { $('#spec-eta').textContent = 'about ' + fmt(Math.round(TOTAL / +$('#spec-rate').value / 86400)) + ' days'; }
  function specNew() { const r = new Uint32Array(2); crypto.getRandomValues(r); spec.perm = colorPerm(r[0]); spec.start = r[1] % TOTAL; spec.step = 47; specRender(); }
  const specBtn = $('#spec-play');
  function specPlay(on) {
    clearInterval(spec.timer); spec.timer = null;
    if (on) spec.timer = setInterval(() => { spec.step = (spec.step + 1) % TOTAL; specRender(); }, 1000 / Math.min(3, +$('#spec-rate').value));
    specBtn.setAttribute('aria-pressed', String(!!on));
    specBtn.textContent = on ? 'Pause' : 'Start';
  }
  specBtn.addEventListener('click', () => specPlay(!spec.timer));
  $('#spec-new').addEventListener('click', specNew);
  $('#spec-rate').addEventListener('change', () => { specEta(); if (spec.timer) specPlay(true); });

  // ---- start --------------------------------------------------------------------------
  window.addEventListener('hashchange', showRoom);
  let startF = F, startN = null;
  try {
    const q = new URLSearchParams(location.search);
    startF = B.parseFormatId(q.get('f')) || F;
    startN = q.get('n');
  } catch (e) { /* no query string here */ }
  F = startF;
  sizeSel.value = F.w + 'x' + F.h; depthSel.value = F.depth.id;
  $('#fmt-total').innerHTML = totalHTML(F);
  $('#shelf-no').placeholder = F.n <= 53 ? '0 to ' + fmt(F.total - 1) : 'for example 42';
  arch.addr = F.random();
  procReset();
  specNew(); specEta();
  showRoom();
  if (startN) parseShelf(F, startN).then(a => archShow(a), () => archShow(F.random()));
  else archShow(arch.addr);
  srch.source = samplePicture(); srch.name = 'Example picture, drawn by this page. Search your own above.';
  runSearch();

  // Hooks for the promo recording; harmless otherwise.
  window.Pinacotheca = {
    setFormat: (w, h, d, addr) => setFormat(B.format(w, h, d), addr), archShow, B, get F() { return F; },
    sortTick: () => { sortTick(); return sorter.done; }, sortReset,
  };
})();
