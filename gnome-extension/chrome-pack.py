#!/usr/bin/env python3
"""Packs the bundled Chrome extension into a signed CRX3 file for Chrome to
install through Noti's Chrome policy.

    chrome-pack.py SOURCE_DIR OUTPUT_DIR

The signing key is created on first use and kept in OUTPUT_DIR. It fixes the
extension's ID on this computer and never leaves it. OUTPUT_DIR then holds:

    noti.crx       the signed package
    updates.xml    the update manifest Chrome reads from the widget
    extension-id   the extension ID for the Chrome policy

Nothing is rebuilt when the package already matches the source version.
Uses only the Python standard library and the openssl command.
"""
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

UPDATE_URL = 'http://127.0.0.1:47821/chrome/updates.xml'
CRX_URL = 'http://127.0.0.1:47821/chrome/noti.crx'


def openssl(*args, data=None):
    return subprocess.run(['openssl', *args], input=data, capture_output=True, check=True).stdout


def varint(n):
    out = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def field(number, payload):
    """A length delimited protobuf field."""
    return varint((number << 3) | 2) + varint(len(payload)) + payload


def extension_id(crx_id):
    # Chrome writes the 16 byte ID as hex using the letters a to p.
    return ''.join('abcdefghijklmnop'[int(c, 16)] for c in crx_id.hex())


def zip_source(source, manifest):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(source.rglob('*')):
            if path.is_file() and path.name != 'manifest.json':
                archive.write(path, path.relative_to(source).as_posix())
        archive.writestr('manifest.json', json.dumps(manifest, indent=2))
    return buffer.getvalue()


def main():
    source, output = Path(sys.argv[1]), Path(sys.argv[2])
    manifest = json.loads((source / 'manifest.json').read_text())
    version = manifest['version']
    output.mkdir(parents=True, exist_ok=True)
    os.chmod(output, 0o700)

    key = output / 'key.pem'
    if not key.exists():
        pem = openssl('genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048')
        key.touch(mode=0o600)
        key.write_bytes(pem)
    public_key = openssl('pkey', '-in', str(key), '-pubout', '-outform', 'DER')
    crx_id = hashlib.sha256(public_key).digest()[:16]
    ext_id = extension_id(crx_id)

    stamp = output / 'version'
    if stamp.exists() and stamp.read_text().strip() == f'{version} {ext_id}' and (output / 'noti.crx').exists():
        print(ext_id)
        return

    # Chrome checks this URL for updates to an extension it installed by policy.
    manifest['update_url'] = UPDATE_URL
    archive = zip_source(source, manifest)

    signed_data = field(1, crx_id)
    message = b'CRX3 SignedData\x00' + struct.pack('<I', len(signed_data)) + signed_data + archive
    signature = openssl('dgst', '-sha256', '-sign', str(key), data=message)
    header = field(2, field(1, public_key) + field(2, signature)) + field(10000, signed_data)
    crx = b'Cr24' + struct.pack('<II', 3, len(header)) + header + archive

    (output / 'noti.crx').write_bytes(crx)
    (output / 'updates.xml').write_text(
        "<?xml version='1.0' encoding='UTF-8'?>\n"
        "<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>\n"
        f"  <app appid='{ext_id}'>\n"
        f"    <updatecheck codebase='{CRX_URL}' version='{version}' />\n"
        "  </app>\n"
        "</gupdate>\n")
    (output / 'extension-id').write_text(ext_id + '\n')
    stamp.write_text(f'{version} {ext_id}\n')
    print(ext_id)


if __name__ == '__main__':
    main()
