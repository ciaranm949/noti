import test from 'node:test';
import assert from 'node:assert/strict';
import {PROVIDER_LIST, PROVIDERS, parseProvider, providerConfigured, providerDefaults} from '../providers.js';
import {DEFAULT_CONFIG, SOURCES} from '../common.js';

test('every provider is described completely', () => {
    for (const p of PROVIDER_LIST) {
        assert.ok(p.name && p.icon && p.unit && p.empty && p.poll > 0, p.key);
        assert.ok(p.guide.length > 0, p.key);
        for (const key of p.required)
            assert.ok(p.fields.some(f => f.key === key), `${p.key} requires unknown field ${key}`);
        assert.ok(SOURCES[p.key].provider, p.key);
        assert.deepEqual(DEFAULT_CONFIG[p.key], providerDefaults(p));
        assert.equal(providerConfigured(p, providerDefaults(p)), false, `${p.key} starts unconfigured`);
    }
});

test('gitlab asks for the sections that are on and merges the answers', () => {
    const gitlab = PROVIDERS.gitlab;
    const config = {...providerDefaults(gitlab), token: 't', username: 'me', drafts: false};
    const requests = gitlab.requests(config);
    assert.equal(requests.length, 3);
    assert.ok(requests.every(r => r.headers['PRIVATE-TOKEN'] === 't' && r.url.includes('wip=no')));
    const mr = (id, extra = {}) => ({id, iid: id, title: `T${id}`, web_url: `https://x/${id}`, references: {full: `g/p!${id}`}, ...extra});
    const out = parseProvider(gitlab, [[mr(1)], [mr(1), mr(2)], [mr(3, {has_conflicts: true})]], config);
    assert.deepEqual(out.items.map(i => [i.id, i.status]), [['3', 'failed'], ['2', 'waiting'], ['1', 'idle']]);
    assert.equal(out.attention, 2);
});

test('sentry builds the search and maps levels', () => {
    const sentry = PROVIDERS.sentry;
    const config = {...providerDefaults(sentry), token: 't', organization: 'org', projects: ['a', 'b']};
    const [request] = sentry.requests(config);
    assert.match(decodeURIComponent(request.url.replace(/\+/g, " ")), /organizations\/org\/issues\/\?query=is:unresolved project:\[a,b\]/);
    const out = parseProvider(sentry, [[
        {id: '1', title: 'Boom', level: 'error', count: '5', project: {slug: 'a'}, permalink: 'https://s/1'},
        {id: '2', title: 'Hm', level: 'info', count: '1'},
    ]], config);
    assert.deepEqual(out.items.map(i => i.status), ['failed', 'idle']);
    assert.equal(out.attention, 1);
});
