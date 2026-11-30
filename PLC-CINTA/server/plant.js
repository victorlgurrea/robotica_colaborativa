// Cinta simulada (hace de PLC S7-1200 cuando PLC_MODE=sim). Misma lógica que el OB1 de clase:
//   cinta = Marcha ∧ ¬Paro ∧ Térmico ∧ ¬fotocélula final
// La fotocélula final detiene la cinta y activa «pieza_lista»; al retirar la pieza, la cinta sigue sola si Marcha continúa.
const END = 0.9; // posición de la fotocélula final (0 = inicio de la cinta, 1 = final)

function createPlant(opts = {}) {
  const s = { marcha: false, paro: false, termico: true, motor: false, conveyor: false, sensor_start: false, sensor_end: false, pieza_lista: false, count: 0, speed: opts.speed ?? 50, parts: [] };
  const write = (name, v) => { if (!(name in s) || ['parts', 'count', 'speed'].includes(name)) throw new Error(`Variable no escribible: ${name}`); s[name] = !!v; }; // el resto de señales lo calcula la cinta
  const spawn = () => { if (s.parts.some((p) => p < 0.08)) throw new Error('Ya hay una pieza al inicio de la cinta'); s.parts.push(0); };
  const take = () => {
    const n = s.parts.length; s.parts = s.parts.filter((p) => p < END);
    if (n === s.parts.length) throw new Error('No hay ninguna pieza en la fotocélula final');
    s.count += n - s.parts.length;
  };
  function step(dt = 0.05) {
    const end = s.parts.some((p) => p >= END);
    const run = s.marcha && !s.paro && s.termico && !end;
    if (run) s.parts = s.parts.map((p) => Math.min(END, p + (s.speed / 100) * dt));
    const atEnd = s.parts.some((p) => p >= END);
    s.motor = s.conveyor = run && !atEnd; // la fotocélula final corta el motor en el mismo ciclo
    s.sensor_start = s.parts.some((p) => p < 0.1);
    s.sensor_end = atEnd; s.pieza_lista = atEnd;
  }
  return { state: s, write, spawn, take, step };
}
module.exports = { createPlant, END };
