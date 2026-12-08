import assert from 'node:assert/strict';
import {test} from 'node:test';

import {expireJobs, parseJob, seeJob, setJob, summarizeJobs} from '../jobs.js';
import {actionsRunsUrl, githubQuery, parseActionRepos, parseFailedRuns, parsePullRequests, withFailedRuns} from '../github.js';
import {jenkinsUrls, parseJenkins} from '../jenkins.js';
import {dueTasks} from '../ticktick.js';

test('jobs: report, finish, see and expire', () => {
    const jobs = new Map();
    const a = parseJob({id: 'build', title: 'Nightly build'}, 0);
    setJob(jobs, a.job, {id: 'build', title: 'Nightly build'});
    assert.equal(summarizeJobs(jobs).working, 1);
    const b = parseJob({id: 'build', status: 'failed'}, 1000);
    setJob(jobs, b.job, {id: 'build', status: 'failed'});
    const summary = summarizeJobs(jobs);
    assert.equal(summary.jobs[0].title, 'Nightly build');
    assert.equal(summary.attention, 1);
    assert.equal(seeJob(jobs, 'build'), true);
    assert.equal(jobs.size, 0);
    setJob(jobs, parseJob({id: 'x', status: 'done'}, 0).job, {});
    assert.equal(expireJobs(jobs, 25 * 3600 * 1000), true);
    assert.equal(jobs.size, 0);
});

test('jobs: bad input is refused', () => {
    assert.ok(parseJob({id: 'has space'}, 0).error);
    assert.ok(parseJob({id: 'a', status: 'nope'}, 0).error);
    assert.ok(parseJob({id: 'a', url: 'javascript:alert(1)'}, 0).error);
    assert.ok(parseJob(null, 0).error);
});

test('github: failing checks and review requests need attention', () => {
    const data = {data: {
        viewer: {pullRequests: {nodes: [
            {number: 1, title: 'Fix', url: 'u1', reviewDecision: null, repository: {nameWithOwner: 'o/r'}, commits: {nodes: [{commit: {statusCheckRollup: {state: 'FAILURE'}}}]}},
            {number: 2, title: 'Add', url: 'u2', reviewDecision: 'APPROVED', repository: {nameWithOwner: 'o/r'}, commits: {nodes: [{commit: {statusCheckRollup: {state: 'SUCCESS'}}}]}},
            {number: 3, title: 'Wip', url: 'u3', reviewDecision: null, repository: {nameWithOwner: 'o/r'}, commits: {nodes: [{commit: {statusCheckRollup: {state: 'PENDING'}}}]}},
        ]}},
        search: {nodes: [{number: 9, title: 'Review me', url: 'u9', repository: {nameWithOwner: 'o/x'}}]},
    }};
    const result = parsePullRequests(data);
    assert.deepEqual(result.items.map(i => [i.number, i.status, i.note]),
        [[1, 'failed', 'failing'], [9, 'waiting', 'review'], [3, 'working', 'running'], [2, 'done', 'approved']]);
    assert.equal(result.attention, 2);
    assert.equal(result.working, 1);
});

test('jenkins: urls and statuses', () => {
    assert.deepEqual(jenkinsUrls({url: 'http://j:8080/', jobs: ['team/app build']}),
        ['http://j:8080/job/team/job/app%20build/api/json?tree=name,fullName,url,color,lastBuild[number,result,building,url]']);
    assert.equal(jenkinsUrls({url: 'http://j:8080'}).length, 1);
    assert.deepEqual(jenkinsUrls({url: 'ftp://x'}), []);
    const result = parseJenkins([{jobs: [
        {name: 'a', url: 'ua', color: 'blue'},
        {name: 'b', url: 'ub', color: 'red'},
        {name: 'c', url: 'uc', color: 'blue_anime', lastBuild: {building: true, url: 'uc/5'}},
        {name: 'folder', url: 'uf'},
    ]}]);
    assert.deepEqual(result.items.map(i => [i.title, i.status]), [['b', 'failed'], ['c', 'working'], ['a', 'done']]);
    assert.equal(result.items[1].url, 'uc/5');
});

test('ticktick: due today and overdue tasks', () => {
    const now = Date.parse('2026-12-04T12:00:00Z');
    const end = Date.parse('2026-12-05T00:00:00Z');
    const projects = [{project: {name: 'Ash'}, tasks: [
        {id: '1', projectId: 'p', title: 'Overdue', status: 0, dueDate: '2026-12-03T09:00:00.000+0000'},
        {id: '2', projectId: 'p', title: 'Later today', status: 0, dueDate: '2026-12-04T15:00:00.000+0000'},
        {id: '3', projectId: 'p', title: 'Tomorrow', status: 0, dueDate: '2026-12-05T09:00:00.000+0000'},
        {id: '4', projectId: 'p', title: 'Done', status: 2, dueDate: '2026-12-03T09:00:00.000+0000'},
        {id: '5', projectId: 'p', title: 'No date', status: 0},
    ]}];
    const result = dueTasks(projects, now, end);
    assert.deepEqual(result.items.map(i => [i.title, i.status]), [['Overdue', 'failed'], ['Later today', 'waiting']]);
    assert.equal(result.overdue, 1);
});

