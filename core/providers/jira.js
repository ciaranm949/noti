// Jira Cloud: issues matching a JQL search, by default your unresolved ones.
// Atlassian Cloud only: it signs in with your email and an API token.

import {QueryParams, answerList, base64Text} from '../query.js';

const jiraDEFAULT_JQL = 'assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC';

function jiraToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function jiraSiteOf(config) {
    const site = String(config.site || '').trim().replace(/\/+$/, '');
    return /^https:\/\//.test(site) ? site : '';
}

export const jiraProvider = {
    key: 'jira',
    name: 'Jira',
    icon: 'issue',
    unit: 'issues',
    empty: 'no unresolved issues',
    poll: 120,
    required: ['site', 'email', 'token'],
    tokenUrl: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    guide: [
        'Open [your Atlassian API tokens](https://id.atlassian.com/manage-profile/security/api-tokens) and create an API token.',
        'Paste it below, with the email address of your Atlassian account.',
        'Enter your site address, for example `https://acme.atlassian.net`.',
        'Optionally change the JQL search. The default is your unresolved issues.',
    ],
    fields: [
        {key: 'site', label: 'Site address', placeholder: 'https://acme.atlassian.net'},
        {key: 'email', label: 'Email'},
        {key: 'token', label: 'API token', secret: true},
        {key: 'jql', label: 'JQL search', hint: 'Jira query language.', default: jiraDEFAULT_JQL},
    ],
    requests(config) {
        const site = jiraSiteOf(config);
        if (!site)
            throw new Error('The Jira site address must start with https://');
        const params = new QueryParams({
            jql: String(config.jql || '').trim() || jiraDEFAULT_JQL,
            fields: 'summary,status,priority,duedate',
            maxResults: '25',
        });
        return [{
            url: `${site}/rest/api/3/search/jql?${params}`,
            headers: {Authorization: `Basic ${base64Text(`${config.email}:${config.token}`)}`, Accept: 'application/json'},
        }];
    },
    parse(responses, config) {
        const site = jiraSiteOf(config);
        const day = jiraToday();
        const answer = responses[0];
        const issues = answerList(answer?.issues, answer, 'Jira');
        // Overdue issues are failed, everything else is waiting for you.
        const items = issues.filter(i => i?.key).map(issue => {
            const due = issue.fields?.duedate;
            const overdue = Boolean(due) && due < day;
            return {
                id: String(issue.key),
                title: `${issue.key} ${issue.fields?.summary ?? ''}`.trim().slice(0, 100),
                note: [issue.fields?.status?.name, overdue ? `overdue ${due}` : '', issue.fields?.priority?.name].filter(Boolean).join(' · '),
                status: overdue ? 'failed' : 'waiting',
                url: `${site}/browse/${issue.key}`,
            };
        });
        return {
            items: items.sort((a, b) => (a.status === 'failed' ? 0 : 1) - (b.status === 'failed' ? 0 : 1)),
            more: answer.isLast === false || Boolean(answer.nextPageToken),
        };
    },
};
