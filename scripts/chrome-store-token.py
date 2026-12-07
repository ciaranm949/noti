#!/usr/bin/env python3
"""One-time setup: sign in to Google and save a Chrome Web Store refresh token
as the repo secret CWS_REFRESH_TOKEN, so the Release workflow can upload.

Run it in your own terminal, signed in to the GitHub CLI (gh auth status). It
asks for the OAuth client ID and secret (Desktop app client), opens your
browser, catches the sign-in on localhost and hands the token straight to gh.
Nothing is printed or written to disk.
"""
import getpass
import http.server
import json
import subprocess
import sys
import urllib.parse
import urllib.request
import webbrowser

PORT = 8765
REPO = sys.argv[1] if len(sys.argv) > 1 else 'ciaranm949/noti'
REDIRECT = f'http://localhost:{PORT}'

client_id = input('OAuth client ID: ').strip()
client_secret = getpass.getpass('OAuth client secret (hidden): ').strip()

query = urllib.parse.urlencode({
    'response_type': 'code', 'client_id': client_id, 'redirect_uri': REDIRECT,
    'scope': 'https://www.googleapis.com/auth/chromewebstore', 'access_type': 'offline', 'prompt': 'consent',
})
received = {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        received.update(urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query))
        self.send_response(200)
        self.send_header('content-type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'Signed in. You can close this tab and go back to the terminal.')

    def log_message(self, *args):
        pass


server = http.server.HTTPServer(('127.0.0.1', PORT), Handler)
print('Opening your browser to sign in to Google...')
webbrowser.open(f'https://accounts.google.com/o/oauth2/auth?{query}')
while 'code' not in received and 'error' not in received:
    server.handle_request()
if 'error' in received:
    sys.exit(f"Google refused: {received['error'][0]}")

data = urllib.parse.urlencode({
    'client_id': client_id, 'client_secret': client_secret, 'code': received['code'][0],
    'grant_type': 'authorization_code', 'redirect_uri': REDIRECT,
}).encode()
with urllib.request.urlopen(urllib.request.Request('https://oauth2.googleapis.com/token', data)) as response:
    token = json.load(response).get('refresh_token')
if not token:
    sys.exit('Google gave no refresh token. Remove Noti from https://myaccount.google.com/permissions and run this again.')

subprocess.run(['gh', 'secret', 'set', 'CWS_REFRESH_TOKEN', '--repo', REPO], input=token.encode(), check=True)
print(f'Saved CWS_REFRESH_TOKEN in {REPO}.')
