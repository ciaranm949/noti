// Brand marks for the integrations that have one, from simple-icons (CC0).
// The icon files are gnome-extension/icons/brand-NAME-symbolic.svg, and
// color is the brand's own colour. Keys are row keys and integration keys,
// so the GitHub row (prs) and the GitHub card (github) both appear.
// Anything not listed keeps its generic icon.

import {contrastRatio} from './themes.js';

export const BRANDS = {
    github: {icon: 'brand-github', color: '#181717'},
    prs: {icon: 'brand-github', color: '#181717'},
    gitlab: {icon: 'brand-gitlab', color: '#fc6d26'},
    jenkins: {icon: 'brand-jenkins', color: '#d24939'},
    jira: {icon: 'brand-jira', color: '#0052cc'},
    linear: {icon: 'brand-linear', color: '#5e6ad2'},
    sentry: {icon: 'brand-sentry', color: '#362d59'},
    notion: {icon: 'brand-notion', color: '#000000'},
    asana: {icon: 'brand-asana', color: '#f06a6a'},
    todoist: {icon: 'brand-todoist', color: '#e44332'},
    ticktick: {icon: 'brand-ticktick', color: '#4772fa'},
    vercel: {icon: 'brand-vercel', color: '#000000'},
    netlify: {icon: 'brand-netlify', color: '#000000'},
    pagerduty: {icon: 'brand-pagerduty', color: '#06ac38'},
    discord: {icon: 'brand-discord', color: '#5865f2'},
    whatsapp: {icon: 'brand-whatsapp', color: '#25d366'},
    telegram: {icon: 'brand-telegram', color: '#26a5e4'},
    gmail: {icon: 'brand-gmail', color: '#ea4335'},
    claude: {icon: 'brand-claude', color: '#d97757'},
    gemini: {icon: 'brand-gemini', color: '#8e75b2'},
    copilot: {icon: 'brand-copilot', color: '#000000'},
    cursor: {icon: 'brand-cursor', color: '#000000'},
    opencode: {icon: 'brand-opencode', color: '#211e1e'},
    ollama: {icon: 'brand-ollama', color: '#000000'},
    imessage: {icon: 'brand-imessage', color: '#34da50'},
};

// The icon name for a row or integration: its brand mark, or fallbackIcon.
export function iconFor(key, fallbackIcon) {
    return BRANDS[key]?.icon ?? fallbackIcon;
}

// The brand colour for a key, or null when it has no brand mark.
export function brandColor(key) {
    return BRANDS[key]?.color ?? null;
}

// The least contrast a brand colour may have against the background. Below
// it, such as GitHub's black on a dark theme, the text colour is used.
export const BRAND_MIN_CONTRAST = 2.5;

// The colour to tint a key's icon when colour icons are on: its brand
// colour, or textColor when it has none or would be hard to see on bg.
// bg and textColor are #rrggbb.
export function tintFor(key, bg, textColor) {
    const color = brandColor(key);
    if (color === null || contrastRatio(color, bg) < BRAND_MIN_CONTRAST)
        return textColor;
    return color;
}
