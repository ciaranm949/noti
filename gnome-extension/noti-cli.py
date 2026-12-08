#!/usr/bin/env python3
"""noti: report jobs to the Noti widget, and connect coding agents.

  noti set ID [--title T] [--status S] [--detail D] [--url U] [--ttl SECONDS]
  noti run [ID] [--title T] -- COMMAND [ARGS...]   (any command, shown in Jobs while it runs)
  noti clear ID
  noti clear --finished   (clears every done and failed job)
  noti list
  noti connect claude|codex|gemini|copilot|cursor|opencode|grok
  noti disconnect claude|codex|gemini|copilot|cursor|opencode|grok
  noti setup [status|run|no-shell|github]   (run connects the installed agents; no-shell removes the old terminal hook)
  noti hook APP [EVENT]           (used by the hooks; reads the event on stdin)

Statuses: working, waiting, done, failed, idle. A done or failed job shows
in Noti until you click it, and clears itself after a day.
"""
import argparse
import json
import os
import pathlib
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

PORT = 47821
BASE = f'http://127.0.0.1:{PORT}'
HOOK_MARK = f'127.0.0.1:{PORT}/hook/'

# The hook events each app sends to Noti. Keep in step with core/hooks.js.
CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
                 'Notification', 'Stop', 'StopFailure', 'SessionEnd']
HOOK_EVENTS = {
    'claude': CLAUDE_EVENTS,
    'codex': ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
              'Stop', 'Interrupt'],
    'gemini': ['SessionStart', 'BeforeAgent', 'BeforeTool', 'AfterTool', 'AfterAgent', 'Notification', 'SessionEnd'],
    'grok': ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'],
    'cursor': ['sessionStart', 'beforeSubmitPrompt', 'postToolUse', 'stop', 'sessionEnd'],
    'copilot': ['sessionStart', 'userPromptSubmitted', 'preToolUse', 'postToolUse', 'permissionRequest', 'agentStop', 'sessionEnd'],
    'opencode': [],
}

# Where each app keeps its folder and hooks, under the home folder, and how
# Noti writes them. own: the file is Noti's alone. Keep in step with HOOK_APPS
# in core/hooks.js.
HOOK_APPS = {
    'claude': {'name': 'Claude Code', 'dir': ('.claude',), 'file': ('.claude', 'settings.json'), 'style': 'groups'},
    'codex': {'name': 'Codex', 'dir': ('.codex',), 'file': ('.codex', 'hooks.json'), 'style': 'groups'},
    'gemini': {'name': 'Gemini CLI', 'dir': ('.gemini',), 'file': ('.gemini', 'settings.json'), 'style': 'groups'},
    'grok': {'name': 'Grok', 'dir': ('.grok',), 'file': ('.grok', 'hooks', 'noti.json'), 'style': 'groups', 'own': True},
    'cursor': {'name': 'Cursor', 'dir': ('.cursor',), 'file': ('.cursor', 'hooks.json'), 'style': 'flat'},
    'copilot': {'name': 'Copilot CLI', 'dir': ('.copilot',), 'file': ('.copilot', 'hooks', 'noti.json'), 'style': 'copilot', 'own': True},
    'opencode': {'name': 'opencode', 'dir': ('.config', 'opencode'), 'file': ('.config', 'opencode', 'plugins', 'noti.js'),
                 'style': 'plugin', 'own': True},
}

