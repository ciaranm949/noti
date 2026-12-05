// Ollama is a local model server, not an agent. Its /api/ps lists the
// models loaded in memory, and a model that is loaded is one in use or just
// used, so each shows as working. The row appears only while Ollama answers.

export const OLLAMA_URL = 'http://127.0.0.1:11434/api/ps';
export const OLLAMA_POLL_SECONDS = 10;

// The models in an /api/ps answer: [{name, size}], or null when the answer
// is not one from Ollama.
export function parseOllama(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.models))
        return null;
    return value.models.filter(m => m && typeof (m.name ?? m.model) === 'string').slice(0, 20).map(m => ({
        name: String(m.name ?? m.model).slice(0, 80),
        size: Number.isFinite(m.size) ? m.size : 0,
    }));
}

// The row's summary: every loaded model is working. Null when Ollama did
// not answer.
export function summarizeOllama(models) {
    if (!models)
        return null;
    return {models, working: models.length, attention: 0};
}

// 4.7 GB, for a model's size in bytes.
export function modelSize(bytes) {
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}
