#!/usr/bin/env bash
# Uso: ./usuario.sh NOMBRE SERIAL   (p. ej. ./usuario.sh ana 001)
[ -z "$2" ] && { echo "Uso: $0 NOMBRE SERIAL"; exit 1; }
cd "$(dirname "$0")/../config"
if [ -f passwd ]; then mosquitto_passwd passwd "$1"; else mosquitto_passwd -c passwd "$1"; fi
printf '\nuser %s\ntopic readwrite VDA/V2.0.0/T300/%s/#\n' "$1" "$2" >> acl
echo "Usuario $1 creado con acceso solo a VDA/V2.0.0/T300/$2/#"
