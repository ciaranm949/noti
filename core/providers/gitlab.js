// GitLab merge requests: yours, ones assigned to you, and review requests.

import {QueryParams, answerList} from '../query.js';

const gitlabPER_PAGE = 30;

export const gitlabProvider = {
    key: 'gitlab',
    name: 'GitLab',
    icon: 'prs',
    unit: 'merge requests',
    empty: 'no open merge requests',
    poll: 120,
    required: ['token'],
    tokenUrl: 'https://gitlab.com/-/user_settings/personal_access_tokens?name=Noti&scopes=read_api',
    guide: [
        'Open [your GitLab access tokens](https://gitlab.com/-/user_settings/personal_access_tokens?name=Noti&scopes=read_api). On a self hosted server, open the same page there.',
        'Create a token with the `read_api` scope and copy it.',
        'Paste it below. For a self hosted server, also change the address.',
        'To see review requests, enter your GitLab user name.',
    ],
    fields: [
        {key: 'url', label: 'GitLab address', placeholder: 'https://gitlab.com', default: 'https://gitlab.com'},
        {key: 'token', label: 'Access token', secret: true},
        {key: 'username', label: 'Your user name', hint: 'Needed for review requests.', default: ''},
        {key: 'mine', type: 'toggle', label: 'My merge requests', default: true},
        {key: 'assigned', type: 'toggle', label: 'Assigned to me', default: true},
        {key: 'reviewRequests', type: 'toggle', label: 'Review requests', default: true},
        {key: 'drafts', type: 'toggle', label: 'Include drafts', default: true},
    ],
    requests(config) {
        const base = String(config.url || 'https://gitlab.com').replace(/\/+$/, '');
        if (!/^https?:\/\//.test(base))
            throw new Error('The GitLab address must start with https://');
        const headers = {'PRIVATE-TOKEN': config.token};
        const query = extra => {
            const params = new QueryParams({state: 'opened', per_page: String(gitlabPER_PAGE), order_by: 'updated_at', ...extra});
            if (config.drafts === false)
                params.set('wip', 'no');
            return {url: `${base}/api/v4/merge_requests?${params}`, headers};
        };
        const requests = [];
        if (config.mine !== false)
            requests.push(query({scope: 'created_by_me'}));
        if (config.assigned !== false)
            requests.push(query({scope: 'assigned_to_me'}));
        if (config.reviewRequests !== false && config.username)
            requests.push(query({scope: 'all', reviewer_username: config.username}));
        // A token with no section on still gets checked.
        return requests.length > 0 ? requests : [{url: `${base}/api/v4/user`, headers}];
    },
    parse(responses, config) {
        const seen = new Map();
        const kinds = [];
        if (config.mine !== false)
            kinds.push('mine');
        if (config.assigned !== false)
            kinds.push('assigned');
        if (config.reviewRequests !== false && config.username)
            kinds.push('review');
        let more = false;
        // With no section on, the one answer is the user, which only checks the token.
        responses.slice(0, kinds.length).forEach((answer, index) => {
            const list = answerList(answer, answer, 'GitLab');
            // A full page means there may be more.
            more ||= list.length >= gitlabPER_PAGE;
            for (const mr of list) {
                if (!mr?.id || seen.has(mr.id))
                    continue;
                const kind = kinds[index];
                let status = 'waiting';
                let note = kind === 'review' ? 'review requested' : 'assigned';
                if (kind === 'mine') {
                    status = 'idle';
                    note = mr.draft || mr.work_in_progress ? 'draft' : 'open';
                }
                if (mr.has_conflicts) {
                    status = 'failed';
                    note = 'conflicts';
                }
                seen.set(mr.id, {
                    id: String(mr.id),
                    title: `${String(mr.references?.full ?? `!${mr.iid}`).split('/').pop()} ${String(mr.title ?? '')}`.trim().slice(0, 100),
                    note, status, url: mr.web_url,
                });
            }
        });
        const order = {failed: 0, waiting: 1, working: 2, idle: 3};
        return {items: [...seen.values()].sort((a, b) => order[a.status] - order[b.status]), more};
    },
};
