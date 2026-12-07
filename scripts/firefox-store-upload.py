#!/usr/bin/env python3
"""Sends the released Noti for Firefox to Mozilla Add-ons (a new version of the
listing, for review). Run by the Release workflow once a release is public,
with the tag in GITHUB_REF_NAME and the secrets AMO_JWT_ISSUER and
AMO_JWT_SECRET in the environment. Without them it does nothing, so forks and
a release before setup still work.

It uploads only when something in chrome-extension/ besides the version
number changed, because each upload is a review for Mozilla.
"""
import base64
import hashlib
import hmac
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

API = 'https://addons.mozilla.org/api/v5'
ADDON = 'noti@ciaranm949.github.io'


def jwt(issuer, secret):
    def part(data):
        return base64.urlsafe_b64encode(json.dumps(data, separators=(',', ':')).encode()).rstrip(b'=')
    now = int(time.time())
    head = part({'alg': 'HS256', 'typ': 'JWT'})
    body = part({'iss': issuer, 'jti': str(uuid.uuid4()), 'iat': now, 'exp': now + 120})
    sig = hmac.new(secret.encode(), head + b'.' + body, hashlib.sha256).digest()
    return (head + b'.' + body + b'.' + base64.urlsafe_b64encode(sig).rstrip(b'=')).decode()


def request(method, path, issuer, secret, body=None, content_type=None):
    req = urllib.request.Request(f'{API}{path}', data=body, method=method)
    req.add_header('Authorization', f'JWT {jwt(issuer, secret)}')
    if content_type:
        req.add_header('Content-Type', content_type)
    try:
        with urllib.request.urlopen(req, timeout=120) as response:
            return json.load(response)
    except urllib.error.HTTPError as e:
        sys.exit(f'Mozilla answered {e.code} for {method} {path}: {e.read().decode(errors="replace")[:600]}')


def git(*args):
    return subprocess.run(['git', *args], capture_output=True, text=True, check=True).stdout


def extension_changed(tag):
    tags = [t for t in git('tag', '--list', 'v*', '--sort=-v:refname').split() if t != tag]
    if not tags:
        return True
    previous = tags[0]
    if git('diff', '--stat', previous, tag, '--', 'chrome-extension', ':!chrome-extension/manifest.json').strip():
        return True
    manifest = git('diff', '-U0', previous, tag, '--', 'chrome-extension/manifest.json')
    return any(line[:2] in ('+ ', '- ') and '"version"' not in line for line in manifest.splitlines())


def main():
    issuer = os.environ.get('AMO_JWT_ISSUER')
    secret = os.environ.get('AMO_JWT_SECRET')
    if not issuer or not secret:
        print('No Mozilla Add-ons secrets are set, so nothing was uploaded.')
        return
    tag = os.environ['GITHUB_REF_NAME']
    if not extension_changed(tag):
        print('Noti for Firefox did not change since the last release, so nothing was uploaded.')
        return

    folder = tempfile.mkdtemp()
    subprocess.run(['gh', 'release', 'download', tag, '--pattern', 'noti-firefox-extension.zip', '--dir', folder], check=True)
    package = open(os.path.join(folder, 'noti-firefox-extension.zip'), 'rb').read()

    boundary = uuid.uuid4().hex
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="channel"\r\n\r\nlisted\r\n'.encode(),
        f'--{boundary}\r\nContent-Disposition: form-data; name="upload"; filename="noti-firefox-extension.zip"\r\n'
        'Content-Type: application/zip\r\n\r\n'.encode() + package + b'\r\n',
        f'--{boundary}--\r\n'.encode(),
    ]
    upload = request('POST', '/addons/upload/', issuer, secret, b''.join(parts), f'multipart/form-data; boundary={boundary}')
    for _ in range(60):
        if upload.get('processed'):
            break
        time.sleep(5)
        upload = request('GET', f"/addons/upload/{upload['uuid']}/", issuer, secret)
    if not upload.get('valid'):
        sys.exit(f"Mozilla rejected the upload: {json.dumps(upload.get('validation', upload))[:1500]}")

    version = request('POST', f'/addons/addon/{urllib.request.quote(ADDON)}/versions/', issuer, secret,
                      json.dumps({'upload': upload['uuid']}).encode(), 'application/json')
    print(f"Submitted Noti for Firefox {version.get('version')} for review.")


main()
