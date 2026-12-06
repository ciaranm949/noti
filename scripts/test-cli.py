#!/usr/bin/env python3
"""Checks noti connect and disconnect in a throwaway home folder: existing
hooks and settings are kept, Noti's hooks are added once and removed cleanly."""
import json
import os
import pathlib
import subprocess
import sys
import tempfile

cli = pathlib.Path(__file__).resolve().parent.parent / 'gnome-extension' / 'noti-cli.py'
with tempfile.TemporaryDirectory() as home:
    home = pathlib.Path(home)
    (home / '.claude').mkdir()
    (home / '.codex').mkdir()
    claude = {'model': 'x', 'hooks': {'Stop': [{'hooks': [{'type': 'command', 'command': 'mine'}]}]}}
    (home / '.claude' / 'settings.json').write_text(json.dumps(claude))
    (home / '.codex' / 'hooks.json').write_text(json.dumps({'hooks': {'PreToolUse': [{'matcher': 'Bash', 'hooks': [{'type': 'command', 'command': 'probity'}]}]}}))
    (home / '.codex' / 'config.toml').write_text('model = "x"\n\n[features]\nmemories = true\n\n[other]\na = 1\n')
    env = {**os.environ, 'HOME': str(home)}

    def noti(*args):
        subprocess.run([sys.executable, str(cli), *args], env=env, check=True, capture_output=True)

    for _ in range(2):
        noti('connect', 'claude')
        noti('connect', 'codex')
    settings = json.loads((home / '.claude' / 'settings.json').read_text())
    assert settings['model'] == 'x'
    assert settings['hooks']['Stop'][0]['hooks'][0]['command'] == 'mine'
    stop = [h['hooks'][0]['command'] for h in settings['hooks']['Stop']]
    # Without curl (as in a bare container) the hook runs noti-cli.py instead.
    assert len(stop) == 2 and ('127.0.0.1:47821/hook/claude' in stop[1] or 'noti-cli.py hook claude' in stop[1]), stop
    assert len(settings['hooks']['UserPromptSubmit']) == 1
    codex = json.loads((home / '.codex' / 'hooks.json').read_text())
    assert codex['hooks']['PreToolUse'][0]['hooks'][0]['command'] == 'probity'
    assert len(codex['hooks']['PreToolUse']) == 2
    toml = (home / '.codex' / 'config.toml').read_text()
    assert '[features]\nmemories = true\nhooks = true\n' in toml, toml
    assert toml.count('hooks = true') == 1
    assert (home / '.claude' / 'settings.json.noti-backup').exists()

    noti('disconnect', 'claude')
    noti('disconnect', 'codex')
    settings = json.loads((home / '.claude' / 'settings.json').read_text())
    assert settings == claude, settings
    codex = json.loads((home / '.codex' / 'hooks.json').read_text())
    assert len(codex['hooks']['PreToolUse']) == 1 and 'UserPromptSubmit' not in codex['hooks']

# The terminal hook goes into the shell's startup file and comes out again.
with tempfile.TemporaryDirectory() as home:
    home = pathlib.Path(home)
    rc = home / '.zshrc'
    rc.write_text('export A=1\n')
    env = {**os.environ, 'HOME': str(home), 'SHELL': '/bin/zsh', 'ZDOTDIR': ''}

    def setup(*args):
        return subprocess.run([sys.executable, str(cli), 'setup', *args], env=env, check=True, capture_output=True, text=True).stdout

    assert json.loads(setup('status'))['shell']['installed'] is False
    setup('shell')
    setup('shell')
    text = rc.read_text()
    assert text.count('noti shell hook >>>') == 1 and 'export A=1\n' in text, text
    assert json.loads(setup('status'))['shell']['installed'] is True
    setup('no-shell')
    assert rc.read_text() == 'export A=1\n', repr(rc.read_text())

# The tricky inputs below use the JS code (core/) as the reference behaviour.
root = pathlib.Path(__file__).resolve().parent.parent


def js(code, *args):
    """Runs a snippet of JS against core/ and returns what it prints."""
    script = f"import * as h from '{root}/core/hooks.js'; import * as s from '{root}/core/shellsetup.js'; const a = JSON.parse(process.argv[1]);\n{code}"
    out = subprocess.run(['node', '--input-type=module', '-e', script, json.dumps(list(args))],
                         check=True, capture_output=True, text=True)
    return json.loads(out.stdout)