test('ticktick: an all-day task due today is not overdue on the day the clocks go back', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'Europe/Warsaw';
    try {
        // 25 October 2026 is 25 hours long in Warsaw: it starts at 22:00 UTC the day before.
        const now = Date.parse('2026-10-25T11:00:00Z');
        const end = Date.parse('2026-10-25T23:00:00Z');
        const projects = [{project: {name: 'Ash'}, tasks: [
            {id: '1', projectId: 'p', title: 'Today', status: 0, isAllDay: true, dueDate: '2026-10-24T22:00:00.000+0000'},
            {id: '2', projectId: 'p', title: 'Yesterday', status: 0, isAllDay: true, dueDate: '2026-10-23T22:00:00.000+0000'},
        ]}];
        assert.deepEqual(dueTasks(projects, now, end).items.map(i => [i.title, i.status]), [['Yesterday', 'failed'], ['Today', 'waiting']]);
    } finally {
        if (saved === undefined)
            delete process.env.TZ;
        else
            process.env.TZ = saved;
    }
});

test('github: errors beside data keep the pull requests and give a warning', () => {
    const data = {data: {viewer: {login: 'me', pullRequests: {nodes: [
        {number: 1, title: 'Ready', url: 'u1', isDraft: false, repository: {nameWithOwner: 'a/b'}},
    ]}}}, errors: [{message: 'Resource protected by organization SAML enforcement'}]};
    const result = parsePullRequests(data);
    assert.equal(result.items.length, 1);
    assert.match(result.warning, /SAML/);
    assert.equal(parsePullRequests({data: data.data}).warning, '');
});

test('github: drafts, review requests and bad tokens follow the settings', () => {
    const data = {data: {
        viewer: {pullRequests: {nodes: [
            {number: 1, title: 'Ready', url: 'u1', isDraft: false, repository: {nameWithOwner: 'a/b'}},
            {number: 2, title: 'Wip', url: 'u2', isDraft: true, repository: {nameWithOwner: 'a/b'}},
        ]}},
        search: {nodes: [{number: 3, title: 'Look', url: 'u3', repository: {nameWithOwner: 'a/c'}}]},
    }};
    assert.equal(parsePullRequests(data).items.length, 3);
    assert.deepEqual(parsePullRequests(data, {drafts: false}).items.map(i => i.number).sort(), [1, 3]);
    assert.ok(!/review-requested/.test(githubQuery({reviewRequests: false})));
    assert.ok(!/pullRequests/.test(githubQuery({mine: false})));
    assert.ok(/pullRequests/.test(githubQuery({})) && /review-requested/.test(githubQuery({})));
    assert.throws(() => parsePullRequests({errors: [{message: 'Bad credentials'}]}), /Bad credentials/);
});

test('github actions: only the newest run of a workflow that failed counts', () => {
    assert.deepEqual(parseActionRepos([{full_name: 'a/b'}, {full_name: 'a/old', archived: true}, {}]), ['a/b']);
    assert.match(actionsRunsUrl('a/b', 'me', Date.parse('2026-12-04T00:00:00Z')), /actor=me.*created=%3E%3D2026-12-02/);
    const runs = [{repo: 'a/b', json: {workflow_runs: [
        {workflow_id: 1, head_branch: 'main', created_at: '2026-12-04T10:00:00Z', conclusion: 'failure', name: 'Build', html_url: 'https://github.com/a/b/actions/runs/2', run_number: 2},
        {workflow_id: 1, head_branch: 'main', created_at: '2026-12-04T09:00:00Z', conclusion: 'success', name: 'Build', html_url: 'https://github.com/a/b/actions/runs/1', run_number: 1},
        {workflow_id: 2, head_branch: 'main', created_at: '2026-12-04T08:00:00Z', conclusion: 'failure', name: 'Lint', html_url: 'https://github.com/a/b/actions/runs/3', run_number: 3},
        {workflow_id: 2, head_branch: 'main', created_at: '2026-12-04T11:00:00Z', conclusion: 'success', name: 'Lint', html_url: 'https://github.com/a/b/actions/runs/4', run_number: 4},
        {workflow_id: 3, head_branch: 'dev', created_at: '2026-12-04T11:00:00Z', conclusion: null, name: 'Deploy', html_url: 'https://github.com/a/b/actions/runs/5', run_number: 5},
    ]}}];
    const items = parseFailedRuns(runs);
    assert.deepEqual(items.map(i => i.title), ['Build failed']);
    const merged = withFailedRuns({items: [{id: 'p', status: 'done'}], working: 0, attention: 0}, items);
    assert.equal(merged.items[0].status, 'failed');
    assert.equal(merged.attention, 1);
    assert.equal(withFailedRuns(null, items), null);
    assert.ok(/login/.test(githubQuery({mine: true})) && /login/.test(githubQuery({mine: false})));
});
