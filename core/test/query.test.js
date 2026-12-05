import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {QueryParams, base64Text} from '../query.js';

test('a query string matches URLSearchParams', () => {
    const values = {jql: 'assignee = currentUser() AND status != Done', fields: 'a,b', n: 25};
    assert.equal(new QueryParams(values).toString(), new URLSearchParams(values).toString());
    const p = new QueryParams();
    p.append('ids[]', 'x y');
    p.append('ids[]', 'é&');
    p.set('limit', '5');
    p.set('limit', '25');
    const q = new URLSearchParams();
    q.append('ids[]', 'x y');
    q.append('ids[]', 'é&');
    q.set('limit', '25');
    assert.equal(`${p}`, `${q}`);
});

test('Base64 matches btoa, and handles text beyond Latin 1', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'me@example.com:token123'])
        assert.equal(base64Text(text), btoa(text));
    assert.equal(base64Text('Zoë:ключ'), Buffer.from('Zoë:ключ').toString('base64'));
});

test('shared code uses no globals that GNOME Shell lacks', () => {
    const dir = path.join(import.meta.dirname, '..');
    const files = [...fs.readdirSync(dir).map(f => path.join(dir, f)), ...fs.readdirSync(path.join(dir, 'providers')).map(f => path.join(dir, 'providers', f))]
        .filter(f => f.endsWith('.js') && !f.endsWith('query.js'));
    for (const file of files) {
        const text = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(text, /\bnew URL\(|\bURLSearchParams\b|\bbtoa\(|\batob\(/, file);
    }
});
