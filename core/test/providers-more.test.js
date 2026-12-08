import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_REQUESTS, PROVIDERS, parseProvider, providerConfigured, providerDefaults, runProvider} from '../providers.js';

function setup(key, extra = {}) {
    const provider = PROVIDERS[key];
    return {provider, config: {...providerDefaults(provider), token: 'tok', ...extra}};
}

function dayOffset(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// A fake get() that answers each request from a function and records them.
function fakeGet(answer) {
    const calls = [];
    const get = async request => {
        calls.push(request);
        return answer(request, calls.length);
    };
    return {get, calls};
}

const statuses = out => out.items.map(i => [i.id, i.status]);

test('linear posts a GraphQL query with the bare key', () => {
    const {provider, config} = setup('linear');
    const [request] = provider.requests(config);
    assert.equal(request.url, 'https://api.linear.app/graphql');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'tok');
    assert.match(JSON.parse(request.body).query, /assignedIssues/);
    const node = (id, extra) => ({id, identifier: `ENG-${id}`, title: `T${id}`, url: `https://linear.app/x/${id}`, priority: 3, dueDate: null, state: {name: 'Todo', type: 'unstarted'}, ...extra});
    const out = parseProvider(provider, [{data: {viewer: {assignedIssues: {nodes: [
        node('1'),
        node('2', {state: {name: 'In Progress', type: 'started'}}),
        node('3', {priority: 1}),
        node('4', {dueDate: dayOffset(-2)}),
        node('5', {state: {name: 'Backlog', type: 'backlog'}}),
    ]}}}}], config);
    assert.deepEqual(statuses(out), [['3', 'failed'], ['4', 'failed'], ['1', 'waiting'], ['2', 'working'], ['5', 'idle']]);
    assert.equal(out.items[0].title, 'ENG-3 T3');
});

