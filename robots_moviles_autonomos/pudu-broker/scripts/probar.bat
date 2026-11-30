@echo off
REM Prueba de ida y vuelta. Uso: probar.bat [IP_DEL_BROKER] [usuario] [contraseña]
set "BIN=%ProgramFiles%\mosquitto"
set HOST=%1
if "%HOST%"=="" set HOST=127.0.0.1
set AUTH=
if not "%2"=="" set AUTH=-u %2 -P %3
start /b "" "%BIN%\mosquitto_sub.exe" -h %HOST% -t "VDA/test" -C 1 %AUTH% > "%TEMP%\pudu_probe.txt"
timeout /t 2 >nul
"%BIN%\mosquitto_pub.exe" -h %HOST% -t "VDA/test" -m "hola" %AUTH% && echo Publicado en %HOST%
timeout /t 1 >nul
type "%TEMP%\pudu_probe.txt" | findstr hola >nul && (echo OK: el broker responde) || (echo ERROR: no llegó el mensaje)
pause
