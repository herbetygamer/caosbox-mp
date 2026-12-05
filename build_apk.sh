#!/usr/bin/env bash
# Reconstrói o APK com o módulo multiplayer e um servidor padrão.
# uso: ./build_apk.sh wss://seu-servidor.onrender.com  game/base.apk  keystore.jks
# Requer: python3, zip, java e uber-apk-signer.jar na pasta atual.
set -e
SERVER="$1"; BASE="$2"; KS="$3"
python3 build_html.py game/original.html docs/index.html "$SERVER"
rm -rf /tmp/apkb && mkdir /tmp/apkb && (cd /tmp/apkb && unzip -q "$OLDPWD/$BASE" && rm -rf META-INF assets/index.html.orig)
cp docs/index.html /tmp/apkb/assets/index.html
rm -f /tmp/unsigned.apk
(cd /tmp/apkb && zip -q -0 /tmp/unsigned.apk resources.arsc && zip -q -r -9 /tmp/unsigned.apk . -x resources.arsc)
java -jar uber-apk-signer.jar --apks /tmp/unsigned.apk --ks "$KS" --ksAlias caosbox --out /tmp/signed
cp /tmp/signed/unsigned-aligned-signed.apk apk/CaosBox_FPS_v3-multiplayer.apk
echo "APK pronto em apk/CaosBox_FPS_v3-multiplayer.apk"
