import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyCommand, commandWords} from '../shelljobs.js';

const BUILDS = [
    'npm install', 'npm i', 'npm ci', 'npm test', 'npm run build', 'npm run build:prod', 'npm run test:unit', 'npm run lint', 'npm run typecheck',
    'pnpm install', 'pnpm build', 'pnpm run test', 'yarn', 'yarn build', 'yarn test', 'bun install', 'bun run build', 'bun test',
    'npx tsc', 'tsc -p .', 'npx vite build', 'next build', 'npx jest', 'npx vitest run', 'npx playwright test', 'npx eslint .', 'turbo build',
    'pytest', 'pytest -x tests/', 'python -m pytest', 'python3 -m build', 'pip install -r requirements.txt', 'uv sync', 'uv pip install x',
    'poetry install', 'tox', 'mypy src', 'uv run pytest', 'poetry run pytest',
    'cargo build --release', 'cargo test', 'cargo clippy', 'go build ./...', 'go test ./...', 'zig build',
    'make', 'make -j8 all', 'cmake --build build', 'ninja', 'meson compile -C build', 'bazel test //...',
    './gradlew build', 'gradle test', 'mvn package', './mvnw clean install', 'dotnet build', 'dotnet test',
    'swift build', 'xcodebuild -scheme App', 'pod install', 'bundle install', 'rake', 'bundle exec rspec', 'composer install',
    'mix test', 'flutter build apk', 'dart test', 'docker build -t app .', 'docker compose build', 'docker-compose build',
    'terraform apply', 'brew upgrade', 'git clone https://example.com/x.git',
    'FOO=1 npm run build', 'sudo make install', 'time cargo build', 'cd app && npm run build', 'cd app; make',
];
const PYTHON = ['python script.py', 'python3 train.py --epochs 3', 'python -u job.py', 'py tool.py', 'python3 -m mypackage.task', 'uv run python main.py'];
const NOT_JOBS = [
    'npm run dev', 'npm start', 'npm run start', 'npm run serve', 'pnpm dev', 'yarn dev', 'bun run dev', 'npx vite', 'next dev',
    'cargo run', 'go run .', 'docker run -it ubuntu', 'docker compose up', 'rails server', 'rails s', 'bin/rails s',
    'python manage.py runserver', 'python -m http.server', 'python -m flask run', 'uvicorn app:app', 'gunicorn app:app',
    'flask run', 'streamlit run app.py', 'python', 'python3', 'ipython', 'jupyter lab',
    'sleep 15', 'ls -la', 'vim file.txt', 'ssh box', 'git status', 'git push', 'top', 'claude', 'cd src', '',
];

test('build, test and install commands for common languages are jobs', () => {
    for (const line of BUILDS)
        assert.equal(classifyCommand(line), 'build', line);
});

test('Python scripts are jobs of their own kind', () => {
    for (const line of PYTHON)
        assert.equal(classifyCommand(line), 'python', line);
});

test('run commands, servers, shells and everything else are not jobs', () => {
    for (const line of NOT_JOBS)
        assert.equal(classifyCommand(line), null, line);
});

test('the options turn kinds off, add commands and leave commands out', () => {
    assert.equal(classifyCommand('npm run build', {builds: false}), null);
    assert.equal(classifyCommand('python x.py', {python: false}), null);
    assert.equal(classifyCommand('./deploy.sh prod', {also: 'deploy.sh'}), 'build');
    assert.equal(classifyCommand('rsync -a a b', {also: ''}), 'build');
    assert.equal(classifyCommand('make', {never: 'make'}), null);
    assert.equal(classifyCommand('npm run build', {never: 'npm run build'}), null);
    assert.equal(classifyCommand('npm run build:docs', {never: 'npm run build:docs, foo'}), null);
});

test('wrappers, variables, runners and paths are looked through', () => {
    assert.deepEqual(commandWords('A=1 B=2 sudo -E time ./gradlew build'), ['gradlew', 'build']);
    assert.deepEqual(commandWords('cd x && export Y=1 && npx tsc'), ['tsc']);
    assert.deepEqual(commandWords('"my tool" --flag'), ['my tool', '--flag']);
});

