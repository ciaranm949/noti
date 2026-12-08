#!/usr/bin/env bash
# Builds the GNOME Shell, Chrome and Firefox extension packages into dist/, each a separate zip.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
uuid="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["uuid"])' "$root/gnome-extension/metadata.json")"
dist="$root/dist"
stage="$(mktemp -d)"
trap 'rm -rf "${stage:?}"' EXIT

rm -rf "${dist:?}"
mkdir -p "$dist"

cp -r "$root/gnome-extension/." "$stage/"
rm -f "$stage/schemas/gschemas.compiled"
# Only install.sh uses this, from the repository; the extension never runs it.
rm -f "$stage/chrome-policy.sh"
find "$stage" -name __pycache__ -type d -prune -exec rm -rf {} +
find "$stage" -name '*.pyc' -delete
python3 "$root/scripts/inline-core.py" "$root" "$stage/widget.js"
python3 "$root/scripts/inline-core.py" "$root" "$stage/prefs.js"
glib-compile-schemas --strict "$stage/schemas"

(cd "$stage" && zip -qr "$dist/$uuid.shell-extension.zip" .)
(cd "$root/chrome-extension" && zip -qr "$dist/noti-chrome-extension.zip" .)

# Firefox shares the Chrome scripts and permissions but uses a background page.
python3 - "$root/chrome-extension" "$dist/noti-firefox-extension.zip" <<'FIREFOX'
import json
import pathlib
import sys
import zipfile

source = pathlib.Path(sys.argv[1])
manifest = json.loads((source / 'manifest.json').read_text())
manifest['name'] = 'Noti for Firefox'
manifest['incognito'] = 'not_allowed'
manifest['background'] = {'scripts': [manifest['background']['service_worker']]}
# Firefox match patterns cannot name a port. The scripts still use Noti's port.
manifest['host_permissions'] = [
    'http://127.0.0.1/*' if host.startswith('http://127.0.0.1:') else host
    for host in manifest['host_permissions']
]
# Keep the connection on loopback without Firefox's default HTTPS upgrade.
manifest['content_security_policy'] = {
    'extension_pages': "script-src 'self'; object-src 'none'; connect-src http://127.0.0.1:47821 ws://127.0.0.1:47821",
}
manifest['browser_specific_settings'] = {
    'gecko': {
        'id': 'noti@ciaranm949.github.io',
        'strict_min_version': '140.0',
        'data_collection_permissions': {
            'required': ['browsingActivity', 'websiteContent', 'personallyIdentifyingInfo', 'personalCommunications'],
        },
    },
}

with zipfile.ZipFile(sys.argv[2], 'w', compression=zipfile.ZIP_DEFLATED) as package:
    package.writestr('manifest.json', json.dumps(manifest, indent=2) + '\n')
    for file in sorted(source.rglob('*')):
        if file.is_file() and file != source / 'manifest.json':
            package.write(file, file.relative_to(source))
FIREFOX

echo "Built:"
ls -1 "$dist"
