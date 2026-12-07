// Noti's local server on 127.0.0.1, the same as the GNOME widget's:
//   POST /state         reports from the browser extension
//   GET  /events        a WebSocket the browser extension keeps open
//   POST /hook/APP      hook events from Claude Code, Codex and the other agents
//   POST /hook/APP/EVENT  the same, for agents whose payload does not name the event
//   GET|POST /jobs      jobs from the noti command
//   POST /settings      opens Settings (noti settings)
//   GET  /ticktick/callback  the end of TickTick sign in
// Every POST needs the X-Noti: 1 header. A web page cannot add it without
// CORS approval, which Noti never gives, so pages cannot write to Noti. The
// Host header must also name this computer, or a page could reach Noti
// through a DNS name it controls that points at 127.0.0.1 (DNS rebinding),
// which the browser treats as the page's own origin.
import http from 'node:http';

import {WebSocketServer} from 'ws';

import {isBrowserExtensionOrigin} from '../shared/core/webapps.js';

const MAX_BODY = 1024 * 1024;
const KEEPALIVE_MS = 20000;

function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}

export class Server {
    constructor(model, port) {
        this.model = model;
        this.port = port;
        this.sockets = new Set();
    }

    hostOk(req) {
        return [`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes((req.headers.host ?? '').toLowerCase());
    }

    start() {
        return new Promise((resolve, reject) => {
            this.http = http.createServer((req, res) => this.handle(req, res).catch(() => this.reply(res, 500)));
            this.wss = new WebSocketServer({noServer: true, maxPayload: 64 * 1024});
            this.http.on('upgrade', (req, socket, head) => {
                // A reset connection must not become an uncaught error.
                socket.on('error', () => {});
                // Browsers always send a page's real origin, so only
                // extensions get through.
                const origin = req.headers.origin ?? '';
                let pathname = '';
                try {
                    pathname = new URL(req.url, 'http://x').pathname;
                } catch (_e) {
                    // Not a URL: refused below.
                }
                if (pathname !== '/events' || !isBrowserExtensionOrigin(origin) || !this.hostOk(req)) {
                    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
                    return;
                }
                this.wss.handleUpgrade(req, socket, head, ws => this.onSocket(ws));
            });
            this.http.once('error', reject);
            this.http.listen(this.port, '127.0.0.1', () => {
                this.http.off('error', reject);
                resolve();
            });
            this.keepalive = setInterval(() => {
                for (const ws of this.sockets)
                    ws.ping();
            }, KEEPALIVE_MS);
        });
    }

    stop() {
        clearInterval(this.keepalive);
        for (const ws of this.sockets)
            ws.close(1001);
        this.wss?.close();
        this.http?.close();
    }

    onSocket(ws) {
        this.sockets.add(ws);
        ws.on('close', () => this.sockets.delete(ws));
        ws.on('error', () => this.sockets.delete(ws));
        const command = this.model.takeChromeCommand();
        if (command)
            ws.send(JSON.stringify(command));
    }

    // Sends text to every connected browser extension. Returns whether any got it.
    broadcast(text) {
        let sent = false;
        for (const ws of this.sockets) {
            if (ws.readyState === ws.OPEN) {
                ws.send(text);
                sent = true;
            }
        }
        return sent;
    }

    reply(res, status, value, type = 'application/json') {
        if (res.headersSent)
            return;
        if (value === undefined) {
            res.writeHead(status);
            res.end();
            return;
        }
        res.writeHead(status, {'Content-Type': type});
        res.end(type === 'application/json' ? JSON.stringify(value) : value);
    }

    async body(req) {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
            size += chunk.length;
            if (size > MAX_BODY)
                throw new Error('too large');
            chunks.push(chunk);
        }
        return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
    }

    allowed(req, res, methods = ['POST']) {
        if (!methods.includes(req.method) || req.headers['x-noti'] !== '1') {
            this.reply(res, 403);
            return false;
        }
        return true;
    }

    async handle(req, res) {
        if (!this.hostOk(req)) {
            this.reply(res, 403);
            return;
        }
        const url = new URL(req.url, 'http://127.0.0.1');
        const parts = url.pathname.split('/').filter(Boolean);
        switch (parts[0]) {
        case 'state': {
            if (!this.allowed(req, res))
                return;
            let data;
            try {
                data = await this.body(req);
            } catch (_e) {
                this.reply(res, 400);
                return;
            }
            this.reply(res, 200, this.model.onState(data));
            return;
        }
        case 'hook': {
            if (!this.allowed(req, res))
                return;
            try {
                const herdr = {pane: req.headers['x-herdr-pane'], socket: req.headers['x-herdr-socket'], terminal: req.headers['x-hc-terminal'], mux: {
                    orca: req.headers['x-orca-terminal'], 'agent-deck': req.headers['x-agentdeck-instance'],
                    cmux: req.headers['x-cmux-surface'], rex: req.headers['x-rex-block'],
                }};
                // A third part names the event, for agents whose payload does not.
                this.reply(res, this.model.onHook(parts[1], await this.body(req) ?? {}, herdr, parts[2] ?? '') ? 204 : 404);
            } catch (_e) {
                this.reply(res, 400);
            }
            return;
        }
        case 'jobs': {
            if (!this.allowed(req, res, ['GET', 'POST']))
                return;
            let input = null;
            if (req.method === 'POST') {
                try {
                    input = await this.body(req);
                } catch (_e) {
                    this.reply(res, 400, {error: 'expected JSON'});
                    return;
                }
            }
            const [status, value] = this.model.onJobs(req.method, input);
            this.reply(res, status, value);
            return;
        }
        case 'settings': {
            // The noti command and a second launch open Settings, for desktops with no tray menu.
            if (!this.allowed(req, res))
                return;
            let input = null;
            try {
                input = await this.body(req);
            } catch (_e) {
                this.reply(res, 400);
                return;
            }
            this.model.host.openSettings(typeof input?.page === 'string' && /^[a-z]{2,20}$/.test(input.page) ? input.page : null);
            this.reply(res, 204);
            return;
        }
        case 'ticktick': {
            if (req.method !== 'GET' || parts[1] !== 'callback') {
                this.reply(res, 404);
                return;
            }
            const [status, text] = await this.model.onTickTick(url.searchParams);
            this.reply(res, status, `<!DOCTYPE html><meta charset="utf-8"><title>Noti</title><p style="font:16px sans-serif;margin:40px">${escapeHtml(text)}</p>`, 'text/html; charset=utf-8');
            return;
        }
        default:
            this.reply(res, 404);
        }
    }
}
