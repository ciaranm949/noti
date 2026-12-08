#!/usr/bin/env python3
"""More checks of gnome-extension/noti-cli.py: every agent's hook files, the
job commands against a fake Noti server, setup, and the failure paths. Each
test uses a throwaway home folder."""
import contextlib
import http.server
import importlib.util
import io
import json
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import threading
import unittest

root = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('noti_cli', root / 'gnome-extension' / 'noti-cli.py')
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)


class Home(unittest.TestCase):
    """A throwaway home folder, with SHELL and config folders pointed into it."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.home = pathlib.Path(self._tmp.name)
        self._saved = {k: os.environ.get(k) for k in ('HOME', 'SHELL', 'ZDOTDIR', 'XDG_CONFIG_HOME', 'PATH')}
        os.environ.update(HOME=str(self.home), SHELL='/bin/zsh', PATH='/nonexistent')
        os.environ.pop('ZDOTDIR', None)
        os.environ.pop('XDG_CONFIG_HOME', None)

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self._tmp.cleanup()

    def run_main(self, *args, stdin=''):
        saved = sys.argv, sys.stdin
        sys.argv, sys.stdin = ['noti', *args], io.StringIO(stdin)
        out, err = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try:
                    code = cli.main()
                except SystemExit as e:
                    code = e.code
        finally:
            sys.argv, sys.stdin = saved
        return code, out.getvalue(), err.getvalue()


class HookFiles(Home):
    def test_every_agent_connects_and_disconnects_cleanly(self):
        for app, spec in cli.HOOK_APPS.items():
            with self.subTest(app=app):
                self.home.joinpath(*spec['dir']).mkdir(parents=True, exist_ok=True)
                code, out, _ = self.run_main('connect', app)
                self.assertEqual(code, 0)
                self.assertIn(f'Connected {app}', out)
                self.assertTrue(cli.hooks_connected(app))
                self.assertTrue(cli.setup_status()[app]['connected'])
                code, out, _ = self.run_main('disconnect', app)
                self.assertEqual(code, 0)
                self.assertIn(f'Disconnected {app}', out)
                self.assertFalse(cli.hooks_connected(app))

    def test_connect_registers_exactly_the_events_listed_for_the_app(self):
        for app, events in cli.HOOK_EVENTS.items():
            if not events:
                continue
            with self.subTest(app=app):
                self.home.joinpath(*cli.HOOK_APPS[app]['dir']).mkdir(parents=True, exist_ok=True)
                self.run_main('connect', app)
                data = json.loads(cli.hook_file(app).read_text())
                self.assertEqual(sorted(data['hooks']), sorted(events))
                for event in events:
                    self.assertEqual(len(data['hooks'][event]), 1)

    def test_connecting_twice_never_duplicates_hooks(self):
        self.home.joinpath('.claude').mkdir()
        for _ in range(3):
            self.run_main('connect', 'claude')
        data = json.loads(cli.hook_file('claude').read_text())
        self.assertTrue(all(len(v) == 1 for v in data['hooks'].values()))

    def test_gemini_hooks_have_a_matcher_and_a_timeout_in_milliseconds(self):
        entry = cli.hook_entry('gemini', 'SessionStart')
        self.assertEqual(entry['matcher'], '*')
        self.assertEqual(entry['hooks'][0]['timeout'], 5000)

    def test_cursor_hooks_are_flat_and_answer_with_json(self):
        entry = cli.hook_entry('cursor', 'stop')
        self.assertTrue(entry['command'].endswith("echo '{}'"))
        self.assertNotIn('hooks', entry)
        self.home.joinpath('.cursor').mkdir()
        self.run_main('connect', 'cursor')
        self.assertEqual(json.loads(cli.hook_file('cursor').read_text())['version'], 1)

    def test_copilot_puts_the_event_in_the_url_and_has_both_shells(self):
        os.environ['PATH'] = '/bin:/usr/bin'
        entry = cli.hook_entry('copilot', 'agentStop')
        self.assertIn('/hook/copilot/agentStop', entry['bash'])
        self.assertEqual(entry['bash'], entry['powershell'])

    def test_cursor_hooks_written_without_curl_are_removed_on_disconnect(self):
        # Regression: a flat Cursor hook that runs noti-cli.py (no curl) was never recognised, so disconnect left it and connect added another.
        self.home.joinpath('.cursor').mkdir()
        for _ in range(2):
            self.run_main('connect', 'cursor')
        self.assertTrue(all(len(v) == 1 for v in json.loads(cli.hook_file('cursor').read_text())['hooks'].values()))
        self.run_main('disconnect', 'cursor')
        self.assertFalse(cli.hooks_connected('cursor'))

    def test_a_cursor_user_hook_is_kept_and_a_flat_noti_hook_is_removed(self):
        self.home.joinpath('.cursor').mkdir()
        mine = {'command': 'mine.sh'}
        cli.hook_file('cursor').write_text(json.dumps({'version': 1, 'hooks': {'stop': [mine]}}))
        self.run_main('connect', 'cursor')
        stop = json.loads(cli.hook_file('cursor').read_text())['hooks']['stop']
        self.assertEqual(stop[0], mine)
        self.assertEqual(len(stop), 2)
        self.run_main('disconnect', 'cursor')
        self.assertEqual(json.loads(cli.hook_file('cursor').read_text())['hooks'], {'stop': [mine]})

    def test_the_noti_only_files_are_deleted_on_disconnect_and_other_files_in_the_folder_stay(self):
        self.home.joinpath('.grok', 'hooks').mkdir(parents=True)
        other = self.home / '.grok' / 'hooks' / 'other.json'
        other.write_text('{}')
        self.run_main('connect', 'grok')
        self.assertTrue(cli.hook_file('grok').exists())
        self.run_main('disconnect', 'grok')
        self.assertFalse(cli.hook_file('grok').exists())
        self.assertTrue(other.exists())

    def test_opencode_plugin_names_the_noti_address_and_every_terminal_header(self):
        self.home.joinpath('.config', 'opencode').mkdir(parents=True)
        self.run_main('connect', 'opencode')
        text = cli.hook_file('opencode').read_text()
        self.assertIn('127.0.0.1:47821/hook/opencode', text)
        for header in ('X-Noti', 'X-Herdr-Pane', 'X-Hc-Terminal', 'X-Orca-Terminal', 'X-Agentdeck-Instance', 'X-Cmux-Surface', 'X-Rex-Block'):
            self.assertIn(header, text)

    def test_connecting_an_app_that_is_not_installed_says_so_and_creates_nothing(self):
        code, _, _ = self.run_main('connect', 'claude')
        self.assertIn('not found', str(code))
        self.assertFalse((self.home / '.claude').exists())

    def test_a_settings_file_that_is_not_an_object_is_left_alone(self):
        self.home.joinpath('.claude').mkdir()
        path = cli.hook_file('claude')
        for bad in ('[1]', '{"hooks": []}', '{"hooks": {"Stop": "x"}}'):
            path.write_text(bad)
            code, _, _ = self.run_main('connect', 'claude')
            self.assertIn('does not look like', str(code), bad)
            self.assertEqual(path.read_text(), bad)

    def test_invalid_json_in_settings_is_a_clear_error_not_a_silent_overwrite(self):
        self.home.joinpath('.claude').mkdir()
        cli.hook_file('claude').write_text('{"a": 1,}')
        code, _, _ = self.run_main('connect', 'claude')
        self.assertIn('is not valid JSON', str(code))
        self.assertIn('fix it by hand', str(code))
        self.assertEqual(cli.hook_file('claude').read_text(), '{"a": 1,}')

    def test_an_empty_settings_file_is_treated_as_empty(self):
        self.home.joinpath('.claude').mkdir()
        cli.hook_file('claude').write_text('  \n')
        self.assertEqual(self.run_main('connect', 'claude')[0], 0)
        self.assertIn('hooks', json.loads(cli.hook_file('claude').read_text()))

    def test_the_first_change_keeps_a_backup_and_later_ones_do_not_overwrite_it(self):
        self.home.joinpath('.claude').mkdir()
        path = cli.hook_file('claude')
        path.write_text('{"model": "original"}')
        self.run_main('connect', 'claude')
        backup = path.with_name('settings.json.noti-backup')
        self.assertEqual(json.loads(backup.read_text()), {'model': 'original'})
        self.run_main('connect', 'claude')
        self.assertEqual(json.loads(backup.read_text()), {'model': 'original'})
        # Disconnect removes the backup, a stale copy of a file that may hold secrets.
        self.run_main('disconnect', 'claude')
        self.assertFalse(backup.exists())

    def test_an_existing_settings_file_keeps_its_permissions(self):
        self.home.joinpath('.claude').mkdir()
        path = cli.hook_file('claude')
        path.write_text('{}')
        path.chmod(0o600)
        self.run_main('connect', 'claude')
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)

    def test_disconnect_keeps_a_group_with_a_user_hook_next_to_the_noti_one(self):
        group = {'hooks': [{'type': 'command', 'command': 'mine'}, {'type': 'command', 'command': f'curl http://{cli.HOOK_MARK}claude'}]}
        data = cli.hooks_data({'hooks': {'Stop': [group], 'Other': [{'hooks': [{'command': f'x {cli.HOOK_MARK}'}]}]}}, 'claude', False)
        self.assertEqual(data['hooks'], {'Stop': [{'hooks': [{'type': 'command', 'command': 'mine'}]}]})

    def test_disconnect_with_nothing_connected_changes_nothing_but_drops_empty_hooks(self):
        self.assertEqual(cli.hooks_data({'model': 'x'}, 'claude', False), {'model': 'x'})
        self.assertEqual(cli.hooks_data({'hooks': {}}, 'claude', False), {})

    def test_is_noti_and_without_noti_hooks_handle_odd_entries(self):
        self.assertFalse(cli.is_noti({}))
        self.assertFalse(cli.is_noti({'hooks': None}))
        self.assertFalse(cli.is_noti({'hooks': ['str', 3]}))
        self.assertTrue(cli.is_noti({'hooks': [{'command': 'python3 /x/noti-cli.py hook claude'}]}))
        self.assertEqual(cli.without_noti_hooks('text'), 'text')
        self.assertEqual(cli.without_noti_hooks({'matcher': 'x'}), {'matcher': 'x'})
        self.assertIsNone(cli.without_noti_hooks({'command': f'curl {cli.HOOK_MARK}x'}))

    def test_the_hook_command_never_fails_the_agent_and_names_the_app(self):
        self.assertTrue(cli.hook_command('claude').endswith('|| true') or cli.hook_command('claude').endswith('|| true; echo \'{}\''))
        os.environ['PATH'] = '/nonexistent'
        command = cli.hook_command('codex', 'Stop')
        self.assertIn('noti-cli.py hook codex Stop', command)
        self.assertTrue(command.endswith('|| true'))

    def test_the_fallback_hook_command_quotes_a_script_path_with_a_space(self):
        folder = self.home / 'my extensions'
        folder.mkdir()
        script = folder / 'noti-cli.py'
        script.write_text('import sys\nprint(" ".join(sys.argv[1:]))\n')
        os.environ['PATH'] = '/nonexistent'
        saved = cli.__file__
        cli.__file__ = str(script)
        try:
            command = cli.hook_command('codex', 'Stop')
        finally:
            cli.__file__ = saved
        self.assertIn('noti-cli.py hook codex Stop', command)
        self.assertTrue(cli.is_noti({'hooks': [{'command': command}]}))
        shown = command.replace('>/dev/null 2>&1 || true', '')
        out = subprocess.run(['sh', '-c', shown], capture_output=True, text=True, env={'PATH': '/usr/bin:/bin'})
        self.assertEqual(out.stdout.strip(), 'hook codex Stop', out.stderr)

    def test_hooks_connected_is_false_for_a_missing_or_unreadable_file(self):
        self.assertFalse(cli.hooks_connected('claude'))
        self.home.joinpath('.claude', 'settings.json').parent.mkdir()
        self.home.joinpath('.claude', 'settings.json').mkdir()
        self.assertFalse(cli.hooks_connected('claude'))


class CodexConfig(Home):
    def test_hooks_on_is_detected_in_the_table_dotted_and_inline_forms(self):
        yes = ['[features]\nhooks = true\n', 'features.hooks = true\n', 'features = { hooks = true }\n',
               '[ features ]  # c\nx = 1\nhooks = true\n']
        no = ['', '[features]\nhooks = false\n', 'features.hooks = false\n', '[other]\nhooks = true\n',
              '[features]\nx = 1\n[other]\nhooks = true\n', 'features = { hooks = false }\n']
        for text in yes:
            self.assertTrue(cli.codex_hooks_on(text), text)
        for text in no:
            self.assertFalse(cli.codex_hooks_on(text), text)

    def test_a_quoted_or_indented_features_header_is_the_same_table(self):
        # Regression: ["features"] and an indented [features] were missed, so a second [features] table made config.toml invalid.
        cases = [
            ('["features"]\nmemories = true\n', '["features"]\nmemories = true\nhooks = true\n'),
            ("['features']\nmemories = true\n", "['features']\nmemories = true\nhooks = true\n"),
            ('  [features]\n  memories = true\n', '  [features]\n  memories = true\nhooks = true\n'),
            ('["features"]\nhooks = false\n  [other]\na = 1\n', '["features"]\nhooks = true\n  [other]\na = 1\n'),
        ]
        for text, want in cases:
            after = cli.with_codex_hooks_feature(text)
            self.assertEqual(after, want)
            self.assertTrue(cli.codex_hooks_on(after))
            self.assertEqual(cli.with_codex_hooks_feature(after), after)

    def test_a_comment_after_the_features_header_does_not_hide_the_section(self):
        # Regression: the comment pattern ate the rest of the file, so hooks = true was added to the end of the last table.
        text = '[features]  # my flags\nhooks = false\n\n[other]\na = 1\n'
        after = cli.with_codex_hooks_feature(text)
        self.assertEqual(after, '[features]  # my flags\nhooks = true\n\n[other]\na = 1\n')
        text = '[features] # c\nx = 1\n\n[other]\na = 1\n'
        self.assertEqual(cli.with_codex_hooks_feature(text), '[features] # c\nx = 1\nhooks = true\n\n[other]\na = 1\n')

    def test_turning_hooks_on_is_idempotent_and_keeps_other_text(self):
        for text in ['', 'model = "x"\n', '[features]\nhooks = false\n[a]\nb = 1\n', 'features.hooks = false\n']:
            once = cli.with_codex_hooks_feature(text)
            self.assertTrue(cli.codex_hooks_on(once), text)
            self.assertEqual(cli.with_codex_hooks_feature(once), once)
        self.assertIn('model = "x"', cli.with_codex_hooks_feature('model = "x"\n'))

    def test_connect_codex_with_no_config_file_creates_one_with_hooks_on(self):
        self.home.joinpath('.codex').mkdir()
        self.run_main('connect', 'codex')
        self.assertEqual((self.home / '.codex' / 'config.toml').read_text(), '[features]\nhooks = true\n')

    def test_connect_codex_backs_up_config_toml_once(self):
        self.home.joinpath('.codex').mkdir()
        config = self.home / '.codex' / 'config.toml'
        config.write_text('model = "x"\n')
        self.run_main('connect', 'codex')
        self.run_main('connect', 'codex')
        self.assertEqual((self.home / '.codex' / 'config.toml.noti-backup').read_text(), 'model = "x"\n')

    def test_disconnect_codex_turns_off_the_feature_noti_turned_on(self):
        self.home.joinpath('.codex').mkdir()
        config = self.home / '.codex' / 'config.toml'
        for text in ['model = "x"\n', '[features]\nweb = true\n\n[other]\na = 1\n', 'features.hooks = false\n']:
            config.write_text(text)
            self.run_main('connect', 'codex')
            self.assertTrue(cli.codex_hooks_on(config.read_text()), text)
            self.run_main('disconnect', 'codex')
            self.assertEqual(config.read_text(), text)
            self.assertFalse((self.home / '.codex' / 'config.toml.noti-backup').exists())

    def test_disconnect_codex_removes_the_config_file_noti_created(self):
        self.home.joinpath('.codex').mkdir()
        self.run_main('connect', 'codex')
        self.run_main('disconnect', 'codex')
        self.assertFalse((self.home / '.codex' / 'config.toml').exists())

    def test_disconnect_codex_keeps_a_feature_the_user_turned_on(self):
        self.home.joinpath('.codex').mkdir()
        config = self.home / '.codex' / 'config.toml'
        config.write_text('[features]\nhooks = true\n')
        self.run_main('connect', 'codex')
        self.run_main('disconnect', 'codex')
        self.assertEqual(config.read_text(), '[features]\nhooks = true\n')

    def test_codex_connect_message_warns_when_the_feature_stays_off(self):
        self.home.joinpath('.codex').mkdir()
        (self.home / '.codex' / 'config.toml').write_text('features.hooks = false\n')
        _, out, _ = self.run_main('connect', 'codex')
        self.assertIn('approve the new hooks', out)
        self.assertNotIn('yourself', out)  # features.hooks = false was turned on for the user


class FakeNoti:
    """A Noti server that records requests and answers from a script."""

    def __init__(self):
        self.requests = []
        self.status = 200
        self.reply = b'{}'
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def handle_any(self):
                length = int(self.headers.get('Content-Length') or 0)
                body = self.rfile.read(length) if length else b''
                outer.requests.append((self.command, self.path, dict(self.headers), json.loads(body) if body else None))
                self.send_response(outer.status)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(outer.reply)

            do_GET = do_POST = handle_any

            def log_message(self, *_):
                pass

        self.server = http.server.HTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f'http://127.0.0.1:{self.server.server_address[1]}'

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class Jobs(Home):
    def setUp(self):
        super().setUp()
        self.noti = FakeNoti()
        self._base = cli.BASE
        cli.BASE = self.noti.url

    def tearDown(self):
        cli.BASE = self._base
        self.noti.close()
        super().tearDown()

    def test_set_sends_only_the_fields_given_with_the_write_header(self):
        self.assertEqual(self.run_main('set', 'build', '--title', 'Build', '--status', 'failed', '--ttl', '60', '--quiet')[0], 0)
        method, path, headers, body = self.noti.requests[0]
        self.assertEqual((method, path), ('POST', '/jobs'))
        self.assertEqual(headers['X-Noti'], '1')
        self.assertEqual(body, {'id': 'build', 'title': 'Build', 'status': 'failed', 'ttl': 60, 'notify': False})

    def test_set_defaults_to_working_and_rejects_an_unknown_status(self):
        self.run_main('set', 'x')
        self.assertEqual(self.noti.requests[0][3], {'id': 'x', 'status': 'working'})
        code, _, err = self.run_main('set', 'x', '--status', 'bogus')
        self.assertEqual(code, 2)
        self.assertIn('invalid choice', err)

    def test_clear_sends_the_id_to_clear(self):
        self.assertEqual(self.run_main('clear', 'build')[0], 0)
        self.assertEqual(self.noti.requests[0][3], {'clear': 'build'})

    def test_list_prints_each_job_with_its_detail(self):
        self.noti.reply = json.dumps([{'id': 'a', 'title': 'Alpha', 'status': 'done', 'detail': 'ok'},
                                      {'id': 'b', 'title': 'Beta', 'status': 'working'}]).encode()
        code, out, _ = self.run_main('list')
        self.assertEqual(code, 0)
        lines = out.splitlines()
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith('done') and 'Alpha' in lines[0] and '(ok)' in lines[0])
        self.assertNotIn('(', lines[1])

    def test_a_server_error_message_is_shown_and_the_command_fails(self):
        self.noti.status = 400
        self.noti.reply = b'{"error": "bad job"}'
        code, _, err = self.run_main('set', 'x')
        self.assertEqual(code, 1)
        self.assertIn('noti: bad job', err)

    def test_a_server_error_that_is_not_json_still_fails_cleanly(self):
        self.noti.status = 500
        self.noti.reply = b'oops'
        code, _, err = self.run_main('set', 'x')
        self.assertEqual(code, 1)
        self.assertIn('noti:', err)

    def test_when_noti_is_not_running_set_clear_and_list_say_so(self):
        cli.BASE = 'http://127.0.0.1:1'
        for args in (('set', 'x'), ('clear', 'x'), ('list',)):
            code, _, err = self.run_main(*args)
            self.assertEqual(code, 1, args)
            self.assertIn('Noti is not running', err)

    def test_run_still_runs_the_command_and_returns_its_exit_code_when_noti_is_not_running(self):
        cli.BASE = 'http://127.0.0.1:1'
        self.assertEqual(self.run_main('run', 'j', '--', sys.executable, '-c', 'raise SystemExit(7)')[0], 7)

    def test_run_reports_a_missing_command_as_failed_with_code_127(self):
        code, _, err = self.run_main('run', 'j', '--', '/no/such/program')
        self.assertEqual(code, 127)
        self.assertEqual([r[3]['status'] for r in self.noti.requests], ['working', 'failed'])
        self.assertEqual(self.noti.requests[1][3]['detail'], 'exit code 127')

    def test_run_without_a_command_is_a_usage_error(self):
        self.assertEqual(self.run_main('run', 'j')[0], 2)

    def test_run_titles_default_to_the_command_line_and_stay_short(self):
        self.run_main('run', 'j', '--', sys.executable, '-c', 'pass', 'x' * 200)
        self.assertEqual(len(self.noti.requests[0][3]['title']), 80)

    def test_the_hook_command_posts_the_event_in_the_url_with_terminal_headers(self):
        os.environ['HC_TERMINAL_ID'] = 'term-9'
        try:
            code, _, _ = self.run_main('hook', 'copilot', 'agentStop', stdin='{"session_id": "s"}')
        finally:
            del os.environ['HC_TERMINAL_ID']
        self.assertEqual(code, 0)
        _, path, headers, body = self.noti.requests[0]
        self.assertEqual(path, '/hook/copilot/agentStop')
        self.assertEqual(headers['X-Hc-Terminal'], 'term-9')
        self.assertEqual(body, {'session_id': 's'})

    def test_the_hook_command_never_fails_on_bad_input_or_a_missing_server(self):
        self.assertEqual(self.run_main('hook', 'claude', stdin='not json')[0], 0)
        self.assertEqual(self.noti.requests, [])
        cli.BASE = 'http://127.0.0.1:1'
        self.assertEqual(self.run_main('hook', 'claude', stdin='{}')[0], 0)
        self.assertEqual(self.run_main('hook', 'claude', stdin='')[0], 0)

    def test_the_hook_command_sends_an_empty_object_for_empty_input(self):
        self.run_main('hook', 'claude', stdin='')
        self.assertEqual(self.noti.requests[0][3], {})


class Setup(Home):
    def test_setup_status_lists_every_agent_and_the_github_cli(self):
        self.home.joinpath('.codex').mkdir()
        status = json.loads(self.run_main('setup')[1])
        self.assertEqual(set(status), set(cli.HOOK_APPS) | {'gh'})
        self.assertEqual(status['codex'], {'installed': True, 'connected': False})
        self.assertEqual(status['claude'], {'installed': False, 'connected': False})
        self.assertFalse(status['gh']['available'])

    def test_setup_run_connects_installed_agents_leaves_the_shell_alone_and_does_not_repeat(self):
        self.home.joinpath('.claude').mkdir()
        code, out, _ = self.run_main('setup', 'run')
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), ['connected claude'])
        self.assertFalse((self.home / '.zshrc').exists())
        self.assertEqual(json.loads(self.run_main('setup', 'run')[1]), [])

    def test_no_shell_takes_the_old_hook_out_of_the_right_file_for_each_shell(self):
        cases = {'/bin/zsh': '.zshrc', '/usr/bin/bash': '.bashrc' if sys.platform != 'darwin' else '.bash_profile',
                 '/usr/bin/fish': '.config/fish/conf.d/noti.fish'}
        block = f'{cli.BLOCK_START}\nold\n{cli.BLOCK_END}\n'
        for shell, name in cases.items():
            with self.subTest(shell=shell):
                os.environ['SHELL'] = shell
                path = self.home / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('export A=1\n\n' + block)
                self.run_main('setup', 'no-shell')
                self.assertEqual(path.read_text(), 'export A=1\n')
        os.environ['SHELL'] = '/bin/tcsh'
        code, _, _ = self.run_main('setup', 'no-shell')
        self.assertIn('only zsh, bash and fish', str(code))

    def test_setup_shell_is_no_longer_a_setup_step(self):
        self.assertEqual(self.run_main('setup', 'shell')[0], 2)

    def test_zdotdir_moves_the_zsh_file(self):
        (self.home / 'zd').mkdir()
        os.environ['ZDOTDIR'] = str(self.home / 'zd')
        rc = self.home / 'zd' / '.zshrc'
        rc.write_text(f'{cli.BLOCK_START}\nold\n{cli.BLOCK_END}\n')
        self.run_main('setup', 'no-shell')
        self.assertNotIn(cli.BLOCK_START, rc.read_text())

    def test_removing_the_shell_hook_when_none_is_installed_changes_nothing(self):
        rc = self.home / '.zshrc'
        rc.write_text('export A=1\n')
        self.run_main('setup', 'no-shell')
        self.assertEqual(rc.read_text(), 'export A=1\n')
        self.assertFalse((self.home / '.zshrc.noti-backup').exists())

    def test_removing_the_shell_hook_backs_up_the_file_first(self):
        rc = self.home / '.zshrc'
        rc.write_text(f'export A=1\n\n{cli.BLOCK_START}\nold\n{cli.BLOCK_END}\n')
        self.run_main('setup', 'no-shell')
        self.assertIn(cli.BLOCK_START, (self.home / '.zshrc.noti-backup').read_text())
        self.assertEqual(rc.read_text(), 'export A=1\n')

    def test_find_block_ignores_an_end_marker_with_no_start_and_a_start_with_no_end(self):
        self.assertIsNone(cli.find_block(cli.BLOCK_END + '\n'))
        self.assertIsNone(cli.find_block(cli.BLOCK_START + '\nx\n'))
        text = f'{cli.BLOCK_START}\nx\n{cli.BLOCK_START}\ny\n{cli.BLOCK_END}\n'
        start, _ = cli.find_block(text)
        self.assertEqual(start, text.rindex(cli.BLOCK_START))

    def test_the_old_shell_hook_command_prints_only_a_comment_so_an_old_startup_line_does_no_harm(self):
        for shell in ('bash', 'zsh', 'fish', 'powershell'):
            code, out, _ = self.run_main('shell-hook', shell)
            self.assertEqual(code, 0)
            self.assertEqual(out, '# Noti no longer tracks terminal commands by itself. Use: noti run -- COMMAND\n', shell)

    def test_github_token_is_taken_from_the_cli_once_and_never_replaces_one_already_set(self):
        gh = self.home / 'bin' / 'gh'
        gh.parent.mkdir()
        gh.write_text('#!/bin/sh\necho "  tok123  "\n')
        gh.chmod(0o755)
        os.environ['PATH'] = f'{gh.parent}:/bin:/usr/bin'
        self.assertEqual(self.run_main('setup', 'github')[1].strip(), 'true')
        path = self.home / '.config' / 'noti' / 'config.json'
        self.assertEqual(json.loads(path.read_text())['github']['token'], 'tok123')
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)
        path.write_text(json.dumps({'github': {'token': 'mine'}, 'other': 1}))
        self.assertEqual(self.run_main('setup', 'github')[1].strip(), 'false')
        self.assertEqual(json.loads(path.read_text()), {'github': {'token': 'mine'}, 'other': 1})

    def test_github_token_keeps_other_settings_and_respects_xdg_config_home(self):
        gh = self.home / 'bin' / 'gh'
        gh.parent.mkdir()
        gh.write_text('#!/bin/sh\necho abc\n')
        gh.chmod(0o755)
        os.environ.update(PATH=f'{gh.parent}:/bin:/usr/bin', XDG_CONFIG_HOME=str(self.home / 'xdg'))
        path = self.home / 'xdg' / 'noti' / 'config.json'
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({'jenkins': {'url': 'u'}}))
        self.assertTrue(cli.set_github_token())
        self.assertEqual(json.loads(path.read_text()), {'jenkins': {'url': 'u'}, 'github': {'token': 'abc'}})

    def test_github_token_is_skipped_when_the_cli_is_missing_signed_out_or_the_config_is_broken(self):
        self.assertFalse(cli.set_github_token())
        gh = self.home / 'bin' / 'gh'
        gh.parent.mkdir()
        gh.write_text('#!/bin/sh\nexit 1\n')
        gh.chmod(0o755)
        os.environ['PATH'] = f'{gh.parent}:/bin:/usr/bin'
        self.assertEqual(cli.gh_token(), '')
        self.assertFalse(cli.set_github_token())
        gh.write_text('#!/bin/sh\necho t\n')
        path = self.home / '.config' / 'noti' / 'config.json'
        path.parent.mkdir(parents=True)
        path.write_text('{broken')
        self.assertFalse(cli.set_github_token())
        self.assertEqual(path.read_text(), '{broken')

    def test_setup_run_reports_one_bad_file_and_still_does_the_rest(self):
        self.home.joinpath('.claude').mkdir()
        self.home.joinpath('.codex').mkdir()
        cli.hook_file('claude').write_text('{oops')
        code, out, err = self.run_main('setup', 'run')
        self.assertEqual(code, 1)
        self.assertIn('connect claude', err)
        self.assertIn('connected codex', json.loads(out))


if __name__ == '__main__':
    unittest.main(verbosity=1)
