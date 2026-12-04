const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createApp } = require('../server/index');
const { parse } = require('../server/awp');

const KEY = 'clave-de-prueba';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(cfg = {}) {
  const app = createApp({ mode: 'sim', key: KEY, speed: 400, ...cfg });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, route, body, headers = { 'x-orchestrator-key': KEY }) => {
    const r = await fetch(base + route, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  return { app, base, call, close: () => app.close() };
}

test('sin clave la API responde 401 (o 403 si no hay clave configurada); /health es público', async () => {
  const t = await boot();
  assert.strictEqual((await t.call('GET', '/api/state', null, {})).status, 401);
  assert.strictEqual((await t.call('GET', '/api/state', null, { 'x-orchestrator-key': 'otra' })).status, 401);
  assert.strictEqual((await t.call('GET', '/health', null, {})).status, 200);
  t.close();
  const sinClave = await boot({ key: '' });
  assert.strictEqual((await sinClave.call('GET', '/api/state', null, {})).status, 403);
  sinClave.close();
});

test('el propio SCADA (mismo origen) entra sin clave; otro origen no', async () => {
  const t = await boot();
  assert.strictEqual((await t.call('GET', '/api/state', null, { 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.strictEqual((await t.call('GET', '/api/state', null, { origin: 'http://malo.example' })).status, 401);
  t.close();
});

const until = async (fn) => { for (let i = 0; i < 150 && !fn(); i++) await sleep(30); assert.ok(fn(), 'no se cumple: ' + fn); };

test('pieza en S2: Start → etapa 3 → 4 → 0 en S2 y pieza_lista; al retirarla cuenta 1', async () => {
  const t = await boot({ pulseMs: 120 });
  await t.call('POST', '/api/sim/spawn');
  assert.strictEqual((await t.call('POST', '/api/conveyor', { run: true }, { 'x-orchestrator-key': KEY, 'x-source': 'orquestador' })).status, 200);
  await until(() => t.app.snapshot().pieza_lista);
  let s = t.app.snapshot();
  assert.deepStrictEqual([s.etapa, s.motor, s.sensor_end, s.start_hmi], [0, false, true, false]);
  await t.call('POST', '/api/sim/take');
  s = t.app.snapshot();
  assert.deepStrictEqual([s.pieza_lista, s.count], [false, 1]);
  const evs = (await t.call('GET', '/api/events')).j.events;
  assert.ok(evs.some((e) => e.src === 'orquestador' && e.msg === 'Pulsa Start'));
  assert.match(evs.map((e) => e.msg).join('|'), /Etapa 0 → 3.*Etapa 3 → 4.*Etapa 4 → 0/);
  t.close();
});

test('pieza en S1: va a S2, vuelve a S1 y para, sin pieza_lista', async () => {
  const t = await boot({ pulseMs: 120 });
  await t.call('POST', '/api/sim/spawn', { at: 's1' });
  await t.call('POST', '/api/conveyor', { run: true });
  await until(() => t.app.snapshot().etapa === 2);
  assert.strictEqual(t.app.snapshot().mizq, true);
  await until(() => t.app.snapshot().etapa === 0);
  const s = t.app.snapshot();
  assert.deepStrictEqual([s.sensor_start, s.pieza_lista, s.motor], [true, false, false]);
  t.close();
});

test('Start sin pieza no arranca; Stop lleva a etapa 0; validaciones', async () => {
  const t = await boot({ pulseMs: 120, speed: 50 });
  await t.call('POST', '/api/conveyor', { run: true });
  assert.strictEqual(t.app.snapshot().etapa, 0);
  await t.call('POST', '/api/sim/spawn', { at: 's1' });
  await t.call('POST', '/api/conveyor', { run: true });
  assert.strictEqual(t.app.snapshot().motor, true);
  assert.strictEqual((await t.call('POST', '/api/sim/spawn')).status, 409, 'no se recoloca en pleno ciclo');
  await t.call('POST', '/api/conveyor', { run: false });
  assert.deepStrictEqual([t.app.snapshot().etapa, t.app.snapshot().motor], [0, false]);
  assert.strictEqual((await t.call('POST', '/api/write', { name: 'mder', value: 1 })).status, 400);
  assert.strictEqual((await t.call('POST', '/api/write', { name: 'start_hmi', value: 'quizas' })).status, 400);
  assert.strictEqual((await t.call('POST', '/api/sim/take')).status, 409, 'no hay pieza en S2');
  t.close();
});

test('Retirar pieza · UR3: exige pieza en S2 y avisa al UR3 sim; si no lo recibe, la pieza se queda', async () => {
  let status = 404; const got = [];
  const ur3 = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => (b += d));
    req.on('end', () => { got.push({ url: req.url, key: req.headers['x-orchestrator-key'], body: JSON.parse(b) }); res.writeHead(status).end('{}'); });
  });
  await new Promise((r) => ur3.listen(0, '127.0.0.1', r));
  const t = await boot({ ur3Url: `http://127.0.0.1:${ur3.address().port}` });
  assert.strictEqual((await t.call('POST', '/api/ur3/take')).status, 409, 'sin pieza en S2 no se avisa');
  assert.strictEqual(got.length, 0);
  await t.call('POST', '/api/sim/spawn'); await sleep(120);
  const no = await t.call('POST', '/api/ur3/take');
  assert.match(no.j.error, /todavía no recibe/);
  assert.strictEqual(t.app.snapshot().sensor_end, true);
  status = 200;
  assert.strictEqual((await t.call('POST', '/api/ur3/take')).status, 200);
  assert.strictEqual(t.app.snapshot().sensor_end, false);
  const a = got.at(-1);
  assert.deepStrictEqual([a.url, a.key, a.body.pieza_en_posicion, a.body.sensor, a.body.mode], ['/api/orq/pieza', KEY, true, 'S2', 'sim']);
  t.close(); ur3.close(); ur3.closeAllConnections?.();
});

test('SCADA: se sirve la página y no se sale de public/', async () => {
  const t = await boot();
  const r = await fetch(t.base + '/'); assert.strictEqual(r.status, 200);
  assert.match(await r.text(), /<title>/);
  const bad = await new Promise((ok) => http.get({ host: '127.0.0.1', port: t.app.server.address().port, path: '/..%2fpackage.json' }, (res) => ok(res.statusCode)));
  assert.strictEqual(bad, 404);
  t.close();
});

test('SSE: el SCADA recibe el estado en vivo', async () => {
  const t = await boot();
  const r = await fetch(t.base + '/api/stream', { headers: { 'x-orchestrator-key': KEY } });
  assert.match(r.headers.get('content-type'), /event-stream/);
  const reader = r.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /^data: \{.*"mode":"sim"/);
  await reader.cancel(); t.close();
});

test('AWP: se leen las variables sustituidas, con tipo, y se ignoran las que el PLC no ha sustituido', () => {
  const sig = [{ id: 'count', type: 'int' }];
  const html = '<span id="marcha-value">1</span><span id="paro-value">0</span><span id="sensor_end-value">:="SensorFin":</span><span id="count-value"> 7 </span><span id="pieza_lista-value">true</span>';
  assert.deepStrictEqual(parse(html, sig), { marcha: true, paro: false, count: 7, pieza_lista: true });
});

test('las señales (entradas y salidas) salen de config/signals.json y las nuevas se leen solas', async () => {
  const t = await boot({ signals: [{ id: 'marcha', label: 'Marcha', kind: 'VAR', type: 'bool', var: 'Marcha', writable: true }, { id: 'emergencia', label: 'Emergencia', kind: 'DI', type: 'bool', var: 'Emergencia', writable: false }] });
  const sg = (await t.call('GET', '/api/signals')).j.signals;
  assert.deepStrictEqual(sg.map((x) => x.id), ['marcha', 'emergencia']);
  const s = (await t.call('GET', '/api/state')).j;
  assert.strictEqual(s.emergencia, false);
  assert.strictEqual((await t.call('POST', '/api/write', { name: 'emergencia', value: 1 })).status, 400, 'una entrada no escribible se rechaza');
  t.close();
  const real = (await boot()).app;
  assert.ok(real.signals.some((x) => x.id === 'sensor_end' && x.kind === 'DI'));
  real.close();
});

test('modo real: lee y escribe por AWP (PLC simulado con un servidor HTTP)', async () => {
  const ids = { sensor_start: 'S1', sensor_end: 'S2', start: 'Start', stop: 'Stop', mizq: 'MIzq', mder: 'MDer', etapa: 'ETAPA', start_hmi: 'START_HMI', stop_hmi: 'STOP_HMI' };
  const plc = { S1: '0', S2: '1', Start: '0', Stop: '0', MIzq: '0', MDer: '1', ETAPA: '4', START_HMI: '0', STOP_HMI: '0' };
  const posts = [];
  const fake = http.createServer((req, res) => {
    if (req.method === 'POST') { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { posts.push(decodeURIComponent(b)); res.end('ok'); }); return; }
    res.end(Object.entries(ids).map(([id, v]) => `<span id="${id}-value">${plc[v]}</span>`).join(''));
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const t = await boot({ mode: 'real', url: `http://127.0.0.1:${fake.address().port}`, page: '/cinta.html', pollMs: 50, pulseMs: 80 });
  await until(() => t.app.snapshot().etapa === 4);
  assert.deepStrictEqual([t.app.snapshot().marcha, t.app.snapshot().conveyor], [true, true]);
  Object.assign(plc, { ETAPA: '0', MDer: '0' });
  await until(() => t.app.snapshot().pieza_lista);
  assert.strictEqual((await t.call('POST', '/api/conveyor', { run: true })).status, 200);
  assert.deepStrictEqual(posts, ['"START_HMI"=1', '"START_HMI"=0']);
  assert.strictEqual((await t.call('POST', '/api/sim/spawn')).status, 409, 'spawn solo existe en simulación');
  fake.close(); fake.closeAllConnections?.();
  await until(() => !t.app.snapshot().connected);
  assert.ok(t.app.snapshot().error);
  t.close();
});

test('una señal con enabled:false (PLC sin fotocélula de inicio) no se lee, no va a la página AWP y se avisa en «absent»', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { load, absent } = require('../server/signals');
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'signals.json'), 'utf8'));
  base.signals.find((s) => s.id === 'sensor_start').enabled = false;
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cinta-')), 'signals.json');
  fs.writeFileSync(f, JSON.stringify(base));
  assert.ok(!load(f).some((s) => s.id === 'sensor_start'), 'no está en la lista que se lee');
  assert.deepStrictEqual(absent(f), ['sensor_start']);
  assert.ok(load().some((s) => s.id === 'sensor_start'), 'por defecto sigue activa');
  process.env.SIGNALS_FILE = f;
  try {
    const t = await boot();
    const s = (await t.call('GET', '/api/state')).j;
    assert.deepStrictEqual(s.absent, ['sensor_start']);
    assert.strictEqual(s.sensor_start, false, 'el estado la muestra apagada, no rompe');
    assert.ok(!(await t.call('GET', '/api/signals')).j.signals.some((x) => x.id === 'sensor_start'));
    t.close();
  } finally { delete process.env.SIGNALS_FILE; }
});