test('jira builds a Basic auth search and flags overdue issues', () => {
    const {provider, config} = setup('jira', {site: 'https://acme.atlassian.net/', email: 'a@b.c', token: 'tok'});
    const [request] = provider.requests(config);
    const url = new URL(request.url);
    assert.equal(url.origin + url.pathname, 'https://acme.atlassian.net/rest/api/3/search/jql');
    assert.equal(url.searchParams.get('jql'), 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC');
    assert.equal(url.searchParams.get('fields'), 'summary,status,priority,duedate');
    assert.equal(url.searchParams.get('maxResults'), '25');
    assert.equal(request.headers.Authorization, `Basic ${btoa('a@b.c:tok')}`);
    assert.throws(() => provider.requests({...config, site: 'acme.atlassian.net'}), /must start with https:/);
    const out = parseProvider(provider, [{issues: [
        {key: 'AB-1', fields: {summary: 'Fine', status: {name: 'To Do'}, priority: {name: 'High'}, duedate: null}},
        {key: 'AB-2', fields: {summary: 'Late', status: {name: 'In Progress'}, duedate: dayOffset(-1)}},
    ]}], config);
    assert.deepEqual(statuses(out), [['AB-2', 'failed'], ['AB-1', 'waiting']]);
    assert.equal(out.items[1].url, 'https://acme.atlassian.net/browse/AB-1');
});

test('todoist asks the v1 filter endpoint', () => {
    const {provider, config} = setup('todoist');
    const [request] = provider.requests(config);
    const url = new URL(request.url);
    assert.equal(url.origin + url.pathname, 'https://api.todoist.com/api/v1/tasks/filter');
    assert.equal(url.searchParams.get('query'), 'today | overdue');
    assert.equal(request.headers.Authorization, 'Bearer tok');
    const out = parseProvider(provider, [{results: [
        {id: '8001', content: 'Today', due: {date: dayOffset(0)}},
        {id: '8002', content: 'Late', due: {date: dayOffset(-3)}},
        {id: '8003', content: 'Timed late', due: {date: `${dayOffset(-1)}T09:00:00`}},
    ], next_cursor: null}], config);
    assert.deepEqual(statuses(out), [['8002', 'failed'], ['8003', 'failed'], ['8001', 'waiting']]);
    assert.equal(out.items[0].url, 'https://app.todoist.com/app/task/8002');
});

test('todoist compares the local day of times written in UTC', () => {
    const {provider, config} = setup('todoist');
    const at = (days, h, m) => {
        const d = new Date();
        d.setDate(d.getDate() + days);
        d.setHours(h, m, 0, 0);
        return d.toISOString();
    };
    const out = parseProvider(provider, [{results: [
        {id: '1', content: 'Late', due: {date: at(-1, 23, 30)}},
        {id: '2', content: 'Today', due: {date: at(0, 0, 30)}},
        {id: '3', content: 'Later', due: {date: at(2, 12, 0)}},
    ]}], config);
    assert.deepEqual(out.items.map(i => [i.id, i.status, i.note.split(' ')[0]]), [['1', 'failed', 'overdue'], ['2', 'waiting', 'due'], ['3', 'waiting', 'due']]);
    assert.equal(out.items[1].note, 'due today');
    assert.notEqual(out.items[2].note, 'due today');
});

test('asana reads the user task list, follows next_page and hides tasks that are not due', async () => {
    const {provider, config} = setup('asana');
    await assert.rejects(provider.fetch({...config, workspace: 'acme'}, async () => assert.fail('no request without a workspace')), /must be a number/);
    const full = {...config, workspace: '1200'};
    const pages = [
        {data: [{gid: '1', name: 'Late', due_on: dayOffset(-1), permalink_url: 'https://app.asana.com/0/1/1'}],
            next_page: {offset: 'o', uri: 'https://app.asana.com/api/1.0/user_task_lists/77/tasks?offset=o'}},
        {data: [{gid: '9', name: 'Done', due_on: dayOffset(-1), completed: true}, {gid: '2', name: 'Today', due_on: dayOffset(0)}], next_page: null},
    ];
    const {get, calls} = fakeGet((request, n) => n === 1 ? {data: {gid: '77'}} : pages[n - 2]);
    const responses = await provider.fetch(full, get);
    assert.equal(calls.length, 3);
    const first = new URL(calls[0].url);
    assert.equal(first.origin + first.pathname, 'https://app.asana.com/api/1.0/users/me/user_task_list');
    assert.equal(first.searchParams.get('workspace'), '1200');
    const second = new URL(calls[1].url);
    assert.equal(second.origin + second.pathname, 'https://app.asana.com/api/1.0/user_task_lists/77/tasks');
    assert.equal(second.searchParams.get('completed_since'), 'now');
    assert.equal(second.searchParams.get('opt_fields'), 'name,due_on,due_at,permalink_url,completed');
    assert.equal(calls[2].url, 'https://app.asana.com/api/1.0/user_task_lists/77/tasks?offset=o');
    assert.equal(calls[0].headers.Authorization, 'Bearer tok');
    assert.equal(responses[0].data.length, 3);
    assert.deepEqual(statuses(parseProvider(provider, responses, full)), [['1', 'failed'], ['2', 'waiting']]);
    const outside = fakeGet((request, n) => n === 1 ? {data: {gid: '77'}} : {data: [], next_page: {uri: 'https://evil.example/x'}});
    await provider.fetch(full, outside.get);
    assert.equal(outside.calls.length, 2);
    const endless = fakeGet((request, n) => n === 1 ? {data: {gid: '77'}} : {data: [], next_page: {uri: 'https://app.asana.com/api/1.0/next'}});
    await provider.fetch(full, endless.get);
    assert.equal(endless.calls.length, 4);
    const timed = parseProvider(provider, [{data: [{gid: '5', name: 'Timed', due_at: new Date(Date.now() - 2 * 86400000).toISOString()}]}], full);
    assert.deepEqual(statuses(timed), [['5', 'failed']]);
    const data = [
        {gid: '1', name: 'Late', due_on: dayOffset(-1), permalink_url: 'https://app.asana.com/0/1/1'},
        {gid: '2', name: 'Today', due_on: dayOffset(0), permalink_url: 'https://app.asana.com/0/1/2'},
        {gid: '3', name: 'Later', due_on: dayOffset(5)},
        {gid: '4', name: 'Undated', due_on: null},
    ];
    assert.deepEqual(statuses(parseProvider(provider, [{data}], full)), [['1', 'failed'], ['2', 'waiting']]);
    assert.deepEqual(statuses(parseProvider(provider, [{data}], {...full, showAll: true})),
        [['1', 'failed'], ['2', 'waiting'], ['3', 'idle'], ['4', 'idle']]);
});

test('pagerduty asks for the incidents assigned to you and maps incident status', async () => {
    const {provider, config} = setup('pagerduty', {token: 'pd-key'});
    const {get, calls} = fakeGet(request => request.url.endsWith('/users/me') ? {user: {id: 'U1'}} : {incidents: []});
    await provider.fetch(config, get);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.pagerduty.com/users/me');
    assert.equal(calls[0].headers.Authorization, 'Token token=pd-key');
    assert.equal(calls[0].headers.Accept, 'application/vnd.pagerduty+json;version=2');
    const url = new URL(calls[1].url);
    assert.equal(url.origin + url.pathname, 'https://api.pagerduty.com/incidents');
    assert.deepEqual(url.searchParams.getAll('user_ids[]'), ['U1']);
    assert.deepEqual(url.searchParams.getAll('statuses[]'), ['triggered', 'acknowledged']);
    assert.equal(url.searchParams.get('limit'), '25');
    // The user id is kept, so the next poll makes one request.
    await provider.fetch(config, get);
    assert.equal(calls.length, 3);
    await assert.rejects(provider.fetch({...config, token: 'other'}, async () => ({})), /who this key belongs to/);
    const out = parseProvider(provider, [{incidents: [
        {id: 'P1', incident_number: 12, title: 'Ack', status: 'acknowledged', html_url: 'https://x.pagerduty.com/incidents/P1', service: {summary: 'API'}},
        {id: 'P2', incident_number: 13, title: 'Down', status: 'triggered', html_url: 'https://x.pagerduty.com/incidents/P2', service: {summary: 'Web'}},
        {id: 'P3', title: 'Old', status: 'resolved'},
    ]}], config);
    assert.deepEqual(statuses(out), [['P2', 'failed'], ['P1', 'waiting']]);
    assert.equal(out.items[0].title, '#13 Down');
});

test('vercel shows only the latest deployment per project', () => {
    const {provider, config} = setup('vercel', {teamId: 'team_1'});
    const [request] = provider.requests(config);
    const url = new URL(request.url);
    assert.equal(url.origin + url.pathname, 'https://api.vercel.com/v6/deployments');
    assert.equal(url.searchParams.get('limit'), '100');
    assert.equal(url.searchParams.get('target'), 'production');
    assert.equal(url.searchParams.get('teamId'), 'team_1');
    assert.equal(request.headers.Authorization, 'Bearer tok');
    const dep = (uid, name, state, created) => ({uid, name, readyState: state, state, created, url: `${name}-${uid}.vercel.app`, inspectorUrl: `https://vercel.com/acme/${name}/${uid}`, target: 'production'});
    const deployments = [
        dep('d1', 'web', 'ERROR', 300),
        dep('d2', 'web', 'READY', 200),
        dep('d3', 'api', 'BUILDING', 250),
        dep('d4', 'docs', 'READY', 100),
        dep('d5', 'old', 'CANCELED', 50),
    ];
    assert.deepEqual(statuses(parseProvider(provider, [{deployments}], config)),
        [['d1', 'failed'], ['d3', 'working'], ['d4', 'done'], ['d5', 'idle']]);
    assert.deepEqual(statuses(parseProvider(provider, [{deployments}], {...config, projects: ['docs']})), [['d4', 'done']]);
    assert.equal(provider.requests(setup('vercel').config)[0].url.includes('teamId'), false);
});

test('netlify makes one sites request and maps the published deploy', () => {
    const {provider, config} = setup('netlify');
    const requests = provider.requests(config);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://api.netlify.com/api/v1/sites?filter=all&per_page=20');
    assert.equal(requests[0].headers.Authorization, 'Bearer tok');
    const site = (id, deploy) => ({id, name: `site-${id}`, admin_url: `https://app.netlify.com/sites/site-${id}`, url: `https://site-${id}.netlify.app`, published_deploy: deploy});
    const out = parseProvider(provider, [[
        site('a', {state: 'ready', published_at: '2026-12-01T10:00:00.000Z'}),
        site('b', {state: 'error'}),
        site('c', {state: 'building'}),
        site('d', null),
    ]], config);
    assert.deepEqual(statuses(out), [['b', 'failed'], ['c', 'working'], ['a', 'done'], ['d', 'idle']]);
    assert.equal(out.items.find(i => i.id === 'a').url, 'https://app.netlify.com/sites/site-a');
});

test('notion reads the database, filters by its property type and follows next_cursor', async () => {
    const database = '0123456789abcdef0123456789abcdef';
    const {provider, config} = setup('notion', {database: '01234567-89ab-cdef-0123-456789abcdef'});
    await assert.rejects(provider.fetch({...config, database: 'nope'}, async () => assert.fail('no request')), /32 characters/);
    const properties = {Name: {type: 'title'}, Status: {type: 'status'}, Due: {type: 'date'}, Tag: {type: 'select'}, Box: {type: 'checkbox'}};
    const run = async (extra, pages = [{results: [], has_more: false}]) => {
        const fake = fakeGet((request, n) => n === 1 ? {properties} : pages[n - 2]);
        const responses = await provider.fetch({...config, ...extra}, fake.get);
        return {...fake, responses, queries: fake.calls.slice(1).map(c => JSON.parse(c.body))};
    };
    const status = await run({});
    assert.equal(status.calls[0].url, `https://api.notion.com/v1/databases/${database}`);
    assert.equal(status.calls[0].method, undefined);
    assert.equal(status.calls[0].headers.Authorization, 'Bearer tok');
    assert.ok(status.calls[0].headers['Notion-Version']);
    assert.equal(status.calls[1].url, `https://api.notion.com/v1/databases/${database}/query`);
    assert.equal(status.calls[1].method, 'POST');
    assert.deepEqual(status.queries[0], {
        page_size: 100,
        filter: {property: 'Status', status: {does_not_equal: 'Done'}},
        sorts: [{property: 'Due', direction: 'ascending'}],
    });
    assert.deepEqual((await run({propertyDone: 'Tag', doneValue: 'Closed'})).queries[0].filter, {property: 'Tag', select: {does_not_equal: 'Closed'}});
    assert.deepEqual((await run({propertyDone: 'Box', doneValue: 'true'})).queries[0].filter, {property: 'Box', checkbox: {equals: false}});
    assert.equal((await run({propertyDone: 'Name'})).queries[0].filter, undefined);
    const named = await run({propertyDue: 'Other'});
    assert.deepEqual(named.queries[0].sorts, [{property: 'Due', direction: 'ascending'}]);
    const noDate = fakeGet((request, n) => n === 1 ? {properties: {Status: {type: 'status'}}} : {results: []});
    await provider.fetch(config, noDate.get);
    assert.deepEqual(JSON.parse(noDate.calls[1].body).sorts, [{timestamp: 'last_edited_time', direction: 'descending'}]);
    const page = (id, name, state, extra = {}) => ({
        id, url: `https://www.notion.so/${id}`,
        properties: {Name: {type: 'title', title: [{plain_text: name}]}, Status: {type: 'status', status: {name: state}}},
        ...extra,
    });
    const paged = await run({}, [
        {results: [page('p1', 'Write docs', 'In progress')], has_more: true, next_cursor: 'c2'},
        {results: [page('p4', 'Plan', 'Not started')], has_more: false, next_cursor: null},
    ]);
    assert.equal(paged.queries.length, 2);
    assert.equal(paged.queries[0].start_cursor, undefined);
    assert.equal(paged.queries[1].start_cursor, 'c2');
    assert.deepEqual(statuses(parseProvider(provider, paged.responses, config)), [['p1', 'waiting'], ['p4', 'waiting']]);
    const endless = fakeGet((request, n) => n === 1 ? {properties} : {results: [], has_more: true, next_cursor: 'again'});
    await provider.fetch(config, endless.get);
    assert.equal(endless.calls.length, 4);
    const out = parseProvider(provider, [{results: [
        page('p1', 'Write docs', 'In progress'),
        page('p2', 'Ship', 'Done'),
        page('p3', 'Gone', 'Todo', {archived: true}),
        page('p4', 'Plan', 'Not started'),
    ]}], config);
    assert.deepEqual(statuses(out), [['p1', 'waiting'], ['p4', 'waiting']]);
    assert.equal(out.items[0].title, 'Write docs');
    assert.equal(out.items[0].url, 'https://www.notion.so/p1');
});

test('the new providers start unconfigured and need their fields', () => {
    for (const key of ['linear', 'jira', 'todoist', 'asana', 'pagerduty', 'vercel', 'netlify', 'notion']) {
        const {provider} = setup(key);
        assert.equal(providerConfigured(provider, providerDefaults(provider)), false, key);
    }
});

test('runProvider limits requests per poll and keeps requests() providers working', async () => {
    const sent = [];
    const send = async request => {
        sent.push(request.url);
        return {};
    };
    const greedy = {name: 'Greedy', async fetch(config, get) {
        for (let i = 0; i < 9; i++)
            await get({url: `u${i}`});
        return [{}];
    }};
    await assert.rejects(runProvider(greedy, {}, send), /more than 5 requests/);
    assert.equal(sent.length, MAX_REQUESTS);
    const plain = {name: 'Plain', requests: () => [{url: 'a'}, {url: 'b'}], parse: () => ({items: []})};
    assert.deepEqual(await runProvider(plain, {}, send), [{}, {}]);
    assert.equal(await runProvider({name: 'None', requests: () => []}, {}, send), null);
    assert.equal(await runProvider({name: 'None', fetch: async () => []}, {}, send), null);
});

test('an error answer throws with the service\'s message instead of reading as nothing to do', async () => {
    const linear = setup('linear');
    assert.throws(() => parseProvider(linear.provider, [{errors: [{message: 'Authentication required'}], data: null}], linear.config),
        /Linear: Authentication required/);
    const netlify = setup('netlify');
    assert.throws(() => parseProvider(netlify.provider, [{code: 401, message: 'Access Denied'}], netlify.config), /Netlify: Access Denied/);
    const jira = setup('jira', {site: 'https://acme.atlassian.net', email: 'a@b.c'});
    assert.throws(() => parseProvider(jira.provider, [{errorMessages: ['The JQL is wrong']}], jira.config), /Jira: The JQL is wrong/);
    for (const key of ['sentry', 'todoist', 'vercel', 'pagerduty', 'gitlab']) {
        const {provider, config} = setup(key, {organization: 'org'});
        assert.throws(() => parseProvider(provider, [{}], config), new RegExp(`${provider.name}: unexpected answer`), key);
    }
    const notion = setup('notion', {database: '0123456789abcdef0123456789abcdef'});
    await assert.rejects(notion.provider.fetch(notion.config, async () => ({object: 'error', message: 'Could not find database'})),
        /Notion: Could not find database/);
    const asana = setup('asana', {workspace: '1200'});
    await assert.rejects(asana.provider.fetch(asana.config, async (r) => (r.url.includes('user_task_list?') ? {data: {gid: '7'}} : {errors: [{message: 'Not allowed'}]})),
        /Asana: Not allowed/);
});

test('a service with more than were read says so', async () => {
    const jira = setup('jira', {site: 'https://acme.atlassian.net', email: 'a@b.c'});
    const issue = {key: 'AB-1', fields: {summary: 'x'}};
    assert.equal(parseProvider(jira.provider, [{issues: [issue], isLast: false, nextPageToken: 'n'}], jira.config).more, true);
    assert.equal(parseProvider(jira.provider, [{issues: [issue], isLast: true}], jira.config).more, false);
    const linear = setup('linear');
    assert.match(JSON.parse(linear.provider.requests(linear.config)[0].body).query, /hasNextPage/);
    assert.equal(parseProvider(linear.provider, [{data: {viewer: {assignedIssues: {nodes: [], pageInfo: {hasNextPage: true}}}}}], linear.config).more, true);
    const pagerduty = setup('pagerduty');
    assert.equal(parseProvider(pagerduty.provider, [{incidents: [], more: true}], pagerduty.config).more, true);
    const sentry = setup('sentry', {organization: 'org'});
    const issues = Array.from({length: 25}, (_, i) => ({id: String(i), level: 'error'}));
    assert.equal(parseProvider(sentry.provider, [issues], sentry.config).more, true);
    assert.equal(parseProvider(sentry.provider, [issues.slice(1)], sentry.config).more, false);
    const todoist = setup('todoist');
    assert.equal(parseProvider(todoist.provider, [{results: [], next_cursor: 'c'}], todoist.config).more, true);
    const gitlab = setup('gitlab');
    const mrs = Array.from({length: 30}, (_, i) => ({id: i + 1, iid: i + 1}));
    assert.equal(parseProvider(gitlab.provider, [mrs, []], gitlab.config).more, true);
    const asana = setup('asana', {workspace: '1200'});
    const endless = fakeGet((request, n) => (n === 1 ? {data: {gid: '77'}} : {data: [], next_page: {uri: 'https://app.asana.com/api/1.0/next'}}));
    assert.equal(parseProvider(asana.provider, await asana.provider.fetch(asana.config, endless.get), asana.config).more, true);
    const notion = setup('notion');
    const page = id => ({id, properties: {Status: {type: 'status', status: {name: 'Todo'}}}});
    const pages = Array.from({length: 26}, (_, i) => page(`p${i}`));
    assert.equal(parseProvider(notion.provider, [{results: pages}], notion.config).more, true);
    assert.equal(parseProvider(notion.provider, [{results: pages.slice(0, 25)}], notion.config).more, false);
});
