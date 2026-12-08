// Notion: pages in one database that are not marked done.
//
// The database query endpoint is the one for Notion-Version 2022-06-28.
// Newer versions moved it to data sources, but the old version is still
// served. Not done pages are waiting.

import {answerError, answerList} from '../query.js';

const notionNOTION_VERSION = '2022-06-28';
// The most pages listed.
const notionMAX_ITEMS = 25;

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

// The query for one page of results. The done property's type comes from
// the database itself, because a wrong filter type makes Notion refuse the
// query. A property of another type is checked in parse instead. Pages are
// sorted by the due date property when there is one, else by last edit.
function notionQuery(config, properties, cursor) {
    const query = {page_size: 100};
    const name = String(config.propertyDone || 'Status');
    const done = String(config.doneValue || 'Done');
    const type = properties[name]?.type;
    if (type === 'checkbox')
        query.filter = {property: name, checkbox: {equals: false}};
    else if (type === 'status' || type === 'select')
        query.filter = {property: name, [type]: {does_not_equal: done}};
    const due = properties[config.propertyDue]?.type === 'date'
        ? config.propertyDue
        : Object.keys(properties).find(key => properties[key]?.type === 'date');
    query.sorts = due ? [{property: due, direction: 'ascending'}] : [{timestamp: 'last_edited_time', direction: 'descending'}];
    if (cursor)
        query.start_cursor = cursor;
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
    // Reads the database for its property types, then queries it, following
    // next_cursor for up to three pages.
    async fetch(config, get) {
        const id = String(config.database ?? '').trim().replace(/-/g, '');
        if (!/^[0-9a-fA-F]{32}$/.test(id))
            throw new Error('The Notion database ID must be the 32 characters from its address');
        const headers = {
            Authorization: `Bearer ${config.token}`,
            'Notion-Version': notionNOTION_VERSION,
            'Content-Type': 'application/json',
        };
        const database = await get({url: `https://api.notion.com/v1/databases/${id}`, headers});
        const properties = database?.properties;
        if (!properties || typeof properties !== 'object')
            throw answerError(database, 'Notion');
        const results = [];
        let cursor = '';
        for (let page = 0; page < 3; page++) {
            const response = await get({
                url: `https://api.notion.com/v1/databases/${id}/query`,
                method: 'POST',
                headers,
                body: JSON.stringify(notionQuery(config, properties, cursor)),
            });
            results.push(...answerList(response?.results, response, 'Notion'));
            cursor = response?.has_more ? String(response.next_cursor ?? '') : '';
            if (!cursor)
                break;
        }
        // more: there were pages past the last one read.
        return [{results, more: Boolean(cursor)}];
    },
    parse(responses, config) {
        const list = Array.isArray(responses[0]?.results) ? responses[0].results : [];
        const property = String(config.propertyDone || 'Status');
        const done = String(config.doneValue || 'Done').toLowerCase();
        const items = [];
        let more = responses[0]?.more === true;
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
            if (items.length >= notionMAX_ITEMS) {
                more ||= page !== list[list.length - 1];
                break;
            }
        }
        return {items, more};
    },
};
