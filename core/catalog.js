// The integrations as the settings windows show them: in categories, each
// with a line about what it shows and words to search by. page is the
// settings page that sets it up; several share one, such as the mail and
// chat apps the Chrome extension reads. platforms, when given, limits an
// integration to those systems: darwin, win32, linux or gnome.

export const CATEGORIES = [
    {key: 'chat', name: 'Chat and mail'},
    {key: 'meetings', name: 'Meetings'},
    {key: 'developer', name: 'Developer tools'},
    {key: 'agents', name: 'AI agents and terminal'},
    {key: 'tasks', name: 'Tasks and projects'},
    {key: 'computer', name: 'This computer'},
    {key: 'everyday', name: 'Everyday'},
];

const BROWSER_ADDON = 'Through the Chrome or Firefox add-on.';

export const CATALOG = [
    {key: 'teams', page: 'teams', name: 'Microsoft Teams', icon: 'teams', category: 'chat',
        about: 'Unread chats and mentions, and incoming calls with the caller\'s name.', words: 'microsoft office 365 chat call mentions'},
    {key: 'outlook', page: 'outlook', name: 'Outlook', icon: 'outlook', category: 'chat',
        about: 'Unread mail in Outlook, and your Outlook calendar for meetings.', words: 'microsoft office 365 email mail inbox hotmail'},
    {key: 'gmail', page: 'gmail', name: 'Gmail', icon: 'mail', category: 'chat',
        about: `Unread mail in a Gmail tab. ${BROWSER_ADDON}`, words: 'google email mail inbox'},
    {key: 'slack', page: 'slack', name: 'Slack', icon: 'chat', category: 'chat',
        about: `Unread messages in a Slack tab. ${BROWSER_ADDON}`, words: 'chat messages channels'},
    {key: 'discord', page: 'discord', name: 'Discord', icon: 'chat', category: 'chat',
        about: `Unread messages in a Discord tab. ${BROWSER_ADDON}`, words: 'chat messages servers'},
    {key: 'whatsapp', page: 'whatsapp', name: 'WhatsApp', icon: 'chat', category: 'chat',
        about: 'Unread chats and incoming calls from WhatsApp Web in Chrome or Firefox, or from the WhatsApp app.', words: 'chat messages phone calls voice video'},
    {key: 'telegram', page: 'telegram', name: 'Telegram', icon: 'chat', category: 'chat',
        about: `Unread chats in Telegram Web. ${BROWSER_ADDON}`, words: 'chat messages'},
    {key: 'imessage', page: 'imessage', name: 'Messages', icon: 'chat', category: 'chat', platforms: ['darwin'],
        about: 'Unread iMessages and texts, from the Messages app.', words: 'imessage sms texts apple chat'},
    {key: 'facetime', page: 'facetime', name: 'FaceTime', icon: 'call', category: 'chat', platforms: ['darwin'],
        about: 'Incoming FaceTime and iPhone calls with the caller\'s name, and missed calls.', words: 'calls phone video audio apple iphone'},
    {key: 'apps', page: 'apps', name: 'App badges', icon: 'apps', category: 'chat', platforms: ['darwin', 'win32', 'gnome'],
        about: 'The unread badge of any other app, such as Signal or a mail app.', words: 'signal dock taskbar badge notifications desktop apps'},
    {key: 'calendar', page: 'calendar', name: 'Calendar', icon: 'meeting', category: 'meetings',
        about: 'A countdown to your next meeting, and a reminder five minutes before.', words: 'google calendar ical ics outlook meetings events zoom'},
    {key: 'github', page: 'github', name: 'GitHub', icon: 'prs', category: 'developer',
        about: 'Pull requests with failing checks, reviews asked of you and failed Actions runs.', words: 'git pull requests pr code review actions ci'},
    {key: 'gitlab', page: 'gitlab', name: 'GitLab', icon: 'prs', category: 'developer',
        about: 'Merge requests that need your review, and ones with conflicts.', words: 'git merge requests mr pipelines ci'},
    {key: 'jenkins', page: 'jenkins', name: 'Jenkins', icon: 'jenkins', category: 'developer',
        about: 'Failed and running builds.', words: 'ci builds jobs pipelines'},
    {key: 'sentry', page: 'sentry', name: 'Sentry', icon: 'bug', category: 'developer',
        about: 'New and unresolved errors in your projects.', words: 'errors crashes exceptions monitoring'},
    {key: 'vercel', page: 'vercel', name: 'Vercel', icon: 'deploy', category: 'developer',
        about: 'Failed and running deployments.', words: 'deploy deployments hosting'},
    {key: 'netlify', page: 'netlify', name: 'Netlify', icon: 'deploy', category: 'developer',
        about: 'Failed and running deploys.', words: 'deploy deployments hosting'},
    {key: 'pagerduty', page: 'pagerduty', name: 'PagerDuty', icon: 'alert', category: 'developer',
        about: 'Open incidents assigned to you.', words: 'incidents on call alerts oncall'},
    {key: 'claude', page: 'agents', name: 'Claude Code', icon: 'claude', category: 'agents',
        about: 'Whether each session is working, waiting for you or done.', words: 'anthropic ai agent sessions hooks'},
    {key: 'codex', page: 'agents', name: 'Codex', icon: 'codex', category: 'agents',
        about: 'Whether each Codex session in the terminal or an editor is working, waiting for you or done.', words: 'openai ai agent sessions hooks cli'},
    {key: 'chatgpt', page: 'agents', name: 'ChatGPT app', icon: 'chatgpt', category: 'agents',
        about: 'Codex sessions started in the ChatGPT desktop app, kept apart from Codex in the terminal. Connected with Codex.', words: 'openai chatgpt desktop codex ai agent sessions hooks'},
    {key: 'gemini', page: 'agents', name: 'Gemini CLI', icon: 'agents', category: 'agents',
        about: 'Whether each Gemini CLI session is working, waiting for you or done.', words: 'google ai agent sessions hooks'},
    {key: 'copilot', page: 'agents', name: 'Copilot CLI', icon: 'agents', category: 'agents',
        about: 'Whether each GitHub Copilot CLI session is working, waiting for you or done.', words: 'github ai agent sessions hooks'},
    {key: 'cursor', page: 'agents', name: 'Cursor CLI', icon: 'agents', category: 'agents',
        about: 'Whether each Cursor agent session is working or done. Cursor\'s hooks are less complete in the terminal.', words: 'cursor-agent ai agent sessions hooks'},
    {key: 'opencode', page: 'agents', name: 'opencode', icon: 'agents', category: 'agents',
        about: 'Whether each opencode session is working, waiting for you or done, through a small plugin.', words: 'ai agent sessions plugin'},
    {key: 'grok', page: 'agents', name: 'Grok', icon: 'grok', category: 'agents',
        about: 'Whether each Grok Build session is working or done.', words: 'xai ai agent sessions hooks'},
    {key: 'ollama', page: 'agents', name: 'Ollama', icon: 'agents', category: 'agents',
        about: 'The models Ollama has loaded. The row shows only while Ollama is running.', words: 'local models llm llama server'},
    {key: 'herdr-tui', page: 'agents', name: 'herdr TUI', icon: 'agents', category: 'agents',
        about: 'If you use herdr in the terminal: the coding agents in its panes, on this computer and your other machines.', words: 'agents herdr tui terminal panes workspaces remote ai multiplexer'},
    {key: 'herdr-core', page: 'agents', name: 'herdr desktop', icon: 'agents', category: 'agents',
        about: 'If you use herdr\'s desktop app: the coding agents in its spaces, on this computer and your other machines.', words: 'agents herdr core hc app desktop spaces remote ai multiplexer'},
    {key: 'orca', page: 'agents', name: 'Orca', icon: 'agents', category: 'agents',
        about: 'If you use Orca: the coding agents in its worktrees, while Orca is open.', words: 'agents orca ide worktrees stably ai multiplexer'},
    {key: 'agent-deck', page: 'agents', name: 'agent-deck', icon: 'agents', category: 'agents', platforms: ['darwin', 'linux', 'gnome'],
        about: 'If you use agent-deck: the coding agents in its sessions.', words: 'agents agent-deck tmux sessions ai multiplexer'},
    {key: 'cmux', page: 'agents', name: 'cmux', icon: 'agents', category: 'agents', platforms: ['darwin'],
        about: 'If you use cmux: the coding agents its hooks report, and which need you.', words: 'agents cmux terminal ghostty workspaces ai multiplexer'},
    {key: 'rex', page: 'agents', name: 'Rex', icon: 'agents', category: 'agents', platforms: ['darwin', 'win32'],
        about: 'If you use Rex: the coding agents that report their status in its terminals.', words: 'agents rex superlogical terminal sessions ai multiplexer'},
    {key: 'terminal', page: 'jobs', name: 'Jobs', icon: 'jobs', category: 'agents',
        about: 'Commands you start on purpose with noti run, and anything a script reports with the noti command, then whether they passed.', words: 'terminal commands shell jobs noti run command scripts builds tests'},
    {key: 'ticktick', page: 'ticktick', name: 'TickTick', icon: 'tasks', category: 'tasks',
        about: 'Tasks due today, and overdue ones.', words: 'todo to do tasks lists'},
    {key: 'todoist', page: 'todoist', name: 'Todoist', icon: 'tasks', category: 'tasks',
        about: 'Tasks due today, and overdue ones.', words: 'todo to do tasks lists'},
    {key: 'mstodo', page: 'mstodo', name: 'Microsoft To Do', icon: 'tasks', category: 'tasks',
        about: 'Tasks due today, and overdue ones.', words: 'todo to do tasks lists microsoft office 365'},
    {key: 'reminders', page: 'system', name: 'Apple Reminders', icon: 'tasks', category: 'tasks', platforms: ['darwin'],
        about: 'Reminders due today, and overdue ones.', words: 'todo to do tasks apple mac'},
    {key: 'asana', page: 'asana', name: 'Asana', icon: 'tasks', category: 'tasks',
        about: 'Tasks assigned to you that are due.', words: 'todo tasks projects'},
    {key: 'linear', page: 'linear', name: 'Linear', icon: 'issue', category: 'tasks',
        about: 'Issues assigned to you.', words: 'issues tickets bugs projects'},
    {key: 'jira', page: 'jira', name: 'Jira', icon: 'issue', category: 'tasks',
        about: 'Issues assigned to you.', words: 'atlassian issues tickets bugs projects'},
    {key: 'notion', page: 'notion', name: 'Notion', icon: 'tasks', category: 'tasks',
        about: 'Tasks from a Notion database that are due.', words: 'database tasks projects notes'},
    {key: 'media', page: 'media', name: 'Media', icon: 'media', category: 'everyday',
        about: 'See what is playing and control it from the widget.', words: 'music player now playing track spotify youtube'},
    {key: 'system', page: 'system', name: 'System', icon: 'system', category: 'computer',
        about: 'Low battery, a nearly full disk and a dropped VPN.', words: 'battery disk storage vpn network'},
    {key: 'weather', page: 'weather', name: 'Weather', icon: 'weather', category: 'everyday',
        about: 'The temperature and today\'s forecast where you are, at the top of the widget.', words: 'weather forecast temperature rain'},
];

