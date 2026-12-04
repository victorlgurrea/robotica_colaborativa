// Cinta simulada (hace de PLC S7-1200 cuando PLC_MODE=sim). Reproduce el FC1 «Funcionamiento CINTA» de TIA Portal,
// segmento a segmento. START_HMI / STOP_HMI van en paralelo con los pulsadores físicos, antes de su P_TRIG.
//   etapa 0 + flanco Start + solo S1 → 1 (MDer hasta S2) → 2 (MIzq hasta S1) → 0
//   etapa 0 + flanco Start + solo S2 → 3 (MIzq hasta S1) → 4 (MDer hasta S2) → 0
//   flanco de Stop → etapa 0. Además, con el pulsador físico Stop mantenido no se puede arrancar (segmentos 5 y 6)
const START = 0.08; // posición de S1 (0 = un extremo, 1 = el otro)
const END = 0.9; // posición de S2

function createPlant(opts = {}) {
  const s = { sensor_start: false, sensor_end: false, start: false, stop: false, mizq: false, mder: false, etapa: 0, start_hmi: false, stop_hmi: false, speed: opts.speed ?? 12 /* % de cinta por segundo: unos 7 s de S1 a S2 */, parts: [] };
  let flank = false; // %M100.0
  let stopFlank = false; // %M100.5
  const sense = () => { s.sensor_start = s.parts.some((p) => p <= START); s.sensor_end = s.parts.some((p) => p >= END); };
  const write = (name, v) => { if (!['start_hmi', 'stop_hmi', 'start', 'stop'].includes(name)) throw new Error(`Variable no escribible: ${name}`); s[name] = !!v; if (!s.start && !s.start_hmi) flank = false; if (!s.stop && !s.stop_hmi) stopFlank = false; /* soltar rearma el flanco */ };
  const spawn = (at = 's2') => { // una sola pieza; en reposo se puede recolocar
    if (s.etapa !== 0) throw new Error('La cinta está en un ciclo: pulsa Stop antes de mover la pieza');
    s.parts = [at === 's1' ? START : END]; sense();
  };
  const take = () => {
    if (!s.parts.some((p) => p >= END) || s.etapa !== 0) throw new Error('No hay ninguna pieza parada en S2');
    s.parts = []; sense();
  };
  function step(dt = 0.05) {
    sense();
    const start = s.start || s.start_hmi; const stopAny = s.stop || s.stop_hmi;
    const stop = stopAny && !stopFlank; // %M100.4: solo el ciclo del flanco
    if (stop) s.etapa = 0;
    stopFlank = stopAny;
    const pulse = start && !flank; flank = start; // Start por flanco
    const s1 = s.sensor_start; const s2 = s.sensor_end;
    if (s.etapa === 0 && pulse && !stop && s1 && !s2 && !s.stop) s.etapa = 1; // 5
    if (s.etapa === 0 && pulse && !stop && s2 && !s1 && !s.stop) s.etapa = 3; // 6
    if (s.etapa === 1 && !stop && s2 && !s1) s.etapa = 2; // 7
    if (s.etapa === 3 && !stop && s1 && !s2) s.etapa = 4; // 8
    if (s.etapa === 2 && !stop && s1) s.etapa = 0; // 9
    if (s.etapa === 4 && !stop && s2) s.etapa = 0; // 10
    s.mder = (s.etapa === 1 || s.etapa === 4) && !stop && !s.mizq; // 12
    s.mizq = (s.etapa === 3 || s.etapa === 2) && !stop && !s.mder; // 13
    const dir = s.mder ? 1 : s.mizq ? -1 : 0;
    if (dir) s.parts = s.parts.map((p) => Math.min(END, Math.max(START, p + dir * (s.speed / 100) * dt)));
    sense();
  }
  return { state: s, write, spawn, take, step };
}
module.exports = { createPlant, START, END };
