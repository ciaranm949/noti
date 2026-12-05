import assert from 'node:assert/strict';
import test from 'node:test';

import {run} from '../lib/util.js';

test('a failed command reports what the program said, not only the command line', async () => {
    // osascript puts the permission error (-1743) on stderr after a multi line script.
    const script = 'console.error("execution error: Not authorised (-1743)\\nmore detail"); process.exit(1)';
    await assert.rejects(run(process.execPath, ['-e', `\n${script}`]), /-1743/);
});

test('a failed command that says nothing still names the failure', async () => {
    await assert.rejects(run(process.execPath, ['-e', 'process.exit(3)']), /Command failed/);
});
