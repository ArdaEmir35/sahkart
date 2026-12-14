#!/bin/sh
# Oyun kuralları ve çekirdeği tek yerde (kökteki rules.js ve core.js). Bu betik onları
# sunucuya ES modülü olarak kopyalar. Elle düzenleme: kökteki dosyayı değiştir.
cd "$(dirname "$0")/.."
OUT=server/src/shared
mkdir -p $OUT
HDR="// OTOMATİK ÜRETİLDİ (server/sync-shared.sh) — elle düzenleme, kökteki dosyayı değiştir."
{ echo "$HDR"; cat rules.js; echo; echo "export default Rules;"; } > $OUT/rules.js
{ echo "$HDR"; echo "import Rules from './rules.js';"; cat core.js; echo; echo "export default Core;"; } > $OUT/core.js