// The integrations offered on a system.
export function catalogFor(platform) {
    return CATALOG.filter(i => !i.platforms || i.platforms.includes(platform));
}

// False for a row whose integration this system cannot read, such as
// Messages away from a Mac. A row without a catalog entry is always offered.
export function rowAvailable(key, platform) {
    const item = CATALOG.find(i => i.key === key);
    return !item?.platforms || item.platforms.includes(platform);
}

// The text a search looks in: the name, the line about it, its category
// and its search words.
export function searchText(item) {
    const category = CATEGORIES.find(c => c.key === item.category)?.name ?? '';
    return `${item.name} ${item.about} ${item.words} ${category}`.toLowerCase();
}

// Whether a search matches: every word must appear in the text. The
// settings window repeats these two lines, as it cannot import this file.
export function searchMatches(text, query) {
    return String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word));
}

export function searchCatalog(items, query) {
    return items.filter(item => searchMatches(searchText(item), query));
}

// What an integration's status text means: on (working), todo (it needs
// setting up), off (turned off), missing (not on this computer) or problem
// (it was set up but fails).
export function statusKind(text) {
    const value = String(text ?? '');
    if (value === 'off')
        return 'off';
    if (value === 'on' || value === 'ready')
        return 'on';
    if (/^(set up|add a token|sign in|connect)$/.test(value) || value === '')
        return 'todo';
    if (/^(not installed|not running|Mac only)$/.test(value))
        return 'missing';
    if (/^(connected|installed|running|checking…|all fine|none due|none yet|Outlook|in Chrome)/.test(value) || /^\d/.test(value) || /links?$/.test(value))
        return 'on';
    return 'problem';
}
