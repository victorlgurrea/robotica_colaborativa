// Genera plc-page/scada.html: el SCADA en UN solo archivo (CSS y JS dentro, mismas fuentes que index.html) para cargarlo
// como página de usuario en el servidor web del PLC (TIA Portal V18). El navegador la abre desde el PLC y habla
// con este servicio (API + SSE) en la dirección indicada.
//   node tools/build_plc_page.js --api http://192.168.0.10:3400 [--key CLAVE]
// Sin --key usa ORCHESTRATOR_API_KEY de .env. Ojo: la clave queda escrita en la página (red de planta, no Internet).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
let key = arg('key');
if (key === undefined && fs.existsSync(path.join(root, '.env'))) {
  const m = fs.readFileSync(path.join(root, '.env'), 'utf8').match(/^ORCHESTRATOR_API_KEY=(.*)$/m); key = m && m[1].trim();
}
const out = path.join(root, 'plc-page'); const file = path.join(out, 'scada.html');
const last = fs.existsSync(file) && fs.readFileSync(file, 'utf8').match(/CINTA_CONFIG={"api":"([^"]*)"/); // sin --api se conserva la anterior
const api = arg('api') || (last && last[1]) || 'http://localhost:3400';
const rd = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8');
const cfg = `<script>window.CINTA_CONFIG=${JSON.stringify({ api, key: key || '' }).replace(/</g, '\u003c')};</script>`;
let html = rd('index.html')
  .replace(/<link rel="stylesheet" href="\/style.css" \/>/, () => `<style>\n${rd('style.css')}\n</style>`)
  .replace(/<script src="\/app.js"><\/script>/, () => `${cfg}\n<script>\n${rd('app.js')}\n</script>`);
if (!html.includes('CINTA_CONFIG')) { console.error('No encuentro <script src="/app.js"> en public/index.html'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(file, html);
fs.copyFileSync(path.join(root, 'awp', 'cinta.html'), path.join(out, 'cinta.html')); // la que lleva las variables AWP: la carpeta se carga entera en TIA
console.log(`plc-page/scada.html generada (${(html.length / 1024).toFixed(1)} KB) → API ${api}${key ? ' con clave' : ' SIN clave (el servicio devolverá 403)'}`);
