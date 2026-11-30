// Genera awp/cinta.html (la página de usuario que se carga en el servidor web del PLC en TIA Portal) a partir de config/signals.json.
// Así las variables que declara la página y las que lee este servicio son siempre las mismas.
//   node tools/gen_awp.js
const fs = require('fs');
const path = require('path');
const { load } = require('../server/signals');

const sig = load();
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const decl = sig.map((s) => `<!-- AWP_In_Variable Name='"${s.var}"' -->`).filter((_, i) => sig[i].writable).join('\n');

const html = `<!DOCTYPE html>
${decl}
<!-- Generada por tools/gen_awp.js desde config/signals.json: no la edites a mano. -->
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="2">
<title>Cinta · variables del PLC</title>
<style>
  body { font-family: Arial, sans-serif; background: #0f172a; color: #e5e7eb; margin: 16px; }
  table { border-collapse: collapse; } td, th { border: 1px solid #334155; padding: 6px 12px; text-align: left; }
  .v { font-weight: bold; font-family: monospace; }
</style>
</head>
<body>
<h1>Cinta transportadora</h1>
<p>Esta página la lee el servicio PLC-CINTA (SCADA y Orquestador). Cada valor está en un <code>&lt;span id="id-value"&gt;</code> que el PLC sustituye.</p>
<table>
<tr><th>Señal</th><th>Tipo</th><th>Variable</th><th>Valor</th></tr>
${sig.map((s) => `<tr><td>${esc(s.label)}</td><td>${s.kind}</td><td>${esc(s.var)}</td><td class="v"><span id="${s.id}-value">:="${s.var}":</span></td></tr>`).join('\n')}
</table>
${sig.filter((s) => s.writable).map((s) => `<form method="post" style="display:inline"><input type="hidden" name='"${s.var}"' value="1"><input type="submit" value="${esc(s.label)} = 1"></form>
<form method="post" style="display:inline"><input type="hidden" name='"${s.var}"' value="0"><input type="submit" value="${esc(s.label)} = 0"></form>`).join('\n')}
</body>
</html>
`;
const out = path.join(__dirname, '..', 'awp', 'cinta.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log('✔ ' + path.relative(process.cwd(), out) + ` (${sig.length} señales, ${sig.filter((s) => s.writable).length} escribibles)`);
