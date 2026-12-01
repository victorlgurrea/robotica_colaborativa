// Lista de señales (entradas, salidas y variables) que se leen del PLC: config/signals.json (o SIGNALS_FILE).
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'config', 'signals.json');
const KINDS = ['DI', 'DO', 'VAR', 'AI', 'AO'];

// «enabled»: false → la señal no existe en este PLC (p. ej. sin fotocélula de inicio): no se lee, no va a la página AWP y no da error.
// El estado la sigue mostrando a false y la lista `absent` del estado dice cuáles faltan.
function loadAll(file = process.env.SIGNALS_FILE || FILE) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const seen = new Set();
  return (j.signals || []).map((s, i) => {
    if (!/^[a-z][a-z0-9_]*$/.test(s.id || '')) throw new Error(`signals.json #${i}: id «${s.id}» no válido (minúsculas, números y _)`);
    if (seen.has(s.id)) throw new Error(`signals.json: id repetido «${s.id}»`);
    seen.add(s.id);
    if (!/^\w+$/.test(s.var || '')) throw new Error(`signals.json «${s.id}»: falta «var» (nombre de la variable en TIA Portal)`);
    return { id: s.id, label: String(s.label || s.id), kind: KINDS.includes(s.kind) ? s.kind : 'VAR', type: s.type === 'int' ? 'int' : 'bool', var: s.var, address: String(s.address || ''), writable: !!s.writable, desc: String(s.desc || ''), enabled: s.enabled !== false };
  });
}
const load = (file) => loadAll(file).filter((s) => s.enabled);
const absent = (file) => loadAll(file).filter((s) => !s.enabled).map((s) => s.id);
module.exports = { load, loadAll, absent };
