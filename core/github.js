// Pull requests from GitHub: checks on your own open pull requests, and
// pull requests waiting for your review. Fetched with the GitHub CLI.

export const GITHUB_QUERY = `query {
  viewer {
    pullRequests(states: OPEN, first: 30, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url isDraft reviewDecision
        repository { nameWithOwner }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
  search(query: "is:open is:pr review-requested:@me archived:false", type: ISSUE, first: 30) {
    nodes { ... on PullRequest { number title url repository { nameWithOwner } } }
  }
}`;

const CHECK_STATES = {
    FAILURE: ['failed', 'failing'],
    ERROR: ['failed', 'failing'],
    PENDING: ['working', 'running'],
    EXPECTED: ['working', 'running'],
    SUCCESS: ['done', 'passing'],
};

// Turns the query result into list items, most urgent first. Each item has
// a status: failed, waiting (your review or changes asked), working, done.
export function parsePullRequests(data) {
    const viewer = data?.data?.viewer?.pullRequests?.nodes ?? [];
    const reviews = data?.data?.search?.nodes ?? [];
    const items = [];
    for (const pr of viewer) {
        if (!pr?.url)
            continue;
        const rollup = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
        let [status, note] = CHECK_STATES[rollup] ?? ['idle', pr.isDraft ? 'draft' : 'open'];
        if (pr.reviewDecision === 'CHANGES_REQUESTED' && status !== 'failed')
            [status, note] = ['waiting', 'changes asked'];
        else if (pr.reviewDecision === 'APPROVED' && status === 'done')
            note = 'approved';
        items.push({id: pr.url, title: `${pr.title}`, repo: pr.repository?.nameWithOwner ?? '', number: pr.number, url: pr.url, status, note});
    }
    for (const pr of reviews) {
        if (!pr?.url)
            continue;
        items.push({id: `review ${pr.url}`, title: pr.title, repo: pr.repository?.nameWithOwner ?? '', number: pr.number, url: pr.url, status: 'waiting', note: 'review'});
    }
    const order = {failed: 0, waiting: 1, working: 2, done: 3, idle: 4};
    items.sort((a, b) => order[a.status] - order[b.status]);
    return {
        items,
        working: items.filter(i => i.status === 'working').length,
        attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length,
    };
}
