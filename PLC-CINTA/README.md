# PLC-CINTA · SCADA y API de la cinta (Siemens S7-1200)

Servicio web que se engancha al PLC de la cinta transportadora (TIA Portal V18), **lee sus entradas y salidas** y las comparte con dos clientes a la vez:

- el **SCADA** de esta carpeta (`/`): estado de la cinta, fotocélulas, mando y registro;
- el **Orquestador** (`../Orquestador`): sabe si la cinta está en marcha o parada, si hay pieza en la fotocélula final y cuándo avisar al UR3.

Los dos ven lo mismo y los dos pueden mandar (Marcha, Paro…). El registro dice quién dio cada orden.

```
PLC S7-1200 ──(páginas AWP)── PLC-CINTA ──(API + SSE)──┬── SCADA (navegador)
                              :3400                     └── Orquestador (adaptador plc, protocol "cinta")
```

## Arranque

```
npm start                     # http://localhost:3400  (simulación)
npm test
node ../Orquestador/tools/set_orq_key.js   # reparte la clave ORCHESTRATOR_API_KEY (también a este .env)
copy .env.example .env
```

Sin dependencias: solo Node 20+. Por defecto escucha solo en este PC (`HOST=127.0.0.1`).

### Modo real (PLC)

1. `node tools/gen_awp.js` genera `awp/cinta.html` desde `config/signals.json`.
2. En TIA Portal, carga esa página en el servidor web del PLC (página de usuario con comandos AWP) y asigna cada variable (`Marcha`, `Paro`, `Termico`, `Motor`, `SensorInicio`, `SensorFin`, `PiezaLista`, `Contador`) a su dirección real.
3. `.env`: `PLC_MODE=real`, `PLC_URL=http://<ip del PLC>`, `PLC_PAGE=/cinta.html`.

Si el servidor web del PLC pide usuario y contraseña, este servicio **todavía no inicia sesión**: habilita el acceso anónimo a esa página.

## Entradas y salidas (`config/signals.json`)

Una entrada por señal: `id` (clave en la API y `<span id="<id>-value">` en la página AWP), `var` (nombre en TIA), `address` (dirección real, informativa), `kind` (`DI` entrada · `DO` salida · `VAR` variable), `type` (`bool` / `int`) y `writable`. **Añadir una señal aquí la muestra en el SCADA y en el Orquestador (`plc.<id>`)**; después `node tools/gen_awp.js` y recarga la página en el PLC. Las direcciones `%I0.x` / `%Q0.x` están vacías: rellénalas con las reales.

Si tu PLC **no tiene una señal** (p. ej. la fotocélula de inicio), pon `"enabled": false` en su entrada: no se lee, no va a la página AWP, el estado la muestra a `false` y `GET /api/state` lista las ausentes en `absent`.

Lógica de referencia del OB1 (la simulación la cumple):

```
Cinta (Motor) = Marcha ∧ ¬Paro ∧ Térmico ∧ ¬SensorFin
PiezaLista    = SensorFin          (la fotocélula final para la cinta y avisa al UR3)
```

Al retirar la pieza, la fotocélula se libera y la cinta sigue sola si Marcha continúa activa.

## API

Cabecera `X-Orchestrator-Key: <ORCHESTRATOR_API_KEY>` (la misma que el resto de programas). El propio SCADA, servido por este mismo servicio, entra sin clave. Sin clave configurada, el resto recibe 403. `X-Source: orquestador` hace que el registro lo anote.

| Método y ruta | Qué hace |
|---|---|
| `GET /api/state` | Estado: `mode` (`sim`/`real`), `connected`, `error`, `last` (última orden) y el valor de cada señal por `id` (`marcha`, `paro`, `termico`, `motor`, `conveyor`, `sensor_start`, `sensor_end`, `pieza_lista`, `count`…) |
| `GET /api/signals` | Entradas, salidas y variables configuradas |
| `GET /api/events` | Últimos eventos (flancos del PLC y órdenes, con su origen) |
| `GET /api/stream` | Estado en vivo (Server-Sent Events) |
| `POST /api/write {name, value}` | Escribe una señal `writable` (1/0) |
| `POST /api/conveyor {run}` | `true` → Marcha=1, Paro=0 · `false` → Marcha=0, Paro=1 |
| `POST /api/sim/spawn` · `/api/sim/take` | Solo simulación: pone una pieza al inicio / la retira de la fotocélula final (hace de UR3) |
| `GET /health` | Sin clave: `{ok, mode}` |

## Con el Orquestador

En `Orquestador/project/spec.json`:

```json
"plc": { "mode": "real", "protocol": "cinta", "url": "http://localhost:3400" }
```

`mode: "real"` aquí significa «habla con este servicio» (que a su vez puede estar en simulación o con el PLC). Los comandos `plc.conveyor`, `plc.write`, `plc.takePart` y `plc.spawnPart` pasan por él, y el flujo `ciclo` espera `plc.pieza_lista` como siempre.

## Pendiente

- Direcciones reales de las E/S y las variables de TIA (hoy los nombres son una propuesta).
- Inicio de sesión del servidor web del PLC.
- Probar con el PLC físico: hasta ahora todo se ha comprobado con la simulación y un PLC simulado por HTTP.
- La vista SCADA no se ha revisado a ojo en un navegador desde la herramienta: ábrela y dime qué ajustar.
