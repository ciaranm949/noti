// Linear: issues assigned to you that are not completed or canceled.
//
// Status: urgent priority (1) or past its due date is failed, an issue in a
// started state is working, backlog issues are idle, and the rest (triage,
// unstarted) are waiting for you.

import {answerError, answerList} from '../query.js';

const linearQUERY = `query Assigned {
  viewer {
    assignedIssues(first: 25, orderBy: updatedAt, filter: {state: {type: {nin: ["completed", "canceled"]}}}) {
      nodes { id identifier title url priority dueDate state { name type } }
      pageInfo { hasNextPage }
    }
  }
}`;

function linearToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export const linearProvider = {
    key: 'linear',
    name: 'Linear',
    icon: 'issue',
    unit: 'issues',
    empty: 'no open issues assigned to you',
    poll: 120,
    required: ['token'],
    tokenUrl: 'https://linear.app/settings/account/security',
    guide: [
        'Open [your Linear security settings](https://linear.app/settings/account/security).',
        'Under Personal API keys, create a key with read access and copy it.',
        'Paste it below. Issues assigned to you that are not done show up here.',
    ],
    fields: [
        {key: 'token', label: 'Personal API key', secret: true},
    ],
    requests(config) {
        return [{
            url: 'https://api.linear.app/graphql',
            method: 'POST',
            // Personal API keys are sent as they are, with no Bearer prefix.
            headers: {Authorization: config.token, 'Content-Type': 'application/json'},
            body: JSON.stringify({query: linearQUERY}),
        }];
    },
    parse(responses) {
        // Linear answers query errors with status 200 and an errors list.
        const answer = responses[0];
        if (answer?.errors?.length)
            throw answerError(answer, 'Linear');
        const issues = answer?.data?.viewer?.assignedIssues;
        const nodes = answerList(issues?.nodes, answer, 'Linear');
        const day = linearToday();
        const items = nodes.filter(i => i?.id).map(issue => {
            const overdue = Boolean(issue.dueDate) && issue.dueDate < day;
            let status = 'waiting';
            if (issue.priority === 1 || overdue)
                status = 'failed';
            else if (issue.state?.type === 'started')
                status = 'working';
            else if (issue.state?.type === 'backlog')
                status = 'idle';
            const note = [issue.state?.name, overdue ? `overdue ${issue.dueDate}` : '', issue.priority === 1 ? 'urgent' : '']
                .filter(Boolean).join(' · ');
            return {
                id: String(issue.id),
                title: `${issue.identifier ?? ''} ${issue.title ?? ''}`.trim().slice(0, 100),
                note, status, url: issue.url,
            };
        });
        const order = {failed: 0, waiting: 1, working: 2, idle: 3};
        return {items: items.sort((a, b) => order[a.status] - order[b.status]), more: issues.pageInfo?.hasNextPage === true};
    },
};
