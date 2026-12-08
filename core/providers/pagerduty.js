// PagerDuty: incidents assigned to you that are triggered or acknowledged.
// Triggered is failed (nobody has picked it up); acknowledged is waiting.

import {QueryParams, answerList} from '../query.js';

const pagerdutySTATUS = {triggered: 'failed', acknowledged: 'waiting'};

// User ids by token, for the session.
const pagerdutyUSERS = new Map();

export const pagerdutyProvider = {
    key: 'pagerduty',
    name: 'PagerDuty',
    icon: 'alert',
    unit: 'incidents',
    empty: 'no open incidents',
    poll: 60,
    required: ['token'],
    tokenUrl: 'https://support.pagerduty.com/main/docs/api-access-keys',
    guide: [
        'Open [the PagerDuty API access keys guide](https://support.pagerduty.com/main/docs/api-access-keys).',
        'In PagerDuty, go to Integrations, then API Access Keys, and create a key with Read-only API Key ticked.',
        'Paste the key below.',
    ],
    fields: [
        {key: 'token', label: 'REST API key', secret: true},
    ],
    // The user id comes from GET /users/me and is kept for the session, one
    // per token, so each poll after the first makes a single request.
    async fetch(config, get) {
        const headers = {
            Authorization: `Token token=${config.token}`,
            Accept: 'application/vnd.pagerduty+json;version=2',
        };
        let id = pagerdutyUSERS.get(config.token);
        if (!id) {
            const me = await get({url: 'https://api.pagerduty.com/users/me', headers});
            id = me?.user?.id;
            if (!id)
                throw new Error('PagerDuty did not say who this key belongs to');
            pagerdutyUSERS.set(config.token, id);
        }
        const params = new QueryParams();
        params.append('user_ids[]', id);
        params.append('statuses[]', 'triggered');
        params.append('statuses[]', 'acknowledged');
        params.set('limit', '25');
        return [await get({url: `https://api.pagerduty.com/incidents?${params}`, headers})];
    },
    parse(responses) {
        const list = answerList(responses[0]?.incidents, responses[0], 'PagerDuty');
        const items = list.filter(i => i?.id && pagerdutySTATUS[i.status]).map(incident => ({
            id: String(incident.id),
            title: `${incident.incident_number ? `#${incident.incident_number} ` : ''}${incident.title ?? incident.summary ?? 'Incident'}`.slice(0, 100),
            note: [incident.status, incident.service?.summary].filter(Boolean).join(' · '),
            status: pagerdutySTATUS[incident.status],
            url: incident.html_url,
        }));
        return {items: items.sort((a, b) => (a.status === 'failed' ? 0 : 1) - (b.status === 'failed' ? 0 : 1)), more: responses[0].more === true};
    },
};
