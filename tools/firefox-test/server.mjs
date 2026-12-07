import fs from 'node:fs';

import {Server} from '../../desktop/lib/server.js';

const [statePath, socketPath] = process.argv.slice(2);
const model = {
    onState(state) {
        fs.writeFileSync(statePath, JSON.stringify(state));
        return {version: state.version};
    },
    takeChromeCommand() {
        fs.writeFileSync(socketPath, 'connected');
        return null;
    },
};
const server = new Server(model, 47821);
await server.start();
process.on('SIGTERM', () => {
    server.stop();
    process.exit(0);
});
