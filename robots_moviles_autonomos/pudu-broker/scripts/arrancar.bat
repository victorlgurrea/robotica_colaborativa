@echo off
REM Arranca el broker en esta ventana (ciérrala para pararlo). Uso: arrancar.bat [auth]
set "MOSQ=%ProgramFiles%\mosquitto\mosquitto.exe"
if not exist "%MOSQ%" (echo Falta Mosquitto: ejecuta instalar.bat como Administrador & pause & exit /b 1)
cd /d "%~dp0..\config"
set CONF=mosquitto.conf
if /i "%1"=="auth" set CONF=mosquitto.auth.conf
echo Broker escuchando en el puerto 1883 con %CONF%  (Ctrl+C para parar)
"%MOSQ%" -c %CONF% -v
