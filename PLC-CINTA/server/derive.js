// Lo que el Orquestador necesita y el programa del PLC no tiene como variable. Vale igual para la simulación y el PLC real.
//   marcha      = ETAPA ≠ 0 (ciclo en curso)
//   paro        = Stop ∨ Stop_HMI
//   motor       = MDer ∨ MIzq
//   pieza_lista = el ciclo acaba de terminar en S2 (etapa 4 → 0): la pieza está quieta donde la coge el UR3
//   count       = piezas retiradas de S2 con «pieza_lista» activa (cuenta desde que arranca este servicio)
function createDerive() {
  let prev = 0; let ready = false; let count = 0;
  return (s) => {
    const etapa = Number(s.etapa) || 0;
    if (prev === 4 && etapa === 0 && s.sensor_end) ready = true;
    else if (ready && (etapa !== 0 || !s.sensor_end)) { if (etapa === 0) count++; ready = false; }
    prev = etapa;
    const motor = !!(s.mder || s.mizq);
    return { marcha: etapa !== 0, paro: !!(s.stop || s.stop_hmi), motor, conveyor: motor, pieza_lista: ready, count };
  };
}
module.exports = { createDerive };
