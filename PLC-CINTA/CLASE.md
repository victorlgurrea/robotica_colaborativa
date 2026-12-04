# Cinta en clase, con el PLC

## 1. En TIA Portal
- [ ] CPU → Web server: activado, **sin** «Permit access only via HTTPS».
- [ ] Web server → User management: **Everybody** con lectura y escritura de páginas de usuario.
- [ ] Web server → User-defined pages:
  - HTML directory: la carpeta `PLC-CINTA\plc-page`
  - Default HTML page: `scada.html`
  - Application name: `cinta`
  - **Generate blocks**
- [ ] OB1 llama a **Funcionamiento CINTA (FC1)** y a **WWW** (CTRL_DB 333).
- [ ] CPU → System and clock memory: marca de sistema activada en `%MB1` (FirstScan = `%M1.0`).
- [ ] Compilar y **cargar hardware y software**. PLC en RUN.

## 2. En el ordenador
- [ ] Cable de red al PLC y una IP en su misma subred (PLC `192.168.0.1` → PC `192.168.0.10`, máscara `255.255.255.0`).
- [ ] En la carpeta `PLC-CINTA`:

```
npm run clase -- 192.168.0.1
```

(con la IP de tu PLC). Comprueba la página, las 9 variables y la escritura, y arranca el SCADA. Si algo falla, dice qué revisar.

- [ ] Abrir http://localhost:3400 → arriba: **PLC REAL · PLC conectado**.

## 3. Prueba (con la zona de la cinta despejada)
1. Pieza en S2 → se enciende S2 en el SCADA.
2. **ARRANCAR CINTA** → GRAFCET 3 → 4 → 0 y la pieza vuelve a S2.
3. Lo mismo con el Start de la botonera.
4. **PARAR CINTA** y Stop de la botonera en plena marcha → etapa 0.
5. Stop mantenido + Start → no arranca.

Si los sentidos salen al revés de la pantalla, o un sensor no cambia, anótalo.

Para parar en una urgencia usa la botonera, no el ordenador.