test('con el pulsador físico Stop mantenido, Start no arranca (segmentos 5 y 6)', () => {
  const { createPlant } = require('../server/plant');
  for (const at of ['s1', 's2']) {
    const p = createPlant(); p.spawn(at);
    p.write('stop', true); p.step(); p.step(); p.write('start', true); p.step();
    assert.deepStrictEqual([p.state.etapa, p.state.mder, p.state.mizq], [0, false, false]);
    p.write('stop', false); p.write('start', false); p.step(); p.write('start', true); p.step();
    assert.notStrictEqual(p.state.etapa, 0, 'al soltar Stop, un Start nuevo arranca');
  }
});

test('npm run clase: la comprobación del PLC explica cada fallo y pasa con una página correcta', async () => {
  const { check } = require('../tools/clase');
  const { load } = require('../server/signals');
  let mode = 'ok'; const val = {};
  const plc = http.createServer((req, res) => {
    if (req.method === 'POST') { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { if (mode !== 'solo-lectura') for (const [k, v] of new URLSearchParams(b)) val[k.replace(/"/g, '')] = v; res.end('ok'); }); return; }
    if (mode === '404') return res.writeHead(404).end();
    if (mode === 'https') return res.writeHead(307, { location: 'https://plc/' }).end();
    res.end(load().map((s) => `<span id="${s.id}-value">${mode === 'sin-sustituir' ? `:="${s.var}":` : val[s.var] || '0'}</span>`).join(''));
  });
  await new Promise((r) => plc.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${plc.address().port}`;
  const run = () => check(url, undefined, () => {});
  assert.strictEqual(await run(), null);
  for (const [m, re] of [['404', /Application name/], ['https', /HTTPS/], ['sin-sustituir', /WWW/], ['solo-lectura', /no se puede escribir/]]) { mode = m; assert.match(await run(), re); }
  plc.close(); plc.closeAllConnections?.();
  assert.match(await run(), /No se llega al PLC/);
});
