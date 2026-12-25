#!/bin/zsh
# End-to-end check of privacy and security behaviour, in test mode (no Keychain, no real data).
# Starts its own synthetic server. usage: scripts/test-privacy.sh <media-dir> [path/to/Luma.app]
here=${0:A:h}
media=${1:?usage: scripts/test-privacy.sh <media-dir> [app]}
app=${2:-$here/../build/Luma.app}
dir=$(mktemp -d -t luma-privacy) || exit 1
tls=$(mktemp -d -t luma-tls) || exit 1
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=127.0.0.1 -keyout $tls/key.pem -out $tls/cert.pem 2>/dev/null
LUMA_TEST_TLS=$tls node "$here/testserver.mjs" "$media" > $tls/server.log 2>&1 &
server=$!
sleep 1
cp "$here/test-privacy.js" "$dir/test.js"
# as an older version would have left it
touch "$dir/luma.sqlite"; chmod 644 "$dir/luma.sqlite"
open -n -W --stderr "$dir/log" "$app" --args --data-dir "$dir"
kill $server
grep -E '^LUMA test (GEÇTİ|KALDI|bitti)' "$dir/log" | sed 's/^LUMA test //'
ok() { echo "GEÇTİ  $1" }
no() { echo "KALDI  $1" }
[[ $(stat -f %Lp "$dir/luma.sqlite") == 600 ]] && ok "veritabanı izni 600" || no "veritabanı izni $(stat -f %Lp "$dir/luma.sqlite")"
if grep -q 'maske denemesi' "$dir/log" && ! grep -q 'maskelenecek' "$dir/log"; then ok "loglarda adres ve parola maskeli"; else no "log maskeleme"; fi
leaks=$(LC_ALL=C grep -rlaE 'gizliparola|tmdbgizlianahtar' "$dir" --exclude=vault.json --exclude=test.js | wc -l | tr -d ' ')
[[ $leaks == 0 ]] && ok "parola ve TMDB anahtarı diskte düz metin değil (Keychain yerine geçen test kasası hariç)" || no "$leaks dosyada düz metin kimlik bilgisi"
echo "log: $dir/log"
