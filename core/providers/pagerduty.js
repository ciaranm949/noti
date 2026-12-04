// PagerDuty: incidents that are triggered or acknowledged.
// Triggered is failed (nobody has picked it up); acknowledged is waiting.

const pagerdutySTATUS = {triggered: 'failed', acknowledged: 'waiting'};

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
    requests(config) {
        const params = new URLSearchParams();
        params.append('statuses[]', 'triggered');
        params.append('statuses[]', 'acknowledged');
        params.set('limit', '25');
        return [{
            url: `https://api.pagerduty.com/incidents?${params}`,
            headers: {
                Authorization: `Token token=${config.token}`,
                Accept: 'application/vnd.pagerduty+json;version=2',
            },
        }];
    },
    parse(responses) {
        const list = Array.isArray(responses[0]?.incidents) ? responses[0].incidents : [];
        const items = list.filter(i => i?.id && pagerdutySTATUS[i.status]).map(incident => ({
            id: String(incident.id),
            title: `${incident.incident_number ? `#${incident.incident_number} ` : ''}${incident.title ?? incident.summary ?? 'Incident'}`.slice(0, 100),
            note: [incident.status, incident.service?.summary].filter(Boolean).join(' · '),
            status: pagerdutySTATUS[incident.status],
            url: incident.html_url,
        }));
        return {items: items.sort((a, b) => (a.status === 'failed' ? 0 : 1) - (b.status === 'failed' ? 0 : 1))};
    },
};
