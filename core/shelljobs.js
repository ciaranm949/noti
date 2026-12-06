// Which terminal commands become jobs. The shell hooks report any command
// that runs a little while; this decides whether it is a build, a test, an
// install or a Python script worth following. Anything else, such as a dev
// server or an editor, is left out: the list is an allow list, so a command
// that runs an app (npm run dev, cargo run, docker compose up) never matches.

// Wrappers in front of the real command.
const PREFIXES = new Set(['sudo', 'time', 'nice', 'env', 'nohup', 'command', 'exec', 'caffeinate']);
// Runners: the command after them is what runs.
const RUNNERS = [['npx'], ['bunx'], ['pnpm', 'dlx'], ['pnpm', 'exec'], ['yarn', 'dlx'], ['uv', 'run'], ['poetry', 'run'],
    ['pipenv', 'run'], ['bundle', 'exec'], ['hatch', 'run'], ['pdm', 'run'], ['rye', 'run'], ['dotenv', '--']];

// npm, pnpm, yarn and bun scripts that build or check something.
const SCRIPT_WORDS = /^(build|test|lint|typecheck|type-check|check|compile|bundle|dist|package|pack|e2e|ci|release|tsc|verify|validate|format:check|coverage)(\b|:|-|$)/;
const JS_TOOLS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const JS_COMMANDS = new Set(['install', 'i', 'ci', 'add', 'test', 't', 'build', 'rebuild', 'update', 'upgrade', 'audit', 'pack', 'publish']);

// Command: the subcommands that build, test or install (null: any, '' : none needed).
const BUILDS = {
    // JavaScript and TypeScript
    tsc: null, webpack: null, rollup: null, esbuild: null, jest: null, eslint: null, mocha: null, ava: null,
    vite: ['build'], next: ['build', 'lint'], nuxt: ['build', 'generate'], nuxi: ['build', 'generate'], astro: ['build', 'check'],
    vitest: ['run'], playwright: ['test', 'install'], cypress: ['run'], turbo: ['build', 'test', 'lint', 'run'], nx: ['build', 'test', 'lint', 'run', 'run-many', 'affected'],
    lerna: ['run', 'bootstrap'], parcel: ['build'], ng: ['build', 'test', 'lint'], 'react-scripts': ['build', 'test'], svelte: null, 'svelte-kit': ['build'],
    electron: null, 'electron-builder': null, 'electron-forge': ['make', 'package'], expo: ['export', 'prebuild'], 'eas': ['build'],
    // Python
    pytest: null, tox: null, nox: null, mypy: null, pyright: null, ruff: ['check'], black: ['--check'], 'pre-commit': ['run'],
    pip: ['install', 'download', 'wheel'], pip3: ['install', 'download', 'wheel'], uv: ['sync', 'pip', 'build', 'lock', 'add', 'tool'],
    poetry: ['install', 'build', 'lock', 'update', 'add'], pdm: ['install', 'build', 'sync', 'lock'], pipenv: ['install', 'sync', 'lock'],
    hatch: ['build', 'test'], conda: ['install', 'create', 'update', 'env'], mamba: ['install', 'create', 'update', 'env'], maturin: ['build', 'develop'],
    // Rust, Go, Zig
    cargo: ['build', 'b', 'test', 't', 'check', 'c', 'clippy', 'bench', 'install', 'doc', 'fetch', 'update', 'nextest', 'publish'],
    go: ['build', 'test', 'install', 'vet', 'generate', 'get', 'mod'], zig: ['build', 'test'],
    // C, C++ and build systems
    make: null, gmake: null, cmake: ['--build', '--install', '-B', '-S'], ninja: null, meson: ['compile', 'test', 'setup', 'install'], bazel: ['build', 'test'],
    bazelisk: ['build', 'test'], buck2: ['build', 'test'], scons: null, ctest: null, just: null, task: null,
    // JVM
    gradle: null, gradlew: null, mvn: null, mvnw: null, sbt: null, lein: null, ant: null, kotlinc: null, javac: null,
    // .NET
    dotnet: ['build', 'test', 'publish', 'restore', 'pack', 'msbuild'], msbuild: null, nuget: ['restore', 'install'],
    // Apple
    swift: ['build', 'test', 'package'], xcodebuild: null, pod: ['install', 'update'], carthage: ['update', 'bootstrap', 'build'], fastlane: null, tuist: ['generate', 'build', 'test'],
    // Ruby, PHP, Elixir, Haskell, Dart and Flutter
    bundle: ['install', 'update'], rake: null, rspec: null, gem: ['install', 'build'],
    composer: ['install', 'update', 'require'], phpunit: null, pest: null,
    mix: ['test', 'compile', 'deps.get', 'deps.compile', 'release'], stack: ['build', 'test', 'install'], cabal: ['build', 'test', 'install'],
    flutter: ['build', 'test', 'pub', 'analyze'], dart: ['test', 'compile', 'pub', 'analyze'],
    // Containers, infrastructure and docs
    docker: ['build', 'buildx', 'pull', 'push'], podman: ['build', 'pull', 'push'], terraform: ['plan', 'apply', 'init', 'destroy'], tofu: ['plan', 'apply', 'init'],
    pulumi: ['up', 'preview'], packer: ['build'], ansible: null, 'ansible-playbook': null, helm: ['install', 'upgrade', 'package'],
    hugo: [''], jekyll: ['build'], mkdocs: ['build'], sphinx: null, 'sphinx-build': null,
    brew: ['install', 'upgrade', 'update', 'bundle'], apt: ['install', 'upgrade'], 'apt-get': ['install', 'upgrade'], dnf: ['install', 'upgrade'],
    pacman: ['-S', '-Syu'], nix: ['build', 'develop', 'flake'], 'nix-build': null, rsync: null, git: ['clone'],
};
// Subcommands that are a build only in a two word form.
const TWO_WORD = {'docker compose': ['build', 'pull'], 'docker-compose': ['build', 'pull'], 'python -m': null};

