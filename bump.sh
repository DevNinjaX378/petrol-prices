#!/bin/sh
# usage: ./bump.sh 2.4   (updates every place the version lives)
V="$1"; [ -z "$V" ] && exit 1
sed -i -E "s/\?v=[0-9.]+/?v=$V/g" index.html app.js api.js
sed -i -E "s/const VERSION = \"[0-9.]+\"/const VERSION = \"$V\"/" app.js
sed -i -E "s/>v[0-9.]+</>v$V</" index.html
printf '{"v":"%s"}\n' "$V" > version.json
