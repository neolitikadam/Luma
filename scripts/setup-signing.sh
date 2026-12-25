#!/bin/zsh
# Stable code signing for Luma, with a self-signed identity in a keychain of its own.
#
#   scripts/setup-signing.sh setup     once: creates the keychain and the identity
#   scripts/setup-signing.sh release   every release: one password, then builds and signs everything
#
# - The keychain (~/Library/Keychains/luma-signing.keychain-db) holds this one key and nothing else.
#   You choose its password; `security` asks for it in the terminal. No script sees or stores it.
# - The key is non-extractable and usable by Apple's signing tools only (partition list), not by
#   every program. While the keychain is unlocked those tools do not ask again.
# - It is unlocked and in the search list only while `release` runs; both are undone on exit,
#   also after Ctrl-C or a failure. A failed run puts the previous build/Luma.app back.
# - No trust setting, no system setting and no other keychain item is changed or deleted.
set -e
cd "${0:A:h}/.."
name="Luma Release Signing"
kc=$HOME/Library/Keychains/luma-signing.keychain-db
[ -t 0 ] || { echo "Bunu Terminal'de çalıştır: parola yalnızca orada sorulur."; exit 1; }
lock() { security lock-keychain "$kc" 2>/dev/null || true }
has_identity() { security find-identity -p codesigning "$kc" 2>/dev/null | grep -q "\"$name\"" }

case $1 in
setup)
  trap lock EXIT
  trap 'exit 130' INT TERM
  if [ ! -f "$kc" ]; then
    echo "Yeni anahtar zinciri için bir parola belirle (iki kez sorulacak, parola yöneticine kaydet)."
    security create-keychain "$kc"
  fi
  echo "Anahtar zincirinin parolası:"
  security unlock-keychain "$kc"
  security set-keychain-settings -l -t 1800 "$kc"
  if ! has_identity; then
    umask 077
    dir=$(mktemp -d -t luma-signing)
    trap 'rm -f "$dir/key.pem" "$dir/cert.pem" "$dir/id.p12"; rmdir "$dir" 2>/dev/null; lock' EXIT
    pass=$(/usr/bin/openssl rand -hex 16)
    /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=$name" \
      -keyout "$dir/key.pem" -out "$dir/cert.pem" \
      -config =(print -l '[req]' 'distinguished_name=dn' 'x509_extensions=ext' '[dn]' '[ext]' \
        'keyUsage=critical,digitalSignature' 'extendedKeyUsage=critical,codeSigning' 'basicConstraints=critical,CA:false') 2>/dev/null
    /usr/bin/openssl pkcs12 -export -inkey "$dir/key.pem" -in "$dir/cert.pem" -name "$name" -out "$dir/id.p12" -passout "pass:$pass"
    security import "$dir/id.p12" -k "$kc" -P "$pass" -x -T /usr/bin/codesign >/dev/null
  fi
  echo "Aynı parola, son kez (anahtarı codesign'a açmak için):"
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s "$kc" >/dev/null
  has_identity || { echo "Kimlik oluşturulamadı."; exit 1; }
  echo "Hazır. Sıradaki: ./scripts/setup-signing.sh release"
  ;;
release)
  has_identity || { echo "Önce: ./scripts/setup-signing.sh setup"; exit 1; }
  saved=("${(@f)$(security list-keychains -d user | sed -E 's/^ *"//; s/"$//')}")
  [[ ${#saved} -gt 0 && -n ${saved[1]} ]] || { echo "Anahtar zinciri listesi okunamadı."; exit 1; }
  keep=$(mktemp -d -t luma-release)
  [ -d build/Luma.app ] && ditto build/Luma.app $keep/Luma.app
  ok=0
  finish() {
    security list-keychains -d user -s "${saved[@]}"
    lock
    if [[ $ok != 1 && -d $keep/Luma.app ]]; then
      rm -rf build/Luma.app
      ditto $keep/Luma.app build/Luma.app
      echo "Tamamlanmadı. Önceki build/Luma.app yerine kondu."
    fi
    rm -rf $keep
  }
  trap finish EXIT
  trap 'exit 130' INT TERM
  echo "İmza anahtar zincirinin parolası (bu build için tek sefer):"
  security unlock-keychain "$kc"
  security list-keychains -d user -s "$kc" "${saved[@]}"
  LUMA_SIGNING_KEYCHAIN=$kc ./scripts/release.sh
  codesign --verify --deep --strict build/Luma.app
  codesign -d -r- build/Luma.app 2>&1 | grep -q "certificate" || { echo "Paket sabit kimlikle imzalanmadı."; exit 1; }
  /usr/bin/python3 -I scripts/publish.py --check
  ok=1
  echo "\nTAMAM: paketler sabit kimlikle imzalandı ve doğrulandı."
  ;;
*)
  echo "kullanım: scripts/setup-signing.sh setup | release"; exit 1
  ;;
esac
