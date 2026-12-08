// Vercel: the latest production deployment of each project.
// ERROR is failed, BUILDING, QUEUED and INITIALIZING are working, READY is
// done. Anything else (canceled, blocked) is idle.
//
// The deployments list is v6 here; Vercel's docs now show v7 with the same
// fields we read.

import {QueryParams, answerList} from '../query.js';

const vercelSTATES = {
    ERROR: 'failed',
    BUILDING: 'working', QUEUED: 'working', INITIALIZING: 'working',
    READY: 'done',
};

export const vercelProvider = {
    key: 'vercel',
    name: 'Vercel',
    icon: 'deploy',
    unit: 'projects',
    empty: 'no deployments',
    poll: 60,
    required: ['token'],
    tokenUrl: 'https://vercel.com/account/settings/tokens',
    guide: [
        'Open [your Vercel tokens](https://vercel.com/account/settings/tokens) and create a token.',
        'Paste it below.',
        'For a team, enter its team ID (from the team settings page, `team_...`).',
        'Optionally list projects to watch, one per line. With none, every project shows.',
    ],
    fields: [
        {key: 'token', label: 'Access token', secret: true},
        {key: 'teamId', label: 'Team ID', hint: 'Leave empty for a personal account.', default: ''},
        {key: 'projects', type: 'lines', label: 'Projects', hint: 'One project name per line. Empty means all.', default: []},
    ],
    requests(config) {
        // Production only, so a failed preview does not mark the project failed.
        const params = new QueryParams({limit: '100', target: 'production'});
        if (String(config.teamId ?? '').trim())
            params.set('teamId', String(config.teamId).trim());
        return [{
            url: `https://api.vercel.com/v6/deployments?${params}`,
            headers: {Authorization: `Bearer ${config.token}`},
        }];
    },
    parse(responses, config) {
        const list = answerList(responses[0]?.deployments, responses[0], 'Vercel');
        const watch = (Array.isArray(config.projects) ? config.projects : []).filter(Boolean);
        const latest = new Map();
        for (const d of [...list].filter(Boolean).sort((a, b) => (b.created ?? 0) - (a.created ?? 0))) {
            const project = d?.name;
            if (!project || latest.has(project) || (watch.length > 0 && !watch.includes(project)))
                continue;
            latest.set(project, d);
        }
        const items = [...latest.values()].map(d => {
            const state = d.readyState ?? d.state;
            return {
                id: String(d.uid ?? d.id),
                title: String(d.name).slice(0, 100),
                note: [state?.toLowerCase(), d.target].filter(Boolean).join(' · '),
                status: vercelSTATES[state] ?? 'idle',
                url: d.inspectorUrl || (d.url ? `https://${d.url}` : undefined),
            };
        });
        const order = {failed: 0, working: 1, done: 2, idle: 3};
        return {items: items.sort((a, b) => order[a.status] - order[b.status])};
    },
};
