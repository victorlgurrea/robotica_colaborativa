// Servicio web de la cinta (PLC S7-1200): SCADA en «/» y API JSON para el Orquestador.
//   GET  /api/state               estado de la cinta y valor de cada señal (por id)
//   GET  /api/signals             entradas, salidas y variables que se leen del PLC (config/signals.json)
//   GET  /api/events              últimos eventos (quién mandó qué)
//   GET  /api/stream              SSE con el estado en vivo (lo usa el SCADA)
//   POST /api/write   {name, value}   cualquier señal «writable» (marcha, paro, termico…)  1/0
//   POST /api/conveyor {run}          arranca (Marcha=1, Paro=0) o para (Marcha=0, Paro=1) la cinta
//   POST /api/sim/spawn | /api/sim/take   solo simulación: pone/retira una pieza
// Autenticación: el propio SCADA (mismo origen) entra sin clave; el resto necesita X-Orchestrator-Key = ORCHESTRATOR_API_KEY.
// Cabecera opcional X-Source («orquestador», «scada»…) para que el registro diga quién mandó.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createPlant } = require('./plant');
const { createAwp } = require('./awp');
const { load: loadSignals, absent: loadAbsent } = require('./signals');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const json = (res, code, obj) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));

function createApp(cfg = {}) {
  const mode = cfg.mode === 'real' ? 'real' : 'sim';
  const key = cfg.key ?? process.env.ORCHESTRATOR_API_KEY ?? '';
  const signalList = cfg.signals || loadSignals();
  const absent = cfg.signals ? [] : loadAbsent(); // señales que este PLC no tiene (enabled:false en signals.json)
  const plant = createPlant({ speed: cfg.speed });
  const awp = mode === 'real' ? createAwp({ url: cfg.url, page: cfg.page, signals: signalList }) : null;
  const meta = { connected: mode === 'sim', error: null, last: null };
  const events = [];
  const clients = new Set();
  let real = { marcha: false, paro: false, termico: true, motor: false, conveyor: false, sensor_start: false, sensor_end: false, pieza_lista: false, count: 0, speed: 0 };
  let prevJson = '';

  const log = (src, msg, level = 'info') => { events.push({ at: Date.now(), src, msg, level }); if (events.length > 200) events.shift(); };
  const signals = () => (mode === 'sim' ? plant.state : real);
  for (const sg of signalList) { if (plant.state[sg.id] === undefined) plant.state[sg.id] = sg.type === 'int' ? 0 : false; if (real[sg.id] === undefined) real[sg.id] = sg.type === 'int' ? 0 : false; }
  const snapshot = () => ({ mode, connected: meta.connected, error: meta.error, last: meta.last, ...signals(), absent, at: Date.now() });

  function push() {
    const body = JSON.stringify(snapshot()); const cmp = body.replace(/"at":\d+/, '');
    if (cmp === prevJson) return; prevJson = cmp;
    for (const c of clients) c.write(`data: ${body}\n\n`);
  }
  // Eventos del PLC (flancos), para que el registro cuente la historia de la pieza.
  let prev = { ...signals() };
  function edges() {
    const s = signals();
    if (s.sensor_start && !prev.sensor_start) log('PLC', 'Pieza entra en la cinta');
    if (s.pieza_lista && !prev.pieza_lista) log('PLC', 'Fotocélula final: pieza lista, cinta parada → avisar al UR3', 'ok');
    if (!s.pieza_lista && prev.pieza_lista) log('PLC', 'Pieza retirada de la fotocélula final');
    if (!s.termico && prev.termico) log('PLC', 'Disparo térmico: motor bloqueado', 'warn');
    if (s.termico && !prev.termico) log('PLC', 'Térmico rearmado');
    if (s.conveyor && !prev.conveyor) log('PLC', 'Cinta en marcha');
    if (!s.conveyor && prev.conveyor && !s.pieza_lista) log('PLC', 'Cinta parada');
    if (s.count !== prev.count) log('PLC', `Contador de piezas: ${s.count}`);
    prev = { ...s };
  }
  async function pollReal() {
    try { real = { ...real, ...(await awp.read()) }; meta.connected = true; meta.error = null; }
    catch (e) { meta.connected = false; meta.error = e.message; }
    edges(); push();
  }
  const timers = [];
  if (mode === 'sim') timers.push(setInterval(() => { plant.step(0.05); edges(); push(); }, 50));
  else { pollReal(); timers.push(setInterval(pollReal, cfg.pollMs ?? 500)); }

  async function write(name, value, src) {
    name = String(name).toLowerCase();
    if (!signalList.some((x) => x.id === name && x.writable)) throw new Error(`Señal no escribible: ${name}`);
    if (mode === 'sim') plant.write(name, value); else { await awp.write(name, value); real[name] = !!value; }
    meta.last = { src, what: `${name} = ${value ? 1 : 0}`, at: Date.now() };
    log(src, `${name[0].toUpperCase() + name.slice(1)} = ${value ? 1 : 0}`);
    push();
  }

  function authorized(req) {
    const sec = req.headers['sec-fetch-site']; const origin = req.headers.origin;
    let same = sec === 'same-origin';
    if (!same && origin) { try { same = new URL(origin).host === req.headers.host; } catch { same = false; } }
    if (same) return 0;
    if (!key) return 403;
    const got = Buffer.from(String(req.headers['x-orchestrator-key'] || '')); const want = Buffer.from(key);
    return got.length === want.length && crypto.timingSafeEqual(got, want) ? 0 : 401;
  }
  const readBody = (req) => new Promise((resolve, reject) => {
    let s = ''; req.on('data', (d) => { s += d; if (s.length > 2048) { reject(new Error('Cuerpo demasiado grande')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('JSON no válido')); } });
    req.on('error', reject);
  });
  const parseBool = (v) => v === true || v === 1 || v === '1' || v === 'true';
  const isBool = (v) => [true, false, 1, 0, '1', '0', 'true', 'false'].includes(v);

  async function api(req, res, url) {
    const denied = authorized(req);
    if (denied) return json(res, denied, { ok: false, error: denied === 403 ? 'API desactivada: define ORCHESTRATOR_API_KEY' : 'Clave incorrecta' });
    const src = String(req.headers['x-source'] || (req.headers['sec-fetch-site'] === 'same-origin' ? 'scada' : 'api')).replace(/[^\w .-]/g, '').slice(0, 24) || 'api';
    if (req.method === 'GET') {
      if (url === '/api/state') return json(res, 200, { ok: true, ...snapshot() });
      if (url === '/api/signals') return json(res, 200, { ok: true, signals: signalList });
      if (url === '/api/events') return json(res, 200, { ok: true, events: events.slice(-100) });
      if (url === '/api/stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify(snapshot())}\n\n`); clients.add(res);
        req.on('close', () => clients.delete(res)); return;
      }
      return json(res, 404, { ok: false, error: 'Ruta desconocida' });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Método no permitido' });
    let m; try { m = await readBody(req); } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
    try {
      if (url === '/api/write') {
        if (!signalList.some((x) => x.id === String(m.name).toLowerCase() && x.writable)) return json(res, 400, { ok: false, error: 'name debe ser una señal escribible: ' + signalList.filter((x) => x.writable).map((x) => x.id).join(', ') });
        if (!isBool(m.value)) return json(res, 400, { ok: false, error: 'value debe ser 1/0 o true/false' });
        await write(m.name, parseBool(m.value), src); return json(res, 200, { ok: true, state: snapshot() });
      }
      if (url === '/api/conveyor') {
        if (!isBool(m.run)) return json(res, 400, { ok: false, error: 'run debe ser true o false' });
        const run = parseBool(m.run);
        await write('marcha', run, src); await write('paro', !run, src); return json(res, 200, { ok: true, state: snapshot() });
      }
      if (url === '/api/sim/spawn' || url === '/api/sim/take') {
        if (mode !== 'sim') return json(res, 409, { ok: false, error: 'Solo existe en simulación: con el PLC real la pieza la pone el operario' });
        if (url.endsWith('spawn')) { plant.spawn(); log(src, 'Pieza colocada al inicio de la cinta'); } else { plant.take(); log(src, 'Pieza retirada de la fotocélula final'); }
        meta.last = { src, what: url.endsWith('spawn') ? 'pieza nueva' : 'pieza retirada', at: Date.now() };
        push(); return json(res, 200, { ok: true, state: snapshot() });
      }
      return json(res, 404, { ok: false, error: 'Ruta desconocida' });
    } catch (e) { return json(res, 409, { ok: false, error: String(e.message || e) }); }
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'Método no permitido' });
    const rel = url === '/' ? '/index.html' : decodeURIComponent(url);
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { ok: false, error: 'No encontrado' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (url === '/health') return json(res, 200, { ok: true, mode });
    if (url.startsWith('/api/')) return api(req, res, url).catch((e) => json(res, 500, { ok: false, error: String(e.message || e) }));
    return serveStatic(req, res, url);
  });
  const close = () => { timers.forEach(clearInterval); for (const c of clients) c.end(); server.close(); server.closeAllConnections?.(); };
  log('SISTEMA', mode === 'sim' ? 'Servicio de la cinta iniciado en SIMULACIÓN' : `Servicio de la cinta iniciado con el PLC real (${awp.href})`);
  return { server, plant, snapshot, mode, signals: signalList, close };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3400; const host = process.env.HOST || '127.0.0.1';
  const mode = process.env.PLC_MODE === 'real' ? 'real' : 'sim';
  if (mode === 'real' && !process.env.PLC_URL) { console.error('PLC_MODE=real necesita PLC_URL (p. ej. http://10.10.70.20)'); process.exit(1); }
  const app = createApp({ mode, url: process.env.PLC_URL, page: process.env.PLC_PAGE });
  app.server.listen(port, host, () => {
    console.log(`Cinta (${mode}) → http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    if (!process.env.ORCHESTRATOR_API_KEY) console.log('Sin ORCHESTRATOR_API_KEY: solo el SCADA de esta página puede mandar; el Orquestador necesita la clave (node ../Orquestador/tools/set_orq_key.js).');
    if (host !== '127.0.0.1' && host !== 'localhost') console.log('⚠ Abierto a la red: cualquiera con la clave puede arrancar la cinta.');
  });
}
module.exports = { createApp };
