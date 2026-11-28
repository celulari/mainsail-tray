#!/usr/bin/env bash
# Inicia Mainsail Tray desde esta carpeta (instala dependencias la primera vez).
cd "$(dirname "$(readlink -f "$0")")" || exit 1
if [ ! -d node_modules/electron ]; then
    npm install || exit 1
fi
exec npx electron . "$@"