OPENCODE_PLUGIN = """// Reports opencode sessions to Noti. Written by Noti; "noti disconnect opencode" removes it.
export const NotiPlugin = async ({directory}) => {
    const send = (sessionId, event) => {
        if (!sessionId || !event)
            return;
        fetch('http://%(mark)sopencode', {
            method: 'POST',
            headers: {
                'X-Noti': '1',
                'Content-Type': 'application/json',
                'X-Herdr-Pane': process.env.HERDR_PANE_ID ?? '',
                'X-Herdr-Socket': process.env.HERDR_SOCKET_PATH ?? '',
                'X-Hc-Terminal': process.env.HC_TERMINAL_ID ?? '',
                'X-Orca-Terminal': process.env.ORCA_TERMINAL_HANDLE ?? '',
                'X-Agentdeck-Instance': process.env.AGENTDECK_INSTANCE_ID ?? '',
                'X-Cmux-Surface': process.env.CMUX_SURFACE_ID ?? '',
                'X-Rex-Block': process.env.REX_BLOCK ?? '',
            },
            body: JSON.stringify({session_id: sessionId, cwd: directory, hook_event_name: event}),
            signal: AbortSignal.timeout(2000),
        }).catch(() => {});
    };
    return {
        event: async ({event}) => {
            const p = event.properties ?? {};
            const id = p.sessionID ?? p.info?.id;
            if (event.type === 'session.created')
                send(id, 'SessionStart');
            else if (event.type === 'session.status')
                send(id, p.status?.type === 'idle' ? 'Stop' : 'UserPromptSubmit');
            else if (event.type === 'session.idle' || event.type === 'session.error')
                send(id, 'Stop');
            else if (event.type === 'permission.asked' || event.type === 'permission.updated')
                send(id, 'PermissionRequest');
            else if (event.type === 'permission.replied')
                send(id, 'UserPromptSubmit');
            else if (event.type === 'session.deleted')
                send(id, 'SessionEnd');
        },
    };
};
""" % {'mark': HOOK_MARK}


def hook_file(app):
    return pathlib.Path.home().joinpath(*HOOK_APPS[app]['file'])


