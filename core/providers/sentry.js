// Sentry: unresolved issues that need a look.

import {QueryParams, answerList} from '../query.js';

const sentryLIMIT = 25;

const sentryLEVELS = {fatal: 'failed', error: 'failed', warning: 'waiting'};

export const sentryProvider = {
    key: 'sentry',
    name: 'Sentry',
    icon: 'bug',
    unit: 'issues',
    empty: 'no unresolved issues',
    poll: 120,
    required: ['token', 'organization'],
    tokenUrl: 'https://sentry.io/settings/account/api/auth-tokens/',
    guide: [
        'Open [your Sentry auth tokens](https://sentry.io/settings/account/api/auth-tokens/) and create a personal token.',
        'Give it the `event:read` and `org:read` scopes.',
        'Paste the token below, and your organisation slug: the part after `sentry.io/organizations/` in the address bar.',
        'Optionally list projects to watch, one per line. With none, every project counts.',
    ],
    fields: [
        {key: 'token', label: 'Auth token', secret: true},
        {key: 'organization', label: 'Organisation slug', placeholder: 'my-company'},
        {key: 'host', label: 'Sentry address', placeholder: 'https://sentry.io', default: 'https://sentry.io', hint: 'Change this for a self hosted Sentry.'},
        {key: 'projects', type: 'lines', label: 'Projects', hint: 'One project slug per line. Empty means all.', default: []},
        {key: 'query', label: 'Search', hint: 'Sentry issue search.', default: 'is:unresolved'},
    ],
    requests(config) {
        const host = String(config.host || 'https://sentry.io').replace(/\/+$/, '');
        if (!/^https?:\/\//.test(host))
            throw new Error('The Sentry address must start with https://');
        const projects = (Array.isArray(config.projects) ? config.projects : []).filter(Boolean);
        const search = [config.query || 'is:unresolved', projects.length > 0 ? `project:[${projects.join(',')}]` : ''].filter(Boolean).join(' ');
        const params = new QueryParams({query: search, limit: String(sentryLIMIT), sort: 'date'});
        return [{
            url: `${host}/api/0/organizations/${encodeURIComponent(config.organization)}/issues/?${params}`,
            headers: {Authorization: `Bearer ${config.token}`},
        }];
    },
    parse(responses) {
        const list = answerList(responses[0], responses[0], 'Sentry');
        const items = list.filter(issue => issue?.id).map(issue => ({
            id: String(issue.id),
            title: String(issue.title ?? 'Issue').slice(0, 100),
            note: `${issue.count ?? '?'}× · ${issue.project?.slug ?? ''}`.replace(/ · $/, ''),
            status: sentryLEVELS[issue.level] ?? 'idle',
            url: issue.permalink,
        }));
        const order = {failed: 0, waiting: 1, idle: 2};
        // Sentry says whether there are more only in a header, so a full page counts as more.
        return {items: items.sort((a, b) => order[a.status] - order[b.status]), more: list.length >= sentryLIMIT};
    },
};
