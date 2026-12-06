// Runs after electron-builder signs the Mac app. The app is signed ad hoc,
// whose usual designated requirement is the code hash, which changes with
// every build, so macOS forgot the Accessibility and automation permissions
// after each update. Signing the main bundle again with a requirement that
// names only the bundle id keeps those permissions across updates.

const {execFileSync} = require('node:child_process');
const path = require('node:path');

exports.default = async function afterSign(context) {
    if (context.electronPlatformName !== 'darwin')
        return;
    const appId = context.packager.appInfo.id;
    const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
    // electron-builder skips signing for a pull request; that build is only
    // a check, and there is no signature to keep. Anywhere else an unsigned
    // app fails below, as it should.
    if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
        try {
            execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {stdio: 'ignore'});
        } catch {
            console.log('  • pull request build, not signed: the designated requirement is left as it is');
            return;
        }
    }
    execFileSync('/usr/bin/codesign', [
        '--force', '--sign', '-',
        '--preserve-metadata=entitlements,flags,runtime',
        `-r=designated => identifier "${appId}"`,
        app,
    ], {stdio: 'inherit'});
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {stdio: 'inherit'});
};
