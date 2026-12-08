import test from 'node:test';
import assert from 'node:assert/strict';
import {MAX_REQUESTS, PROVIDER_LIST, parseProvider, providerConfigured, providerDefaults, providerError, runProvider, summarizeProvider} from '../providers.js';

const fake = (extra = {}) => ({
    key: 'fake', name: 'Fake', required: ['token', 'projects'], fields: [], requests: () => [{url: 'a'}, {url: 'b'}],
    parse: responses => ({items: responses.map((r, i) => ({id: String(i), title: r, status: 'idle'}))}),
    ...extra,
});

test('a provider is configured only when switched on with every required field filled in', () => {
    const p = fake();
    assert.equal(providerConfigured(p, {token: 't', projects: ['a']}), true);
    assert.equal(providerConfigured(p, {token: 't', projects: []}), false);
    assert.equal(providerConfigured(p, {token: '  ', projects: ['a']}), false);
    assert.equal(providerConfigured(p, {token: 't'}), false);
    assert.equal(providerConfigured(p, {enabled: false, token: 't', projects: ['a']}), false);
    assert.equal(providerConfigured(p, undefined), false);
    assert.equal(providerConfigured(fake({required: []}), undefined), true);
    assert.equal(providerConfigured(fake({required: ['n']}), {n: 0}), true);
});

test('provider defaults are enabled, with toggles on unless they say otherwise and lists empty', () => {
    const d = providerDefaults({fields: [
        {key: 'a', type: 'toggle'}, {key: 'b', type: 'toggle', default: false}, {key: 'c', type: 'lines'},
        {key: 'd'}, {key: 'e', default: 'x'},
    ]});
    assert.deepEqual(d, {enabled: true, a: true, b: false, c: [], d: '', e: 'x'});
});

test('summarizeProvider counts failed and waiting as attention and working as working', () => {
    const items = ['failed', 'waiting', 'working', 'working', 'done', 'idle'].map(status => ({status}));
    const s = summarizeProvider(items);
    assert.equal(s.attention, 2);
    assert.equal(s.working, 2);
    assert.equal(s.items, items);
});

test('parseProvider keeps what parse returns on top of the counts', () => {
    const p = fake({parse: () => ({items: [{status: 'failed'}], extra: 1, attention: 9})});
    const r = parseProvider(p, [], {});
    assert.equal(r.extra, 1);
    assert.equal(r.attention, 9);
    assert.equal(r.working, 0);
});

test('runProvider sends every request and returns the responses in order', async () => {
    const seen = [];
    const out = await runProvider(fake(), {}, async r => { seen.push(r.url); return `got ${r.url}`; });
    assert.deepEqual(out, ['got a', 'got b']);
    assert.deepEqual(seen, ['a', 'b']);
});

test('runProvider asks for no more than the request limit in one poll', async () => {
    const many = fake({requests: () => Array.from({length: 20}, (_, i) => ({url: String(i)}))});
    let count = 0;
    const out = await runProvider(many, {}, async () => ++count);
    assert.equal(count, MAX_REQUESTS);
    assert.equal(out.length, MAX_REQUESTS);
});

test('runProvider returns null when there is nothing to ask', async () => {
    assert.equal(await runProvider(fake({requests: () => []}), {}, async () => 1), null);
    assert.equal(await runProvider(fake({requests: undefined, fetch: async () => []}), {}, async () => 1), null);
    assert.equal(await runProvider(fake({requests: undefined, fetch: async () => undefined}), {}, async () => 1), null);
});

test('a provider that fetches in steps can use each answer, up to the request limit', async () => {
    const p = fake({requests: undefined, fetch: async (config, get) => {
        const first = await get({url: 'first'});
        return [first, await get({url: `second-${first}`})];
    }});
    assert.deepEqual(await runProvider(p, {}, async r => r.url), ['first', 'second-first']);
    const greedy = fake({requests: undefined, fetch: async (config, get) => {
        for (let i = 0; i < MAX_REQUESTS + 1; i++)
            await get({url: String(i)});
        return ['x'];
    }});
    await assert.rejects(runProvider(greedy, {}, async () => 1), /more than 5 requests/);
});

test('a failed request reaches the caller instead of being swallowed', async () => {
    await assert.rejects(runProvider(fake(), {}, async () => { throw new Error('boom'); }), /boom/);
});

test('providerError words credentials and not found errors, and shortens the rest', () => {
    const p = {name: 'Sentry'};
    assert.equal(providerError(p, new Error('GET x answered 401')), 'Sentry rejected the credentials');
    assert.equal(providerError(p, new Error('answered 403')), 'Sentry rejected the credentials');
    assert.equal(providerError(p, new Error('answered 404')), 'Sentry could not find that address');
    assert.equal(providerError(p, new Error('answered 500')), 'answered 500');
    assert.equal(providerError(p, 'plain').length, 5);
    assert.equal(providerError(p, new Error('x'.repeat(500))).length, 160);
    assert.equal(providerError(p, undefined), 'undefined');
});

test('every real provider builds its requests from its own defaults without throwing once configured', () => {
    for (const p of PROVIDER_LIST) {
        const config = {...providerDefaults(p)};
        for (const key of p.required)
            config[key] = p.fields.find(f => f.key === key)?.type === 'lines' ? ['a'] : 'value';
        // A site address must be a full https address.
        if (p.key === 'jira')
            config.site = 'https://acme.atlassian.net';
        assert.equal(providerConfigured(p, config), true, p.key);
        if (p.requests)
            assert.ok(Array.isArray(p.requests(config)), p.key);
    }
});
