#!/usr/bin/env python3
"""Install the built Firefox add-on and exercise its Gmail reporting path."""

import argparse
import json
from pathlib import Path
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait


PAGE = """<!doctype html>
<html><head><title>(7) Noti Firefox smoke test</title></head>
<body><a href="#inbox" aria-label="Inbox 7 unread">Inbox</a></body></html>"""


class TestPage(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(PAGE)))
        self.end_headers()
        self.wfile.write(PAGE.encode())

    def log_message(self, _format, *_args):
        pass


def wait_for_file(path, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if path.exists():
            return
        time.sleep(0.1)
    raise RuntimeError(f'Timed out waiting for {path.name}')


def wait_for_state(path, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if path.exists():
            try:
                state = json.loads(path.read_text())
            except json.JSONDecodeError:
                time.sleep(0.1)
                continue
            gmail = state.get('gmail', {})
            if gmail.get('open') and gmail.get('count') == 7:
                return state
        time.sleep(0.1)
    raise RuntimeError('Firefox did not report the fixture Gmail count to Noti')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--extension', required=True, type=Path)
    parser.add_argument('--certificate', required=True, type=Path)
    parser.add_argument('--key', required=True, type=Path)
    args = parser.parse_args()
    for path in (args.extension, args.certificate, args.key):
        if not path.is_file():
            parser.error(f'file does not exist: {path}')
    with zipfile.ZipFile(args.extension) as package:
        version = json.loads(package.read('manifest.json'))['version']

    with tempfile.TemporaryDirectory(prefix='noti-firefox-test-') as temporary:
        temp = Path(temporary)
        state_path = temp / 'state.json'
        socket_path = temp / 'socket-connected'
        server = subprocess.Popen([
            'node', 'tools/firefox-test/server.mjs', str(state_path), str(socket_path),
        ], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        driver = None
        page = ThreadingHTTPServer(('127.0.0.1', 8443), TestPage)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args.certificate, args.key)
        page.socket = context.wrap_socket(page.socket, server_side=True)
        page_thread = threading.Thread(target=page.serve_forever, daemon=True)
        page_thread.start()

        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                if server.poll() is not None:
                    raise RuntimeError(f'Noti server failed: {server.stderr.read()}')
                try:
                    with socket.create_connection(('127.0.0.1', 47821), timeout=0.2):
                        break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError('Noti test server did not start')

            options = Options()
            options.add_argument('-headless')
            options.accept_insecure_certs = True
            options.page_load_strategy = 'eager'
            driver = webdriver.Firefox(options=options)
            driver.set_page_load_timeout(20)
            addon = temp / 'noti-firefox-extension.xpi'
            shutil.copyfile(args.extension, addon)
            addon_id = driver.install_addon(str(addon), temporary=True)
            if not addon_id:
                raise RuntimeError('Firefox did not install the Noti add-on')

            driver.get('https://mail.google.com:8443/')
            WebDriverWait(driver, 10).until(lambda browser: browser.title.startswith('(7)'))
            state = wait_for_state(state_path, 20)
            wait_for_file(socket_path, 10)
            if state.get('version') != version:
                raise RuntimeError(f"Unexpected extension version in report: {state.get('version')}")
            print('Firefox add-on installed, reported Gmail count 7, and connected to Noti.')
        finally:
            if driver is not None:
                driver.quit()
            page.shutdown()
            page.server_close()
            page_thread.join(timeout=2)
            server.send_signal(signal.SIGTERM)
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Firefox smoke test failed: {error}', file=sys.stderr)
        raise