def run_cli(home, *args, extra_env=None, check=True):
    env = {**os.environ, 'HOME': str(home), 'SHELL': '/bin/zsh', 'ZDOTDIR': '', **(extra_env or {})}
    return subprocess.run([sys.executable, str(cli), *args], env=env, check=check, capture_output=True, text=True)


# Codex config.toml shapes: the same bytes as withCodexHooksFeature, never a second [features].
toml_cases = [
    '[features]  # comment\nmemories = true\n',
    '[ features ]\nmemories = true\n',
    'features.hooks = false\n',
    'features.memories = true\n',
    'features = { memories = true }\n',
    'features = { hooks = true }\n',
    '[features]\nhooks = false\n',
    '[features]\r\nmemories = true\r\n\r\n[other]\r\na = 1\r\n',
    'model = "x"\n',
    '',
]
for case in toml_cases:
    with tempfile.TemporaryDirectory() as home:
        home = pathlib.Path(home)
        (home / '.codex').mkdir()
        (home / '.codex' / 'config.toml').write_text(case, newline='')
        result = run_cli(home, 'connect', 'codex')
        got = (home / '.codex' / 'config.toml').read_bytes().decode()
        want = js("console.log(JSON.stringify(h.withCodexHooksFeature(a[0])));", case)
        assert got == want, (case, got, want)
        assert len(__import__('re').findall(r'^\[[ \t]*features[ \t]*\]', got, __import__('re').M)) <= 1, got
        if not js("console.log(JSON.stringify(h.codexHooksOn(a[0])));", got):
            assert 'hooks = true" to the features' in result.stdout, (case, result.stdout)

# A symlinked hooks file is written through and stays a link.
with tempfile.TemporaryDirectory() as home:
    home = pathlib.Path(home)
    (home / '.claude').mkdir()
    (home / 'dotfiles').mkdir()
    real = home / 'dotfiles' / 'settings.json'
    real.write_text(json.dumps({'model': 'x'}))
    link = home / '.claude' / 'settings.json'
    link.symlink_to(real)
    run_cli(home, 'connect', 'claude')
    assert link.is_symlink(), 'link was replaced'
    assert 'hooks' in json.loads(real.read_text()) and json.loads(real.read_text())['model'] == 'x'
    run_cli(home, 'disconnect', 'claude')
    assert link.is_symlink() and json.loads(real.read_text()) == {'model': 'x'}

# setup run goes on past a malformed file, reports it, and does the other steps.
with tempfile.TemporaryDirectory() as home:
    home = pathlib.Path(home)
    (home / '.claude').mkdir()
    (home / '.codex').mkdir()
    (home / '.claude' / 'settings.json').write_text('[1]')
    (home / '.zshrc').write_text('export A=1\n')
    out = run_cli(home, 'setup', 'run', check=False, extra_env={'PATH': '/usr/bin:/bin'})
    assert out.returncode == 1 and 'connect claude' in out.stderr, (out.returncode, out.stderr)
    done = json.loads(out.stdout)
    assert 'connected codex' in done and 'added the terminal hook' in done and 'connected claude' not in done, done
    assert (home / '.claude' / 'settings.json').read_text() == '[1]'
    assert 'noti shell hook >>>' in (home / '.zshrc').read_text()
    # Truly malformed JSON too.
    (home / '.claude' / 'settings.json').write_text('{oops')
    out = run_cli(home, 'setup', 'run', check=False)
    assert out.returncode == 1 and out.stdout.strip() == '[]' or 'connect claude' in out.stderr, out

# The shell block is the one core/shellsetup.js writes, and orphan markers are handled the same way.
shell_cases = {
    'plain': 'export A=1\n',
    'orphan start': '# >>> noti shell hook >>>\nexport A=1\n',
    'orphan start before block': '# >>> noti shell hook >>>\nx\n# >>> noti shell hook >>>\nline\n# <<< noti shell hook <<<\ny\n',
    'end before start': '# <<< noti shell hook <<<\nexport A=1\n# >>> noti shell hook >>>\n',
    'empty': '',
}
for shell in ('zsh', 'bash', 'fish'):
    for name, text in shell_cases.items():
        with tempfile.TemporaryDirectory() as home:
            home = pathlib.Path(home)
            plan = {'zsh': home / '.zshrc', 'bash': home / ('.bash_profile' if sys.platform == 'darwin' else '.bashrc'), 'fish': home / '.config' / 'fish' / 'conf.d' / 'noti.fish'}[shell]
            plan.parent.mkdir(parents=True, exist_ok=True)
            plan.write_text(text)
            extra = {'SHELL': f'/bin/{shell}'}
            run_cli(home, 'setup', 'shell', extra_env=extra)
            installed = plan.read_text()
            want = js("console.log(JSON.stringify(s.withBlock(a[0], a[1])));", text, shell)
            assert installed == want, (shell, name, installed, want)
            assert '2>/dev/null' in installed or name == 'orphan start before block'
            run_cli(home, 'setup', 'no-shell', extra_env=extra)
            want = js("console.log(JSON.stringify(s.withoutBlock(a[0])));", installed)
            assert plan.read_text() == want, (shell, name, plan.read_text(), want)

