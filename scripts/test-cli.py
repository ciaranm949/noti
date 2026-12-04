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
    assert len(stop) == 2 and '127.0.0.1:47821/hook/claude' in stop[1], stop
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
print('noti CLI connect and disconnect: ok')