// Python, run as a script. Servers started from Python are run commands.
const PYTHONS = /^(python|python3|python3\.\d+|py|pypy3?)$/;
const PYTHON_MODULE_BUILDS = new Set(['pytest', 'build', 'pip', 'mypy', 'tox', 'unittest', 'twine', 'pyinstaller', 'nuitka', 'ruff', 'black', 'coverage']);
const PYTHON_RUN_MODULES = new Set(['http.server', 'flask', 'uvicorn', 'gunicorn', 'django', 'streamlit', 'jupyter', 'notebook', 'IPython', 'idlelib', 'pdb', 'venv', 'json.tool']);
const PYTHON_RUN_ARGS = new Set(['runserver', 'shell', 'run', 'serve', 'dev', 'start', 'repl', 'notebook']);

// The words of a command line, quotes kept together. Rough, but enough for
// the start of a line.
function commandParts(line) {
    return [...String(line).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3]);
}

// The part of a command line that does the work: the first command of a
// chain that is not cd, export or a variable, without wrappers and runners.
export function commandWords(line) {
    const parts = String(line).split(/&&|\|\||;|\|/).map(p => commandParts(p.trim())).filter(p => p.length);
    for (let w of parts) {
        while (w.length && (PREFIXES.has(w[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]) || (w[0].startsWith('-') && w.length > 1)))
            w = w.slice(1);
        if (!w.length || ['cd', 'pushd', 'popd', 'export', 'set', 'source', '.', 'echo', 'clear'].includes(w[0]))
            continue;
        for (let changed = true; changed;) {
            changed = false;
            for (const runner of RUNNERS) {
                if (runner.every((r, i) => w[i] === r) && w.length > runner.length) {
                    w = w.slice(runner.length);
                    changed = true;
                }
            }
        }
        // ./gradlew, /usr/bin/make, bin/rails and C:\\tools\\Make.exe count by their name.
        return [w[0].replace(/^.*[\\/]/, '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase(), ...w.slice(1)];
    }
    return [];
}

function isBuild(w) {
    const [name, sub = ''] = w;
    if (JS_TOOLS.has(name)) {
        if (sub === 'run' || sub === 'run-script')
            return SCRIPT_WORDS.test(w[2] ?? '');
        if (JS_COMMANDS.has(sub) || (name === 'yarn' && sub === ''))
            return true;
        // yarn build, pnpm lint: a script run without "run".
        return name !== 'npm' && SCRIPT_WORDS.test(sub);
    }
    for (const [pair, subs] of Object.entries(TWO_WORD)) {
        const [first, second] = pair.split(' ');
        if (name === first && (second === undefined || sub === second)) {
            const next = second === undefined ? sub : w[2] ?? '';
            if (pair === 'python -m')
                return false;
            return subs.includes(next);
        }
    }
    if (!Object.hasOwn(BUILDS, name))
        return false;
    const subs = BUILDS[name];
    if (subs === null)
        return true;
    return subs.includes(sub) || (subs.includes('') && (sub === '' || sub.startsWith('-')));
}

// 'python' for a Python script or module that does a job, null otherwise.
function pythonKind(w) {
    if (!PYTHONS.test(w[0]))
        return null;
    const args = w.slice(1);
    const module = args.indexOf('-m');
    if (module >= 0) {
        const name = args[module + 1] ?? '';
        if (PYTHON_RUN_MODULES.has(name.split('.')[0]) || PYTHON_RUN_MODULES.has(name))
            return null;
        return PYTHON_MODULE_BUILDS.has(name) ? 'build' : 'python';
    }
    const script = args.find(a => !a.startsWith('-'));
    if (!script || !/\.py$/.test(script))
        return null;
    const after = args.slice(args.indexOf(script) + 1);
    if (after.some(a => PYTHON_RUN_ARGS.has(a)))
        return null;
    return 'python';
}

// A list such as "deploy.sh ./release make" as command names or prefixes.
function matchesList(list, line, w) {
    const text = String(line).trim();
    const normal = w.join(' ');
    return String(list ?? '').split(/[\s,]+/).filter(Boolean).some(item => w[0] === item.replace(/^.*[\\/]/, '').toLowerCase() || text.startsWith(item) || normal.startsWith(item));
}

// A build that stays running to rebuild on every change is a run command.
function watches(w) {
    return w.slice(1).some(a => /^--watch(all|-all)?(=.*)?$/i.test(a)) || (w[0] === 'tsc' && w.includes('-w'));
}

// 'build', 'python' or null. options: {builds, python, also, never} from the
// Jobs settings; builds and python default to on.
export function classifyCommand(line, options = {}) {
    const w = commandWords(line);
    if (!w.length)
        return null;
    if (matchesList(options.never, line, w))
        return null;
    if (matchesList(options.also, line, w))
        return 'build';
    if (watches(w))
        return null;
    const python = pythonKind(w);
    if (python === 'python')
        return options.python === false ? null : 'python';
    if (python === 'build' || isBuild(w))
        return options.builds === false ? null : 'build';
    return null;
}