# noti run keeps its options, and a title may start with a dash.
import http.server
import threading

posted = []
sent_headers = []


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        sent_headers.append(dict(self.headers))
        posted.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{}')

    def log_message(self, *_):
        pass


import importlib.util

server = http.server.HTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
spec = importlib.util.spec_from_file_location('noti_cli', cli)
noti_cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(noti_cli)
noti_cli.BASE = f'http://127.0.0.1:{server.server_address[1]}'


def main_with(*args):
    saved = sys.argv
    sys.argv = ['noti', *args]
    try:
        return noti_cli.main()
    finally:
        sys.argv = saved


assert main_with('run', 'j1', '--title', 'T', '--detail', 'D', '--url', 'http://u', '--', 'sh', '-c', 'exit 0') == 0
assert [(p['status'], p['title'], p['detail'], p['url']) for p in posted] == \
    [('working', 'T', 'D', 'http://u'), ('done', 'T', 'D', 'http://u')], posted
posted.clear()
assert main_with('run', 'j2', '--title', '-x --flag', '--', 'sh', '-c', 'exit 3') == 3
assert posted[0]['title'] == '-x --flag' and posted[1]['status'] == 'failed', posted
posted.clear()
assert main_with('set', 'j3', '--title', '-x', '--detail', '-d') == 0
assert posted[0]['title'] == '-x' and posted[0]['detail'] == '-d', posted
# The hook sends the terminal of every multiplexer, and a hook that runs this
# file (no curl) counts as connected.
import io

posted.clear()
sent_headers.clear()
terminal = {'HERDR_PANE_ID': '', 'HC_TERMINAL_ID': 't9', 'ORCA_TERMINAL_HANDLE': 'term_1',
            'AGENTDECK_INSTANCE_ID': 'ad-1', 'CMUX_SURFACE_ID': 'surf-1', 'REX_BLOCK': 'blk-1'}
saved_env = {k: os.environ.get(k) for k in terminal}
os.environ.update(terminal)
saved_stdin = sys.stdin
sys.stdin = io.StringIO('{"session_id": "a", "hook_event_name": "Stop"}')
try:
    assert main_with('hook', 'claude') == 0
finally:
    sys.stdin = saved_stdin
    for k, v in saved_env.items():
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v
got = {k.lower(): v for k, v in sent_headers[0].items()}
assert (got['x-hc-terminal'], got['x-orca-terminal'], got['x-agentdeck-instance'], got['x-cmux-surface'], got['x-rex-block']) == \
    ('t9', 'term_1', 'ad-1', 'surf-1', 'blk-1'), got
command = noti_cli.hook_command('claude')
if 'curl' in command:
    for name in ('ORCA_TERMINAL_HANDLE', 'AGENTDECK_INSTANCE_ID', 'CMUX_SURFACE_ID', 'REX_BLOCK', 'HC_TERMINAL_ID'):
        assert f'${name}' in command, name
with tempfile.TemporaryDirectory() as home:
    saved_home = os.environ['HOME']
    os.environ['HOME'] = home
    try:
        (pathlib.Path(home) / '.claude').mkdir()
        (pathlib.Path(home) / '.claude' / 'settings.json').write_text(json.dumps({'hooks': {'Stop': [{'hooks': [
            {'type': 'command', 'command': 'python3 /x/noti-cli.py hook claude  >/dev/null 2>&1 || true'}]}]}}))
        assert noti_cli.hooks_connected('claude') is True
        assert noti_cli.hooks_connected('codex') is False
    finally:
        os.environ['HOME'] = saved_home
server.shutdown()
print('noti CLI connect and disconnect: ok')
