// Notion: pages in one database that are not marked done.
//
// The database query endpoint is the one for Notion-Version 2022-06-28.
// Newer versions moved it to data sources, but the old version is still
// served. The status is checked here rather than in a Notion filter, so it
// works whether the property is a status, select or checkbox. Not done pages
// are waiting.

const notionNOTION_VERSION = '2022-06-28';

// The text of a property: a status or select name, a checkbox, or plain text.
function notionPropertyValue(property) {
    if (!property)
        return '';
    if (property.type === 'checkbox')
        return property.checkbox ? 'true' : 'false';
    const value = property.status ?? property.select;
    if (value)
        return String(value.name ?? '');
    const text = property.rich_text ?? property.title;
    return Array.isArray(text) ? text.map(t => t.plain_text ?? '').join('') : '';
}

// A checkbox done property can be filtered by Notion itself, so open pages
// are not crowded out by the 100 most recently edited ones. A status or
// select property is checked in parse, because the request cannot know which
// of the two it is and a wrong filter type makes Notion refuse the query.
function notionQuery(config) {
    const query = {page_size: 100, sorts: [{timestamp: 'last_edited_time', direction: 'descending'}]};
    const done = String(config.doneValue || 'Done').toLowerCase();
    if (done === 'true' || done === 'false')
        query.filter = {property: String(config.propertyDone || 'Status'), checkbox: {equals: done !== 'true'}};
    return query;
}

export const notionProvider = {
    key: 'notion',
    name: 'Notion',
    icon: 'tasks',
    unit: 'pages',
    empty: 'nothing left to do',
    poll: 300,
    required: ['token', 'database'],
    tokenUrl: 'https://www.notion.so/profile/integrations',
    guide: [
        'Open [your Notion integrations](https://www.notion.so/profile/integrations) and create an internal integration. Copy its token.',
        'Open your database in Notion, choose the `...` menu, then Connections, and add the integration.',
        'Copy the database ID: the 32 characters in the database address before `?v=`. Paste both below.',
        'Set the property that marks a page done (default `Status`) and its done value (default `Done`).',
    ],
    fields: [
        {key: 'token', label: 'Integration token', secret: true},
        {key: 'database', label: 'Database ID', placeholder: '32 characters from the database address'},
        {key: 'propertyDone', label: 'Status property', hint: 'A status, select or checkbox property.', default: 'Status'},
        {key: 'doneValue', label: 'Done value', hint: 'Pages with this value are hidden. Use true for a checkbox.', default: 'Done'},
    ],
    requests(config) {
        const id = String(config.database ?? '').trim().replace(/-/g, '');
        if (!/^[0-9a-fA-F]{32}$/.test(id))
            return [];
        return [{
            url: `https://api.notion.com/v1/databases/${id}/query`,
            method: 'POST',
            headers: {
                Authorization: `Bearer ${config.token}`,
                'Notion-Version': notionNOTION_VERSION,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(notionQuery(config)),
        }];
    },
    parse(responses, config) {
        const list = Array.isArray(responses[0]?.results) ? responses[0].results : [];
        const property = String(config.propertyDone || 'Status');
        const done = String(config.doneValue || 'Done').toLowerCase();
        const items = [];
        for (const page of list) {
            if (!page?.id || page.archived || page.in_trash)
                continue;
            const state = notionPropertyValue(page.properties?.[property]);
            if (state.toLowerCase() === done)
                continue;
            const title = Object.values(page.properties ?? {}).find(p => p?.type === 'title');
            items.push({
                id: String(page.id),
                title: (notionPropertyValue(title) || 'Untitled').slice(0, 100),
                note: state,
                status: 'waiting',
                url: page.url,
            });
            if (items.length >= 25)
                break;
        }
        return {items};
    },
};
