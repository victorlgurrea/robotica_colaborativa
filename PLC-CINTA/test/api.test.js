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

test('circuito: marcha → pieza llega a la fotocélula → cinta parada y pieza_lista → retirar → sigue', async () => {
  const t = await boot();
  assert.strictEqual((await t.call('POST', '/api/conveyor', { run: true }, { 'x-orchestrator-key': KEY, 'x-source': 'orquestador' })).status, 200);
  assert.strictEqual((await t.call('POST', '/api/sim/spawn')).status, 200);
  for (let i = 0; i < 100 && !t.app.snapshot().pieza_lista; i++) await sleep(50);
  let s = (await t.call('GET', '/api/state')).j;
  assert.ok(s.pieza_lista && s.sensor_end, 'la fotocélula final detecta la pieza');
  assert.strictEqual(s.conveyor, false, 'la cinta se para sola');
  assert.strictEqual(s.marcha, true);
  assert.strictEqual((await t.call('POST', '/api/sim/take')).status, 200);
  await sleep(150);
  s = (await t.call('GET', '/api/state')).j;
  assert.strictEqual(s.pieza_lista, false); assert.strictEqual(s.count, 1);
  assert.strictEqual(s.conveyor, true, 'con Marcha activa la cinta sigue sola');
  const evs = (await t.call('GET', '/api/events')).j.events;
  assert.ok(evs.some((e) => e.src === 'orquestador' && /Marcha = 1/.test(e.msg)), 'el registro dice quién mandó');
  const ev = evs.map((e) => e.msg).join('|');
  assert.match(ev, /pieza lista/); assert.match(ev, /Contador de piezas: 1/);
  t.close();
});

test('Paro y disparo térmico paran la cinta; validaciones', async () => {
  const t = await boot();
  await t.call('POST', '/api/write', { name: 'Marcha', value: 1 });
  await sleep(120);
  assert.strictEqual(t.app.snapshot().conveyor, true);
  await t.call('POST', '/api/write', { name: 'Termico', value: 0 });
  await sleep(120);
  assert.strictEqual(t.app.snapshot().conveyor, false);
  await t.call('POST', '/api/write', { name: 'Termico', value: 1 });
  await t.call('POST', '/api/write', { name: 'Paro', value: 1 });
  await sleep(120);
  assert.strictEqual(t.app.snapshot().conveyor, false);
  assert.strictEqual((await t.call('POST', '/api/write', { name: 'Motor', value: 1 })).status, 400);
  assert.strictEqual((await t.call('POST', '/api/write', { name: 'Marcha', value: 'quizas' })).status, 400);
  assert.strictEqual((await t.call('POST', '/api/sim/take')).status, 409, 'no hay pieza que retirar');
  t.close();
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
  const plc = { Marcha: '0', Paro: '1', Termico: '1', Motor: '0', SensorInicio: '0', SensorFin: '0', PiezaLista: '0', Contador: '3' };
  const posts = [];
  const fake = http.createServer((req, res) => {
    if (req.method === 'POST') { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { posts.push(b); for (const [k, v] of new URLSearchParams(b)) plc[k.replace(/"/g, '')] = v; res.end('ok'); }); return; }
    const sp = (id, v) => `<span id="${id}-value">${plc[v]}</span>`;
    res.end(sp('marcha', 'Marcha') + sp('paro', 'Paro') + sp('termico', 'Termico') + sp('motor', 'Motor') + sp('sensor_start', 'SensorInicio') + sp('sensor_end', 'SensorFin') + sp('pieza_lista', 'PiezaLista') + sp('count', 'Contador'));
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const t = await boot({ mode: 'real', url: `http://127.0.0.1:${fake.address().port}`, page: '/cinta.html', pollMs: 50 });
  await sleep(200);
  let s = (await t.call('GET', '/api/state')).j;
  assert.strictEqual(s.connected, true); assert.strictEqual(s.count, 3); assert.strictEqual(s.paro, true);
  assert.strictEqual((await t.call('POST', '/api/conveyor', { run: true })).status, 200);
  assert.ok(posts.some((p) => p.includes('%22Marcha%22=1')) && posts.some((p) => p.includes('%22Paro%22=0')));
  assert.strictEqual((await t.call('POST', '/api/sim/spawn')).status, 409, 'spawn solo existe en simulación');
  fake.close(); fake.closeAllConnections?.(); await sleep(300);
  s = (await t.call('GET', '/api/state')).j;
  assert.strictEqual(s.connected, false); assert.ok(s.error);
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
