#!/bin/sh
# Builds the ThreeBlood (Blood) rendering experiment in threeblood/
# against the vendored engine in third_party/threeblood/, writing
# dist-threeblood/ (serve it with: npm run dev:threeblood).
#
# Toolchain (upstream requirements, see third_party/threeblood/VERSION):
# - Blood 0.0.23 (downloaded below into the engine .tools/, checksum-verified;
#   note the TS sim in blood/ uses 0.0.26 — the two coexist deliberately)
# - clang 23.1.x on PATH (vendored build script accepts patch versions)
# - wasm-ld reporting "LLD 23.1.x" on PATH
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
engine="$root/third_party/threeblood"
cd "$root"

echo "clang: $(clang --version | head -n 1)"
echo "wasm-ld: $(wasm-ld --version | head -n 1)"

if [ ! -x "$engine/.tools/blood" ]; then
    mkdir -p "$engine/.tools"
    curl -fL https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-linux-x86_64.tar.gz -o "$engine/.tools/blood.tar.gz"
    echo '22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a  '"$engine"'/.tools/blood.tar.gz' | sha256sum -c -
    tar xf "$engine/.tools/blood.tar.gz" -C "$engine/.tools"
fi
"$engine/.tools/blood" --version

if [ ! -d "$engine/.tools/blood-037eb2aa20363c98c916fedfe5dfd4d4d20b1e56" ]; then
    "$engine/tools/web/setup"
fi

rm -rf dist-threeblood .tb-staging
mkdir -p .tb-staging
( cd .tb-staging && ENGINE="$engine" "$engine/tools/web/build" "$root/threeblood" )
mv .tb-staging/dist dist-threeblood
rm -rf .tb-staging
echo "built dist-threeblood/:"
ls -lh dist-threeblood/app.wasm dist-threeblood/index.html
python3 -c "
import gzip, os
raw = os.path.getsize('dist-threeblood/app.wasm')
gz = len(gzip.compress(open('dist-threeblood/app.wasm','rb').read()))
total = sum(os.path.getsize(os.path.join(d,f)) for d,_,fs in os.walk('dist-threeblood') for f in fs)
print(f'app.wasm raw={raw} gzip={gz} distTotal={total}')
"