def request(method, path, body=None, timeout=3, headers=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(f'{BASE}{path}', data=data, method=method,
                                 headers={'X-Noti': '1', 'Content-Type': 'application/json', **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        text = response.read().decode() or 'null'
        return json.loads(text)


def send_job(job):
    try:
        request('POST', '/jobs', job)
        return True
    except urllib.error.HTTPError as e:
        try:
            message = json.loads(e.read().decode()).get('error', str(e))
        except ValueError:
            message = str(e)
        print(f'noti: {message}', file=sys.stderr)
    except (urllib.error.URLError, OSError):
        print('noti: Noti is not running', file=sys.stderr)
    return False


def hook_command(app, event=''):
    """The shell command a hook runs: post the event, never fail the agent.
    event goes in the URL for agents whose payload does not name it (Copilot CLI)."""
    target = f'{app}/{event}' if event else app
    curl = shutil.which('curl')
    if curl:
        # The terminal the agent runs in (herdr, Orca, agent-deck, cmux, Rex),
        # so a session open in one is shown once, in the Agents row.
        post = (f"curl -s -m 2 -H 'X-Noti: 1' -H 'Content-Type: application/json' "
                f'-H "X-Herdr-Pane: $HERDR_PANE_ID" -H "X-Herdr-Socket: $HERDR_SOCKET_PATH" '
                f'-H "X-Hc-Terminal: $HC_TERMINAL_ID" -H "X-Orca-Terminal: $ORCA_TERMINAL_HANDLE" '
                f'-H "X-Agentdeck-Instance: $AGENTDECK_INSTANCE_ID" -H "X-Cmux-Surface: $CMUX_SURFACE_ID" '
                f'-H "X-Rex-Block: $REX_BLOCK" '
                f"--data-binary @- http://{HOOK_MARK}{target} >/dev/null 2>&1 || true")
    else:
        # The folder is quoted on its own, so a path with a space works and the
        # command still holds "noti-cli.py hook", which marks it as Noti's.
        script = pathlib.Path(__file__).resolve()
        post = f"python3 {shlex.quote(str(script.parent) + '/')}{shlex.quote(script.name)} hook {app} {event} >/dev/null 2>&1 || true"
    # Cursor reads a JSON answer from the hook, so it gets an empty one.
    return f"{post}; echo '{{}}'" if app == 'cursor' else post


def is_noti(entry):
    return any(HOOK_MARK in str(h.get('command', '')) or 'noti-cli.py hook' in str(h.get('command', ''))
               for h in (entry.get('hooks') or []) if isinstance(h, dict))


def without_noti_hooks(entry):
    """The hook group without Noti's commands, or None when nothing else is left in it."""
    # A flat entry, as Cursor writes them, holds the command itself.
    if isinstance(entry, dict) and isinstance(entry.get('command'), str):
        return None if HOOK_MARK in entry['command'] or 'noti-cli.py hook' in entry['command'] else entry
    if not isinstance(entry, dict) or not isinstance(entry.get('hooks'), list):
        return entry
    rest = [h for h in entry['hooks'] if not (isinstance(h, dict) and (
        HOOK_MARK in str(h.get('command', '')) or 'noti-cli.py hook' in str(h.get('command', ''))))]
    return {**entry, 'hooks': rest} if rest else None


def write_json(path, data):
    """Writes atomically, keeping one backup of the file as it was before Noti changed it."""
    backup = path.with_name(path.name + '.noti-backup')
    if path.exists() and not backup.exists():
        shutil.copy2(path, backup)
    path.parent.mkdir(parents=True, exist_ok=True)
    # A symlinked file, such as one in a dotfiles repository, is written through.
    target = pathlib.Path(os.path.realpath(path)) if path.exists() else path
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=target.name + '.')
    with os.fdopen(fd, 'w') as f:
        json.dump(data, f, indent=2)
        f.write('\n')
    # Keep an existing file's permissions; a new file is 0644 like the desktop app's.
    os.chmod(tmp, target.stat().st_mode & 0o777 if target.exists() else 0o644)
    os.replace(tmp, target)


def hook_entry(app, event):
    """The hook entry for one event, in the app's format."""
    style = HOOK_APPS[app]['style']
    command = hook_command(app, event if style == 'copilot' else '')
    if style == 'flat':
        return {'command': command, 'timeout': 5}
    if style == 'copilot':
        return {'type': 'command', 'bash': command, 'powershell': command, 'timeoutSec': 5}
    # Gemini CLI wants a matcher and a timeout in milliseconds.
    if app == 'gemini':
        return {'matcher': '*', 'hooks': [{'type': 'command', 'command': command, 'timeout': 5000}]}
    return {'hooks': [{'type': 'command', 'command': command, 'timeout': 5}]}


def hooks_data(data, app, connect):
    """The settings with Noti's hooks removed, and added again when connecting."""
    hooks = data.setdefault('hooks', {})
    for event in list(hooks):
        hooks[event] = [g for g in (without_noti_hooks(e) for e in hooks[event]) if g is not None]
        if not hooks[event]:
            del hooks[event]
    if connect:
        for event in HOOK_EVENTS[app]:
            hooks.setdefault(event, []).append(hook_entry(app, event))
        if HOOK_APPS[app]['style'] in ('flat', 'copilot'):
            data['version'] = 1
    if not hooks:
        del data['hooks']
    return data


def set_hooks(app, connect):
    spec = HOOK_APPS[app]
    path = hook_file(app)
    folder = pathlib.Path.home().joinpath(*spec['dir'])
    if not folder.is_dir():
        sys.exit(f"noti: {folder} not found; is {spec['name']} installed?")
    if spec.get('own'):
        # The file is Noti's alone: written on connect, deleted on disconnect.
        if connect:
            path.parent.mkdir(parents=True, exist_ok=True)
            if spec['style'] == 'plugin':
                path.write_text(OPENCODE_PLUGIN)
            else:
                path.write_text(json.dumps(hooks_data({}, app, True), indent=2) + '\n')
        elif path.exists():
            path.unlink()
        return
    try:
        data = json.loads(path.read_text()) if path.exists() and path.read_text().strip() else {}
    except ValueError as e:
        sys.exit(f'noti: {path} is not valid JSON ({e}); fix it by hand first')
    if not isinstance(data, dict) or not isinstance(data.get('hooks', {}), dict) or \
            not all(isinstance(v, list) for v in data.get('hooks', {}).values()):
        sys.exit(f'noti: {path} does not look like {app} settings; fix it by hand first')
    write_json(path, hooks_data(data, app, connect))
    if not connect:
        # The backup is a stale copy of a file that may hold secrets.
        path.with_name(path.name + '.noti-backup').unlink(missing_ok=True)
    if app == 'codex':
        if connect:
            enable_codex_hooks()
        else:
            disable_codex_hooks()


# Also written ["features"], 'features' or indented; the table ends at the next header, indented or not.
FEATURES_HEADER = r'^[ \t]*\[[ \t]*(?:features|"features"|\'features\')[ \t]*\]'
FEATURES_TABLE = FEATURES_HEADER + r'[ \t]*(?:#[^\n]*)?\r?$(.*?)(?=^[ \t]*\[\[?[^\]\n=]*\]\]?[ \t]*(?:#[^\n]*)?\r?$|\Z)'


def codex_features_inline(text):
    """True when features is written dotted (features.hooks = ...) or inline (features = {...})."""
    return bool(re.search(r'^\s*features\s*[.=]', text, re.M)) and not re.search(FEATURES_HEADER, text, re.M)


def codex_hooks_on(text):
    """Whether config.toml turns the hooks feature on, in any of the three forms."""
    if codex_features_inline(text):
        return bool(re.search(r'^\s*features\.hooks\s*=\s*true\b', text, re.M) or
                    re.search(r'^\s*features\s*=\s*\{[^}\n]*\bhooks\s*=\s*true\b', text, re.M))
    section = re.search(FEATURES_TABLE, text, re.M | re.S)
    return bool(section) and bool(re.search(r'^\s*hooks\s*=\s*true\b', section.group(1), re.M))


def with_codex_hooks_feature(text):
    """Same as withCodexHooksFeature in core/hooks.js."""
    if codex_features_inline(text):
        # Only features.hooks = false is changed; a second features table would make the file invalid.
        return re.sub(r'^(\s*features\.hooks\s*=\s*)false\b', r'\g<1>true', text, count=1, flags=re.M)
    section = re.search(FEATURES_TABLE, text, re.M | re.S)
    if section and re.search(r'^\s*hooks\s*=\s*true\b', section.group(1), re.M):
        return text
    if section and re.search(r'^\s*hooks\s*=', section.group(1), re.M):
        body = re.sub(r'^(\s*)hooks\s*=.*$', r'\g<1>hooks = true', section.group(1), count=1, flags=re.M)
        return text[:section.start(1)] + body + text[section.end(1):]
    if section:
        end = section.end(0)
        rest = text[end:].lstrip('\n')
        return text[:end].rstrip('\n') + '\nhooks = true\n' + ('\n' if rest else '') + rest
    return text.rstrip('\n') + ('\n\n' if text else '') + '[features]\nhooks = true\n'


def without_codex_hooks_feature(text):
    """Turns the hooks feature off again, undoing with_codex_hooks_feature. A
    [features] table left with nothing in it is removed, as Noti adds it whole."""
    if codex_features_inline(text):
        return re.sub(r'^(\s*features\.hooks\s*=\s*)true\b', r'\g<1>false', text, count=1, flags=re.M)
    section = re.search(FEATURES_TABLE, text, re.M | re.S)
    if not section:
        return text
    body = re.sub(r'^[ \t]*hooks[ \t]*=[ \t]*true\b[^\n]*\n?', '', section.group(1), count=1, flags=re.M)
    if body.strip():
        return text[:section.start(1)] + body + text[section.end(1):]
    head = text[:section.start(0)].rstrip('\n')
    tail = text[section.end(0):].lstrip('\n')
    if not tail:
        return head + '\n' if head else ''
    return (head + '\n\n' if head else '') + tail


def codex_config():
    return pathlib.Path.home() / '.codex' / 'config.toml'


def codex_added_mark():
    """Present while the hooks feature in config.toml is on because Noti turned it on."""
    return config_path().with_name('codex-hooks-added')


def read_codex_config():
    config = codex_config()
    if not config.exists():
        return ''
    # newline='' keeps a CRLF file as it is.
    with open(config, newline='') as f:
        return f.read()


def enable_codex_hooks():
    """Codex runs hooks only with the hooks feature on in config.toml."""
    config = codex_config()
    text = read_codex_config()
    after = with_codex_hooks_feature(text)
    if after == text:
        return
    backup = config.with_name('config.toml.noti-backup')
    if config.exists() and not backup.exists():
        shutil.copy2(config, backup)
    with open(config, 'w', newline='') as f:
        f.write(after)
    if codex_hooks_on(after):
        mark = codex_added_mark()
        mark.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        mark.touch()


def disable_codex_hooks():
    """Turns the hooks feature off again on disconnect, only when Noti turned it on."""
    config = codex_config()
    mark = codex_added_mark()
    if mark.exists() and config.exists():
        text = read_codex_config()
        after = without_codex_hooks_feature(text)
        if after != text:
            if after:
                with open(config, 'w', newline='') as f:
                    f.write(after)
            else:
                config.unlink()
    mark.unlink(missing_ok=True)
    config.with_name('config.toml.noti-backup').unlink(missing_ok=True)


BLOCK_START = '# >>> noti shell hook >>>'
BLOCK_END = '# <<< noti shell hook <<<'


def shell_plan():
    """The shell's startup file: (shell, path, whole), or None for other shells."""
    home = pathlib.Path.home()
    name = os.path.basename(os.environ.get('SHELL', ''))
    if name == 'zsh':
        return 'zsh', pathlib.Path(os.environ.get('ZDOTDIR') or home) / '.zshrc', False
    if name == 'bash':
        return 'bash', home / ('.bash_profile' if sys.platform == 'darwin' else '.bashrc'), False
    if name == 'fish':
        return 'fish', home / '.config' / 'fish' / 'conf.d' / 'noti.fish', True
    return None


def find_block(text):
    """The start and end of the first complete block, or None. Same rules as findBlock in core/shellsetup.js."""
    start_from = 0
    while True:
        start = text.find(BLOCK_START, start_from)
        if start < 0:
            return None
        end = text.find(BLOCK_END, start + len(BLOCK_START))
        if end < 0:
            return None
        nxt = text.find(BLOCK_START, start + len(BLOCK_START))
        if 0 <= nxt < end:
            # This start is an orphan; the block starts at the next one.
            start_from = nxt
            continue
        return start, end


def remove_shell_hook():
    """Takes the terminal hook that Noti 0.5.31 and earlier added out of the shell's startup file."""
    plan = shell_plan()
    if not plan:
        sys.exit('noti: only zsh, bash and fish are supported')
    _shell, path, _whole = plan
    text = path.read_text() if path.exists() else ''
    found = find_block(text)
    if not found:
        return
    start, end = found[0], found[1] + len(BLOCK_END)
    if text[end:end + 1] == '\n':
        end += 1
    text = re.sub(r'\n\n$', '\n', text[:start]) + text[end:]
    path.parent.mkdir(parents=True, exist_ok=True)
    backup = path.with_name(path.name + '.noti-backup')
    if path.exists() and not backup.exists():
        shutil.copy2(path, backup)
    path.write_text(text)


def hooks_connected(app):
    path = hook_file(app)
    try:
        text = path.read_text()
        # The fallback without curl runs this file, which reads the terminal itself.
        return HOOK_MARK in text or 'noti-cli.py hook' in text
    except OSError:
        return False


def setup_status():
    return {
        **{app: {'installed': pathlib.Path.home().joinpath(*spec['dir']).is_dir(), 'connected': hooks_connected(app)}
           for app, spec in HOOK_APPS.items()},
        'gh': {'available': shutil.which('gh') is not None},
    }


def gh_token():
    """The token the GitHub CLI is signed in with, or an empty string."""
    gh = shutil.which('gh')
    if not gh:
        return ''
    try:
        out = subprocess.run([gh, 'auth', 'token'], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return ''
    return out.stdout.strip() if out.returncode == 0 else ''


def config_path():
    return pathlib.Path(os.environ.get('XDG_CONFIG_HOME') or pathlib.Path.home() / '.config') / 'noti' / 'config.json'


def set_github_token():
    """Uses the GitHub CLI's token when none is set. Returns True when one was added."""
    path = config_path()
    try:
        config = json.loads(path.read_text()) if path.exists() else {}
    except ValueError:
        return False
    if (config.get('github') or {}).get('token'):
        return False
    token = gh_token()
    if not token:
        return False
    config.setdefault('github', {})['token'] = token
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # A private temporary file replaces the config, so the token is never readable by others.
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + '.')
    with os.fdopen(fd, 'w') as f:
        f.write(json.dumps(config, indent=2) + '\n')
    os.replace(tmp, path)
    return True


def setup_run():
    """Does every setup step that can be done without asking. Prints what it did."""
    done = []
    status = setup_status()
    failed = []

    def step(label, action):
        # One bad file must not stop the other steps; sys.exit in a step is a failure too.
        try:
            action()
            return True
        except SystemExit as e:
            failed.append(f'{label}: {e.code}')
        except Exception as e:
            failed.append(f'{label}: {e}')
        return False

    for app in HOOK_APPS:
        if status[app]['installed'] and not status[app]['connected'] and step(f'connect {app}', lambda: set_hooks(app, True)):
            done.append(f'connected {app}')
    token = []
    if step('GitHub token', lambda: token.append(set_github_token())) and token[0]:
        done.append('took the GitHub token from the GitHub CLI')
    print(json.dumps(done))
    for message in failed:
        print(f'noti: {message}', file=sys.stderr)
    return 1 if failed else 0


def main():
    parser = argparse.ArgumentParser(prog='noti', description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    for name in ('set', 'run'):
        p = sub.add_parser(name)
        p.add_argument('id', nargs='?' if name == 'run' else None)
        p.add_argument('--title')
        p.add_argument('--detail')
        p.add_argument('--url')
        if name == 'set':
            p.add_argument('--status', default='working', choices=['working', 'waiting', 'done', 'failed', 'idle'])
            p.add_argument('--ttl', type=int, help='seconds until the job clears itself')
            p.add_argument('--quiet', action='store_true', help='no desktop notification when it finishes')
            # Terminals opened before 0.5.32 still send these; a job is something you start on purpose now.
            p.add_argument('--source', help=argparse.SUPPRESS)
            p.add_argument('--started', type=int, help=argparse.SUPPRESS)
        else:
            p.add_argument('argv', nargs='*')
    clear = sub.add_parser('clear')
    clear.add_argument('id', nargs='?')
    clear.add_argument('--finished', action='store_true', help='clear every done and failed job')
    sub.add_parser('list')
    sub.add_parser('settings').add_argument('page', nargs='?')
    sub.add_parser('shell-hook').add_argument('shell', nargs='?')
    sub.add_parser('setup').add_argument('what', nargs='?', default='status', choices=['status', 'run', 'no-shell', 'github'])
    for name in ('connect', 'disconnect', 'hook'):
        p = sub.add_parser(name)
        p.add_argument('app', choices=list(HOOK_APPS))
        if name == 'hook':
            p.add_argument('event', nargs='?', default='')
    # Everything after -- is the command for run, even words that look like options.
    raw = sys.argv[1:]
    trailing = []
    if raw[:1] in (['set'], ['run']):
        # A value that starts with - (a command line used as a title) is a value, not an option.
        joined, i = [], 0
        while i < len(raw):
            if raw[i] == '--' and raw[:1] == ['run']:
                joined += raw[i:]
                break
            if raw[i] in ('--title', '--detail', '--url', '--ttl', '--status', '--source', '--started') and i + 1 < len(raw):
                joined.append(f'{raw[i]}={raw[i + 1]}')
                i += 2
            else:
                joined.append(raw[i])
                i += 1
        raw = joined
    if raw[:1] == ['run'] and '--' in raw:
        split = raw.index('--')
        trailing = raw[split + 1:]
        raw = raw[:split]
    args = parser.parse_args(raw)

    if args.command == 'set':
        if getattr(args, 'source', None) in ('shell', 'process'):
            return 0
        job = {k: v for k, v in {'id': args.id, 'title': args.title, 'status': args.status, 'detail': args.detail,
                                 'url': args.url, 'ttl': args.ttl}.items() if v is not None}
        if args.quiet:
            job['notify'] = False
        return 0 if send_job(job) else 1
    if args.command == 'run':
        argv = trailing or (args.argv[1:] if args.argv[:1] == ['--'] else args.argv)
        if not argv:
            parser.error('run needs a command after --')
        # Without an ID the command is its own job.
        job_id = args.id or f'run-{os.getpid()}-{int(time.time() * 1000):x}'
        base = {k: v for k, v in {'id': job_id, 'title': args.title or ' '.join(argv)[:80], 'url': args.url}.items() if v}
        send_job({**base, 'status': 'working', 'detail': args.detail or ''})
        try:
            code = subprocess.call(argv)
            if code < 0:
                # subprocess reports a signal as a negative number. Shells use 128 + signal.
                code = 128 - code
        except OSError as e:
            print(f'noti: {e}', file=sys.stderr)
            code = 127
        except KeyboardInterrupt:
            code = 130
        send_job({**base, 'status': 'done' if code == 0 else 'failed',
                  'detail': args.detail or ('' if code == 0 else f'exit code {code}')})
        return code
    if args.command == 'clear':
        if args.finished == bool(args.id):
            parser.error('clear needs one job ID, or --finished')
        return 0 if send_job({'clearFinished': True} if args.finished else {'clear': args.id}) else 1
    if args.command == 'settings':
        # The extension's settings window; the desktop app opens its own.
        if shutil.which('gnome-extensions'):
            return subprocess.call(['gnome-extensions', 'prefs', 'noti@ciaranm949.github.io'])
        print('noti: this needs the Noti GNOME extension', file=sys.stderr)
        return 1
    if args.command == 'list':
        try:
            jobs = request('GET', '/jobs')
        except (urllib.error.URLError, OSError):
            print('noti: Noti is not running', file=sys.stderr)
            return 1
        for job in jobs:
            print(f"{job['status']:8} {job['id']:24} {job['title']}" + (f"  ({job['detail']})" if job.get('detail') else ''))
        return 0
    if args.command == 'shell-hook':
        # Kept so the line an older Noti added to a shell's startup file still runs.
        print('# Noti no longer tracks terminal commands by itself. Use: noti run -- COMMAND')
        return 0
    if args.command == 'setup':
        if args.what == 'status':
            print(json.dumps(setup_status()))
        elif args.what == 'run':
            return setup_run()
        elif args.what == 'github':
            print(json.dumps(set_github_token()))
        else:
            remove_shell_hook()
        return 0
    if args.command in ('connect', 'disconnect'):
        set_hooks(args.app, args.command == 'connect')
        path = hook_file(args.app)
        print(f"{'Connected' if args.command == 'connect' else 'Disconnected'} {args.app} ({path})")
        if args.app == 'codex' and args.command == 'connect':
            print('Codex asks you to approve the new hooks the next time it starts.')
            config = pathlib.Path.home() / '.codex' / 'config.toml'
            if config.exists() and not codex_hooks_on(config.read_bytes().decode()):
                print(f'Add "hooks = true" to the features in {config} yourself; Noti did not change its features setting.')
            print('ChatGPT desktop app sessions report through the same hooks and show in their own row.')
        return 0
    if args.command == 'hook':
        try:
            payload = json.loads(sys.stdin.read() or '{}')
            herdr = {'X-Herdr-Pane': os.environ.get('HERDR_PANE_ID', ''),
                     'X-Herdr-Socket': os.environ.get('HERDR_SOCKET_PATH', ''),
                     'X-Hc-Terminal': os.environ.get('HC_TERMINAL_ID', ''),
                     'X-Orca-Terminal': os.environ.get('ORCA_TERMINAL_HANDLE', ''),
                     'X-Agentdeck-Instance': os.environ.get('AGENTDECK_INSTANCE_ID', ''),
                     'X-Cmux-Surface': os.environ.get('CMUX_SURFACE_ID', ''),
                     'X-Rex-Block': os.environ.get('REX_BLOCK', '')}
            request('POST', f'/hook/{args.app}' + (f'/{args.event}' if args.event else ''), payload, timeout=2, headers=herdr)
        except (ValueError, urllib.error.URLError, OSError):
            pass
        return 0
    return 1


if __name__ == '__main__':
    sys.exit(main())