test('a terminal build shows once it has run long enough, then finishes with its time', async () => {
    const {reportJob, summarizeJobs, expireJobs} = await import('../jobs.js');
    const jobs = new Map();
    const shell = (status, at, extra = {}) => reportJob(jobs, {id: 'shell-1-1', title: 'npm run build', status, source: 'shell', started: 1000, ...extra}, {}, at * 1000);
    // Reported at 2 seconds: kept, but hidden until 5.
    const working = shell('working', 1002, {notify: false});
    assert.equal(working.showIn, 3000);
    assert.equal(summarizeJobs(jobs).jobs.length, 0);
    assert.ok(expireJobs(jobs, 1005 * 1000));
    assert.equal(summarizeJobs(jobs).jobs.length, 1);
    const done = shell('done', 1083);
    assert.deepEqual(done.notice, ['npm run build finished', 'took 1m 23s']);
    assert.equal(jobs.get('shell-1-1').title, 'npm run build');
});

test('a terminal command that is not a build, or ends quickly, is dropped', async () => {
    const {reportJob} = await import('../jobs.js');
    const jobs = new Map();
    reportJob(jobs, {id: 'shell-1-2', title: 'npm run dev', source: 'shell', started: 0}, {}, 60000);
    assert.equal(jobs.size, 0);
    reportJob(jobs, {id: 'shell-1-3', title: 'make', source: 'shell', started: 0}, {}, 2000);
    assert.equal(jobs.size, 1);
    const quick = reportJob(jobs, {id: 'shell-1-3', title: 'make', status: 'failed', source: 'shell', started: 0}, {}, 3000);
    assert.equal(jobs.size, 0);
    assert.equal(quick.notice, null);
    // A script's own report is never judged.
    reportJob(jobs, {id: 'deploy', title: 'anything at all'}, {}, 0);
    assert.equal(jobs.size, 1);
});

test('notify, keep and clear follow the Jobs settings', async () => {
    const {reportJob} = await import('../jobs.js');
    const jobs = new Map();
    const finish = (id, status, settings) => reportJob(jobs, {id, title: id, status}, settings, 0).notice;
    assert.equal(finish('a', 'done', {notify: 'failed'}), null);
    assert.deepEqual(finish('b', 'failed', {notify: 'failed'}), ['b failed', '']);
    assert.equal(finish('c', 'failed', {notify: 'off'}), null);
    reportJob(jobs, {id: 'd', title: 'd', status: 'done'}, {keepHours: 2}, 0);
    assert.equal(jobs.get('d').expires, 2 * 3600 * 1000);
    reportJob(jobs, {id: 'running'}, {}, 0);
    assert.equal(reportJob(jobs, {clearFinished: true}, {}, 0).changed, true);
    assert.deepEqual([...jobs.keys()], ['running']);
    assert.equal(reportJob(jobs, {clear: 'running'}, {}, 0).changed, true);
    assert.ok(reportJob(jobs, null, {}, 0).error);
});

test('reports from hooks older than 0.5.25 are judged the same way', async () => {
    const {reportJob} = await import('../jobs.js');
    const jobs = new Map();
    reportJob(jobs, {id: 'shell-1-1', title: 'cd x && claude --resume abc', detail: '/x'}, {}, 0);
    reportJob(jobs, {id: 'shell-1-2', title: 'make all', detail: '/x'}, {}, 0);
    assert.deepEqual([...jobs.keys()], ['shell-1-2']);
    reportJob(jobs, {id: 'shell-1-2', title: 'make all', status: 'done'}, {}, 1000);
    assert.equal(jobs.get('shell-1-2').status, 'done');
});

test('stored terminal commands that are not jobs are dropped', async () => {
    const {dropUntrackedShellJobs} = await import('../jobs.js');
    const jobs = new Map([['shell-1-1', {title: 'claude --resume x'}], ['shell-1-2', {title: 'cargo test'}], ['deploy', {title: 'whatever'}]]);
    assert.equal(dropUntrackedShellJobs(jobs, {}), true);
    assert.deepEqual([...jobs.keys()], ['shell-1-2', 'deploy']);
});

test('a build in watch mode is a run command', () => {
    for (const line of ['jest --watch', 'npm test -- --watchAll', 'tsc -w', 'tsc --watch', 'webpack --watch', 'vite build --watch'])
        assert.equal(classifyCommand(line), null, line);
    assert.equal(classifyCommand('make -w all'), 'build');
});

test('Windows paths and .exe names are looked through, and lists match the command as run', () => {
    assert.equal(classifyCommand('"C:\\Program Files\\Git\\usr\\bin\\Make.exe" -j4'), 'build');
    assert.equal(classifyCommand('C:\\tools\\MSBuild.exe app.sln'), 'build');
    assert.equal(classifyCommand('/opt/x/bin/tool --go', {also: 'tool --go'}), 'build');
    assert.equal(classifyCommand('/usr/bin/make', {never: 'make'}), null);
});
