// PLC real: páginas AWP del servidor web de TIA Portal (ver awp/cinta.html).
//  lectura   = GET de la página; el PLC sustituye <span id="<id>-value">:="Variable":</span> por su valor
//  escritura = POST application/x-www-form-urlencoded  "Variable"=0|1  (la página declara AWP_In_Variable)
// El <id> de cada span es el id de la señal en config/signals.json.

function parse(html, signals = []) {
  const byId = Object.fromEntries(signals.map((s) => [s.id, s]));
  const out = {};
  for (const m of html.matchAll(/id="(\w+)-value"[^>]*>([^<]*)</g)) {
    const key = m[1]; const raw = m[2].trim(); const v = raw.toLowerCase();
    if (raw.startsWith(':=')) continue; // sin sustituir: la página no la está sirviendo el PLC
    out[key] = byId[key]?.type === 'int' ? Number(raw) : v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : raw;
  }
  return out;
}

function createAwp({ url, page, signals }) {
  const href = url.replace(/\/$/, '') + (page || '/cinta.html');
  const writable = Object.fromEntries(signals.filter((s) => s.writable).map((s) => [s.id, s.var]));
  return {
    href,
    async read() {
      const r = await fetch(href, { signal: AbortSignal.timeout(2000) });
      if (!r.ok) throw new Error(`PLC GET: HTTP ${r.status}`);
      const tags = parse(await r.text(), signals);
      if (!Object.keys(tags).length) throw new Error('La página no devuelve variables (¿AWP sin sustituir o página equivocada?)');
      if (tags.motor !== undefined) tags.conveyor = !!tags.motor;
      return tags;
    },
    async write(id, value) {
      if (!writable[id]) throw new Error(`Señal no escribible: ${id}`);
      const r = await fetch(href, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ [`"${writable[id]}"`]: value ? '1' : '0' }), signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`PLC POST ${writable[id]}: HTTP ${r.status}`);
    },
  };
}
module.exports = { createAwp, parse };
