// Reads the Windows notification database in a worker thread, so copying and
// querying it never stalls the app's main thread. Only Node's own modules are
// imported here, so the worker starts quickly.
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';

// FILETIME, in 100 ns steps since 1601, to milliseconds since 1970.
function filetimeToMs(value) {
    return Number(BigInt(value) / 10000n - 11644473600000n);
}

// Copies the database, with its -wal and -shm files, into the folder tmp,
// because the notification service holds it open, then reads the badge and
// toast rows from the copy. The copy is removed before this returns.
export function readNotificationRows(db, tmp) {
    fs.rmSync(tmp, {recursive: true, force: true});
    fs.mkdirSync(tmp, {recursive: true});
    try {
        for (const suffix of ['', '-wal', '-shm']) {
            const file = `${db}${suffix}`;
            if (fs.existsSync(file))
                fs.copyFileSync(file, path.join(tmp, path.basename(file)));
        }
        const copy = new DatabaseSync(path.join(tmp, path.basename(db)));
        try {
            const statement = copy.prepare(`SELECT h.PrimaryId AS app, n.Type AS type, n.Payload AS payload, n.ArrivalTime AS arrival
                FROM Notification n JOIN NotificationHandler h ON n.HandlerId = h.RecordId WHERE n.Type IN ('badge', 'toast')`);
            statement.setReadBigInts(true);
            return statement.all().map(r => ({
                app: String(r.app),
                type: String(r.type),
                payload: Buffer.from(r.payload ?? []).toString('utf8'),
                arrival: r.arrival ? filetimeToMs(r.arrival) : 0,
            }));
        } finally {
            copy.close();
        }
    } finally {
        fs.rmSync(tmp, {recursive: true, force: true});
    }
}

// The same, run in a worker thread. Resolves to the rows, or rejects with the
// worker's error.
export function readNotificationRowsInWorker(db, tmp) {
    // In the packaged app lib/ is unpacked from the archive, and a worker
    // must start from a real file.
    const script = fileURLToPath(import.meta.url).replace(/app\.asar(?=[/\\])/, 'app.asar.unpacked');
    return new Promise((resolve, reject) => {
        const worker = new Worker(script, {workerData: {db, tmp}});
        worker.once('message', ({rows, error}) => (error ? reject(new Error(error)) : resolve(rows)));
        worker.once('error', reject);
        worker.once('exit', code => reject(new Error(`the notification reader stopped with code ${code}`)));
    });
}

if (!isMainThread && workerData?.db) {
    try {
        parentPort.postMessage({rows: readNotificationRows(workerData.db, workerData.tmp)});
    } catch (e) {
        parentPort.postMessage({error: e.message});
    }
}
