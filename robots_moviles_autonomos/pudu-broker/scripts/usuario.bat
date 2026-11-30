@echo off
REM Crea un usuario y su permiso. Uso: usuario.bat NOMBRE SERIAL   (p. ej. usuario.bat ana 001)
REM Pide la contraseña sin mostrarla. Luego arranca el broker con:  arrancar.bat auth
if "%2"=="" (echo Uso: usuario.bat NOMBRE SERIAL & exit /b 1)
cd /d "%~dp0..\config"
set BIN=%ProgramFiles%\mosquitto
if not exist passwd ( "%BIN%\mosquitto_passwd.exe" -c passwd %1 ) else ( "%BIN%\mosquitto_passwd.exe" passwd %1 )
>> acl echo.
>> acl echo user %1
>> acl echo topic readwrite VDA/V2.0.0/T300/%2/#
echo Usuario %1 creado con acceso solo a VDA/V2.0.0/T300/%2/#
