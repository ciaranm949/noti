// Pull requests from GitHub: checks on your own open pull requests, and
// pull requests waiting for your review. Fetched from GitHub's API with a
// personal access token, so the GitHub CLI is not needed.

export const GITHUB_API = 'https://api.github.com';
// Where a person creates the token, with the scopes Noti needs filled in:
// repo (private repositories and their checks) and read:user.
export const GITHUB_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,read:user&description=Noti';

// What to show, in the settings file under github.
export const GITHUB_DEFAULTS = {
    enabled: true,
    token: '',
    // Your own open pull requests, with their checks.
    mine: true,
    // Include your pull requests that are still drafts.
    drafts: true,
    // Pull requests other people asked you to review.
    reviewRequests: true,
    // Failed GitHub Actions runs from your recent pushes.
    actions: true,
};

export function githubOptions(config) {
    return {...GITHUB_DEFAULTS, ...(config ?? {})};
}

// The GraphQL query for the sections that are switched on.
export function githubQuery(config) {
    const options = githubOptions(config);
    const mine = `viewer {
    login
    pullRequests(states: OPEN, first: 30, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url isDraft reviewDecision
        repository { nameWithOwner }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }`;
    const reviews = `search(query: "is:open is:pr review-requested:@me archived:false", type: ISSUE, first: 30) {
    nodes { ... on PullRequest { number title url repository { nameWithOwner } } }
  }`;
    // viewer is always asked, so a bad token fails even with both sections off.
    return `query {\n  ${options.mine ? mine : 'viewer { login }'}\n  ${options.reviewRequests ? reviews : ''}\n}`;
}

const CHECK_STATES = {
    FAILURE: ['failed', 'failing'],
    ERROR: ['failed', 'failing'],
    PENDING: ['working', 'running'],
    EXPECTED: ['working', 'running'],
    SUCCESS: ['done', 'passing'],
};

// Turns the query result into list items, most urgent first. Each item has
// a status: failed, waiting (your review or changes asked), working, done.
export function parsePullRequests(data, config) {
    const options = githubOptions(config);
    if (data?.errors?.length && !data?.data)
        throw new Error(String(data.errors[0]?.message ?? 'GitHub refused the request').slice(0, 200));
    // Errors beside data, such as an organisation that needs SSO, leave some
    // pull requests out: the rest still show, and warning says why.
    const warning = data?.errors?.length ? String(data.errors[0]?.message ?? 'GitHub left some pull requests out').slice(0, 200) : '';
    const viewer = data?.data?.viewer?.pullRequests?.nodes ?? [];
    const reviews = data?.data?.search?.nodes ?? [];
    const items = [];
    for (const pr of viewer) {
        if (!pr?.url || (pr.isDraft && !options.drafts))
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
        login: data?.data?.viewer?.login ?? '',
        warning,
        working: items.filter(i => i.status === 'working').length,
        attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length,
    };
}

// Failed GitHub Actions runs. First the repositories you pushed to lately,
// then each one's recent runs by you, keeping the newest run of each
// workflow on each branch: if that one failed, it is still broken.
export const ACTIONS_REPO_COUNT = 6;

export function actionsReposUrl() {
    return `${GITHUB_API}/user/repos?sort=pushed&per_page=${ACTIONS_REPO_COUNT}&affiliation=owner,collaborator,organization_member`;
}

export function parseActionRepos(list) {
    return (Array.isArray(list) ? list : []).filter(r => r?.full_name && !r.archived).slice(0, ACTIONS_REPO_COUNT).map(r => r.full_name);
}

export function actionsRunsUrl(repo, login, now) {
    const since = new Date(now - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    return `${GITHUB_API}/repos/${repo}/actions/runs?actor=${encodeURIComponent(login)}&per_page=30&created=%3E%3D${since}`;
}

// runs: [{repo, json}] as GitHub answered.
export function parseFailedRuns(runs) {
    const items = [];
    for (const {repo, json} of runs) {
        const newest = new Map();
        for (const run of json?.workflow_runs ?? []) {
            if (!run)
                continue;
            const key = `${run.workflow_id}|${run.head_branch}`;
            if (!newest.has(key) || Date.parse(run.created_at) > Date.parse(newest.get(key).created_at))
                newest.set(key, run);
        }
        for (const run of newest.values()) {
            if (run.conclusion !== 'failure' && run.conclusion !== 'timed_out')
                continue;
            items.push({
                id: `run ${run.html_url}`, title: `${run.name ?? 'Workflow'} failed`, repo, number: run.run_number, url: run.html_url,
                status: 'failed', note: String(run.head_branch ?? 'CI').slice(0, 24),
            });
        }
    }
    return items;
}

// Adds failed runs to a pull request summary, failures first.
export function withFailedRuns(prs, runItems) {
    if (!prs || runItems.length === 0)
        return prs;
    const items = [...runItems, ...prs.items];
    const order = {failed: 0, waiting: 1, working: 2, done: 3, idle: 4};
    items.sort((a, b) => order[a.status] - order[b.status]);
    return {
        ...prs, items,
        attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length,
    };
}
