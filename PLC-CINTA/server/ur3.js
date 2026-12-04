// «Retirar pieza · UR3»: la cinta solo AVISA de que la pieza está en posición; qué hacer lo decide el UR3 sim.
//   POST {UR3_URL}/api/orq/pieza   cabeceras X-Orchestrator-Key y X-Source: cinta
//   cuerpo {pieza_en_posicion:true, sensor:'S2', count, mode:'sim'|'real', at}   → respuesta 2xx = aviso recibido
function createUr3({ url, key }) {
  const base = String(url || '').replace(/\/$/, '');
  return async function notify(data) {
    if (!base) throw new Error('Aviso al UR3 desactivado: define UR3_URL en .env');
    let r;
    try { r = await fetch(base + '/api/orq/pieza', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Orchestrator-Key': key, 'X-Source': 'cinta' }, body: JSON.stringify({ pieza_en_posicion: true, sensor: 'S2', ...data, at: Date.now() }), signal: AbortSignal.timeout(5000) }); }
    catch { throw new Error(`El UR3 sim no responde en ${base} (¿está arrancado?)`); }
    if (r.status === 404) throw new Error('El UR3 sim todavía no recibe este aviso (falta POST /api/orq/pieza)');
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`UR3: ${j.error || 'HTTP ' + r.status}`);
  };
}
module.exports = { createUr3 };
