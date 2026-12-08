// Netlify: the published deploy of each of your sites.
//
// One request only: GET /api/v1/sites returns each site's `published_deploy`.
// That is the deploy that is live, so a build that failed after it is not
// visible here. A published deploy that is ready is done, one still building
// is working, and one in an error state is failed. Sites that have never
// published are idle.

import {answerList} from '../query.js';

const netlifySTATES = {
    ready: 'done',
    error: 'failed',
    building: 'working', enqueued: 'working', processing: 'working', uploading: 'working', new: 'working', pending_review: 'working',
};

export const netlifyProvider = {
    key: 'netlify',
    name: 'Netlify',
    icon: 'deploy',
    unit: 'sites',
    empty: 'no sites',
    poll: 120,
    required: ['token'],
    tokenUrl: 'https://app.netlify.com/user/applications#personal-access-tokens',
    guide: [
        'Open [your Netlify applications](https://app.netlify.com/user/applications#personal-access-tokens).',
        'Under Personal access tokens, create a token and copy it.',
        'Paste it below. Your 20 most recent sites show up here.',
    ],
    fields: [
        {key: 'token', label: 'Personal access token', secret: true},
    ],
    requests(config) {
        return [{
            url: 'https://api.netlify.com/api/v1/sites?filter=all&per_page=20',
            headers: {Authorization: `Bearer ${config.token}`},
        }];
    },
    parse(responses) {
        const list = answerList(responses[0], responses[0], 'Netlify');
        const items = list.filter(s => s?.id).map(site => {
            const deploy = site.published_deploy;
            const published = String(deploy?.published_at ?? '').slice(0, 10);
            return {
                id: String(site.id),
                title: String(site.name ?? site.id).slice(0, 100),
                note: deploy ? [deploy.state, published && `published ${published}`].filter(Boolean).join(' · ') : 'not published',
                status: deploy ? (netlifySTATES[deploy.state] ?? 'idle') : 'idle',
                url: site.admin_url ?? site.url,
            };
        });
        const order = {failed: 0, working: 1, done: 2, idle: 3};
        return {items: items.sort((a, b) => order[a.status] - order[b.status])};
    },
};
