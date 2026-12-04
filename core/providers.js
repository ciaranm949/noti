// Integrations that are a web API plus a token. Each lives in
// core/providers/NAME.js as a plain description: the settings window builds
// its form from `fields` and `guide`, the pollers call `requests`, and
// `parse` turns the responses into list items. A new service is one file
// here and one line below.
//
// A provider has: key, name, icon, unit and empty (words for the list),
// poll (seconds), required (field keys that must be set), tokenUrl, guide
// (setup steps, with `code` and [links](https://...)), fields, requests(config)
// returning [{url, method, headers, body}], and parse(responses, config)
// returning {items: [{id, title, note, status, url}]}. Item statuses are
// failed, waiting, working, done and idle.

import {gitlabProvider} from './providers/gitlab.js';
import {sentryProvider} from './providers/sentry.js';
import {linearProvider} from './providers/linear.js';
import {jiraProvider} from './providers/jira.js';
import {todoistProvider} from './providers/todoist.js';
import {asanaProvider} from './providers/asana.js';
import {pagerdutyProvider} from './providers/pagerduty.js';
import {vercelProvider} from './providers/vercel.js';
import {netlifyProvider} from './providers/netlify.js';
import {notionProvider} from './providers/notion.js';

export const PROVIDER_LIST = [
    gitlabProvider,
    sentryProvider,
    linearProvider,
    jiraProvider,
    todoistProvider,
    asanaProvider,
    pagerdutyProvider,
    vercelProvider,
    netlifyProvider,
    notionProvider,
];

export const PROVIDERS = Object.fromEntries(PROVIDER_LIST.map(p => [p.key, p]));

// The settings file section for a provider, with every field's default.
export function providerDefaults(provider) {
    const defaults = {enabled: true};
    for (const field of provider.fields)
        defaults[field.key] = field.type === 'toggle' ? field.default !== false : (field.default ?? (field.type === 'lines' ? [] : ''));
    return defaults;
}

// True when the provider is switched on and every required field is filled in.
export function providerConfigured(provider, config) {
    if (config?.enabled === false)
        return false;
    return provider.required.every(key => {
        const value = config?.[key];
        return Array.isArray(value) ? value.length > 0 : Boolean(String(value ?? '').trim());
    });
}

// Counts items that need attention, and those still running.
export function summarizeProvider(items) {
    return {
        items,
        attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length,
        working: items.filter(i => i.status === 'working').length,
    };
}

export function parseProvider(provider, responses, config) {
    const result = provider.parse(responses, config);
    return {...summarizeProvider(result.items), ...result};
}

// Words for a failed request, for the tray and the Test button.
export function providerError(provider, error) {
    const message = String(error?.message ?? error);
    if (/answered 40[13]/.test(message))
        return `${provider.name} rejected the credentials`;
    if (/answered 404/.test(message))
        return `${provider.name} could not find that address`;
    return message.slice(0, 160);
}
