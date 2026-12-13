#!/bin/zsh
set -eu
cd "$(dirname "$0")/.."
umask 077
python=/usr/bin/python3
[[ ! -x "$PWD/.venv/bin/python3" ]] || python="$PWD/.venv/bin/python3"
dir="$PWD/.models/benchmark"
archive="$dir/IDMT-SMT-BASS-SINGLE-TRACKS.zip"
mkdir -p "$dir"
if [[ ! -f "$archive" ]]; then
    print 'The full test uses the IDMT-SMT-Bass-Single-Track Dataset by Jakob Abeßer.'
    print 'https://doi.org/10.5281/zenodo.7544099 · CC BY-NC-ND 4.0'
    print 'This downloads 20 MB from Zenodo for local, non-commercial evaluation.'
    print 'Press Return for generated audio only, or type y to download the dataset.'
    read -r answer
    if [[ "$answer" != y && "$answer" != Y ]]; then
        exec "$python" -B -u tests/benchmark.py --output "$PWD/output/Generated check"
    fi
    pending="$(mktemp "$dir/.download.XXXXXX")"
    trap 'unlink "$pending" 2>/dev/null || true' EXIT
    /usr/bin/curl --disable --proto '=https' --location --fail --retry 2 --max-filesize 20499169 \
        --output "$pending" 'https://zenodo.org/records/7544099/files/IDMT-SMT-BASS-SINGLE-TRACKS.zip?download=1'
    [[ "$(/usr/bin/shasum -a 256 "$pending" | cut -d' ' -f1)" == fdc36effc0377aa065d6cb378bebd54a817e51f4d65c3531c54a1e8848400fcb ]] || { print -u2 'Dataset checksum mismatch.'; exit 1; }
    mv "$pending" "$archive"
    trap - EXIT
fi
print 'Comparing local models. This can take several minutes. No cloud requests or credits.'
"$python" -B -u tests/benchmark.py --idmt "$archive"
/usr/bin/open "$PWD/output/Benchmark"
