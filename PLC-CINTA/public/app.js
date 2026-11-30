// SCADA de la cinta: pinta el estado que llega por SSE (/api/stream) y manda órdenes a la API del mismo servicio.
// Es la misma información que usa el Orquestador: lo que se ve aquí es lo que sabe el Orquestador.
(() => {
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const X0 = 70, X1 = 740; // posición de la cinta (0 → 1) en el SVG
  let S = null; let signals = [];

  const setText = (id, t) => { const e = $(id); if (e && e.textContent !== t) e.textContent = t; };
  const hhmmss = (t) => new Date(t).toLocaleTimeString('es-ES', { hour12: false });
  const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`; };

  async function call(route, body) {
    try {
      const r = await fetch(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
      const j = await r.json().catch(() => ({}));
      $('msg').textContent = r.ok ? '' : (j.error || `Error ${r.status}`);
    } catch { $('msg').textContent = 'Sin respuesta del servicio de la cinta'; }
  }

  // ---- tabla de señales (entradas, salidas y variables) ----
  function buildTable() {
    const tb = $('sigRows'); tb.textContent = '';
    for (const s of signals) {
      const tr = document.createElement('tr'); tr.dataset.id = s.id;
      const nm = document.createElement('td'); const w = document.createElement('div'); w.className = 'nm';
      const led = document.createElement('i'); led.className = 'led';
      const box = document.createElement('div'); box.append(document.createTextNode(s.label)); const sm = document.createElement('small'); sm.textContent = s.desc || ''; box.append(sm);
      w.append(led, box); nm.append(w);
      const kind = document.createElement('td'); const tag = document.createElement('span'); tag.className = 'tag ' + s.kind; tag.textContent = s.kind; kind.append(tag);
      const v = document.createElement('td'); v.className = 'mono'; v.style.color = 'var(--ink-3)'; v.textContent = s.var + (s.address ? ` · ${s.address}` : '');
      const val = document.createElement('td'); val.className = 'val'; val.textContent = '—';
      tr.append(nm, kind, v, val); tb.append(tr);
    }
  }
  function paintTable() {
    for (const tr of $('sigRows').children) {
      const sg = signals.find((x) => x.id === tr.dataset.id); const v = S[tr.dataset.id];
      const on = sg.type === 'int' ? Number(v) > 0 : !!v;
      tr.querySelector('.led').className = 'led' + (on && sg.type !== 'int' ? ' ok' : '');
      const cell = tr.querySelector('.val'); cell.textContent = v === undefined ? '—' : sg.type === 'int' ? String(v) : v ? '1' : '0';
      cell.classList.toggle('on', on && sg.type !== 'int');
    }
  }

  // ---- línea de la cinta ----
  const partEls = [];
  function paintParts() {
    const list = Array.isArray(S.parts) && S.mode === 'sim' ? S.parts : [...(S.sensor_start ? [0.06] : []), ...(S.sensor_end ? [0.9] : [])];
    const g = $('parts');
    while (partEls.length < list.length) {
      const el = document.createElementNS(NS, 'g'); el.setAttribute('class', 'part');
      const r = document.createElementNS(NS, 'rect'); r.setAttribute('width', 30); r.setAttribute('height', 26); r.setAttribute('rx', 5); r.setAttribute('y', -26); el.append(r);
      g.append(el); partEls.push(el);
    }
    partEls.forEach((el, i) => {
      el.style.display = i < list.length ? '' : 'none';
      if (i < list.length) { el.setAttribute('transform', `translate(${(X1 - list[i] * (X1 - X0) - 15).toFixed(1)} 152)`); el.classList.toggle('ready', list[i] >= 0.9 && S.pieza_lista); }
    });
  }

  function paint() {
    if (!S) return;
    $('scada').classList.toggle('run', !!S.conveyor);
    const chip = $('chipMode'); chip.textContent = S.mode === 'sim' ? 'SIMULACIÓN' : 'PLC REAL'; chip.className = 'chip ' + S.mode;
    const ok = S.connected;
    $('ledConn').className = 'led ' + (ok ? 'ok' : 'bad'); setText('txtConn', ok ? (S.mode === 'sim' ? 'cinta virtual' : 'PLC conectado') : (S.error || 'sin conexión con el PLC'));
    $('chipLast').textContent = S.last ? `última orden: ${S.last.src} · ${S.last.what} · ${ago(S.last.at)}` : 'sin órdenes';

    const fault = !S.termico;
    const state = !ok ? 'SIN CONEXIÓN' : fault ? 'DISPARO TÉRMICO' : S.pieza_lista ? 'PIEZA LISTA · CINTA PARADA' : S.conveyor ? 'CINTA EN MARCHA' : 'CINTA PARADA';
    setText('barState', state);
    setText('roConv', S.conveyor ? 'EN MARCHA' : 'PARADA'); $('roConv').className = 'big ' + (fault ? 'bad' : S.conveyor ? 'on' : '');
    setText('roMotor', S.motor ? '1' : '0'); $('roMotor').className = 'big mono ' + (S.motor ? 'on' : '');
    setText('roReady', S.pieza_lista ? 'SÍ → UR3' : 'NO'); $('roReady').className = 'big ' + (S.pieza_lista ? 'on' : '');
    setText('roCount', String(S.count ?? 0)); $('roCount').className = 'big mono cy';

    $('phStart').classList.toggle('hit', !!S.sensor_start);
    $('phEnd').classList.toggle('hit', !!S.sensor_end);
    $('ur3').classList.toggle('call', !!S.pieza_lista);
    setText('ur3Txt', S.pieza_lista ? 'coger pieza' : 'en espera');
    $('ur3Arrow').style.stroke = S.pieza_lista ? 'var(--green)' : '';
    paintParts();

    for (const b of document.querySelectorAll('[data-sig]')) {
      const live = String(Number(!!S[b.dataset.sig])) === b.dataset.v; b.classList.toggle('live', live); b.setAttribute('aria-pressed', live);
    }
    for (const v of document.querySelectorAll('[data-val]')) { const on = !!S[v.dataset.val]; v.textContent = on ? '1' : '0'; v.classList.toggle('on', on); }
    $('simTools').hidden = S.mode !== 'sim';
    if (signals.length) paintTable();
  }

  // ---- registro ----
  let lastEv = '';
  async function loadEvents() {
    try {
      const j = await (await fetch('/api/events')).json();
      const key = j.events.length + ':' + (j.events.at(-1)?.at || 0); if (key === lastEv) return; lastEv = key;
      const ol = $('events'); ol.textContent = '';
      for (const e of j.events.slice(-60).reverse()) {
        const li = document.createElement('li'); li.className = e.level;
        const t = document.createElement('span'); t.className = 't'; t.textContent = hhmmss(e.at);
        const s = document.createElement('span'); s.className = 's ' + e.src.toLowerCase(); s.textContent = e.src;
        const m = document.createElement('span'); m.className = 'm'; m.textContent = e.msg;
        li.append(t, s, m); ol.append(li);
      }
    } catch { /* se reintenta */ }
  }

  // ---- conexión en vivo ----
  function connect() {
    const es = new EventSource('/api/stream');
    es.onmessage = (m) => { S = JSON.parse(m.data); paint(); };
    es.onerror = () => { es.close(); S = S ? { ...S, connected: false, error: 'sin respuesta del servicio de la cinta' } : null; if (S) paint(); setTimeout(connect, 2000); };
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sig) return call('/api/write', { name: b.dataset.sig, value: Number(b.dataset.v) });
    if (b.id === 'btnGo') return call('/api/conveyor', { run: true });
    if (b.id === 'btnStop') return call('/api/conveyor', { run: false });
    if (b.id === 'btnSpawn') return call('/api/sim/spawn');
    if (b.id === 'btnTake') return call('/api/sim/take');
  });

  fetch('/api/signals').then((r) => r.json()).then((j) => { signals = j.signals || []; buildTable(); if (S) paint(); }).catch(() => {});
  connect(); loadEvents(); setInterval(loadEvents, 1500); setInterval(() => { if (S) paint(); }, 5000);
})();
