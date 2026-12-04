// En clase, con el PLC conectado:   npm run clase -- <IP del PLC>   [ruta de la página, por defecto /awp/cinta/cinta.html]
// 1) comprueba la página AWP (conexión, variables y escritura)  2) si todo va bien, arranca el SCADA en modo real.
// No hace falta tocar .env. La prueba de escritura pulsa STOP_HMI (como mucho, para la cinta).
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { createAwp } = require('../server/awp');
const { load } = require('../server/signals');

const root = path.join(__dirname, '..');
const PAGE = '/awp/cinta/cinta.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Devuelve null si todo va bien, o el problema explicado con su solución.
async function check(url, page = PAGE, log = console.log) {
  const href = url + page;
  let r; let html;
  try { r = await fetch(href, { redirect: 'manual', signal: AbortSignal.timeout(4000) }); html = await r.text(); }
  catch (e) {
    const code = e.cause?.code || e.name;
    return `No se llega al PLC en ${href} (${code}).\n  → ¿Cable puesto? ¿El PC en la misma subred que el PLC? ¿IP correcta? ¿Servidor web activado y cargado en el PLC?`;
  }
  if (r.status >= 300 && r.status < 400) return `El PLC redirige a ${r.headers.get('location')}.\n  → En TIA, Web server: desmarca «Permit access only via HTTPS», compila y carga.`;
  if (r.status === 401 || r.status === 403) return `El PLC pide permiso (HTTP ${r.status}).\n  → En TIA, Web server > User management: «Everybody» con lectura y escritura de páginas de usuario.`;
  if (r.status === 404) return `La página no existe (HTTP 404): ${href}\n  → Revisa «Application name» en User-defined pages, que cinta.html esté en la carpeta y pulsa «Generate blocks».`;
  if (!r.ok) return `El PLC responde HTTP ${r.status} en ${href}.`;
  log('✔ El PLC sirve la página');

  const signals = load();
  const awp = createAwp({ url, page, signals });
  const raw = signals.filter((s) => html.includes(`:="${s.var}":`));
  if (raw.length) return `Variables sin sustituir: ${raw.map((s) => s.var).join(', ')}.\n  → «Generate blocks», llama a la instrucción WWW en el OB1, compila y carga; revisa que esos nombres existan en TIA.`;
  let tags;
  try { tags = await awp.read(); } catch (e) { return e.message; }
  const missing = signals.filter((s) => tags[s.id] === undefined || (s.type === 'int' ? Number.isNaN(tags[s.id]) : typeof tags[s.id] !== 'boolean'));
  if (missing.length) return `No llegan bien: ${missing.map((s) => s.var).join(', ')}.\n  → Carga en TIA la cinta.html de PLC-CINTA/plc-page y vuelve a «Generate blocks».`;
  log('✔ Llegan las ' + signals.length + ' variables: ' + signals.map((s) => `${s.var}=${Number(tags[s.id])}`).join(' '));

  try {
    await awp.write('stop_hmi', true); await sleep(600);
    const on = (await awp.read()).stop_hmi;
    await awp.write('stop_hmi', false); await sleep(600);
    const off = (await awp.read()).stop_hmi;
    if (on !== true || off !== false) return 'El PLC se lee pero no se puede escribir STOP_HMI.\n  → Permiso de escritura para «Everybody», y que cinta.html conserve sus líneas AWP_In_Variable.';
  } catch (e) { return `Falla la escritura: ${e.message}`; }
  log('✔ Se puede escribir en el PLC (probado con STOP_HMI)');
  return null;
}

async function main() {
  const [ip, page = PAGE] = process.argv.slice(2);
  if (!ip) { console.error('Uso: npm run clase -- <IP del PLC>      p. ej.  npm run clase -- 192.168.0.1'); process.exit(1); }
  const url = (/^https?:\/\//.test(ip) ? ip : 'http://' + ip).replace(/\/$/, '');
  console.log(`Comprobando el PLC en ${url}${page} …`);
  const problem = await check(url, page);
  if (problem) { console.error('✘ ' + problem); process.exit(1); }
  execFileSync(process.execPath, ['tools/build_plc_page.js'], { cwd: root, stdio: 'ignore' });
  console.log('Arrancando el SCADA → http://localhost:' + (process.env.PORT || 3400));
  // las variables de entorno mandan sobre las de .env
  const child = spawn(process.execPath, ['--env-file-if-exists=.env', 'server/index.js'], { cwd: root, stdio: 'inherit', env: { ...process.env, PLC_MODE: 'real', PLC_URL: url, PLC_PAGE: page } });
  child.on('exit', (code) => process.exit(code ?? 0));
}

if (require.main === module) main();
module.exports = { check };
