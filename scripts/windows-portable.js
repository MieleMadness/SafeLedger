'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const { version } = require('../package.json');

function checkoutCommit() {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: __dirname, encoding: 'utf8'}).trim();
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Missing Windows build revision.');
  if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== commit) throw new Error('Unexpected Windows checkout revision.');
  return commit;
}

function checkDownload(executable) {
  const commit = checkoutCommit();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'SafeLedger portable '));
  try {
    const copy = path.join(folder, path.basename(executable));
    fs.copyFileSync(executable, copy);
    const id = randomUUID();
    const env = { ...process.env, SAFELEDGER_GUI_SMOKE: '1', SAFELEDGER_PORTABLE_PROBE: id };
    for (const name of ['ELECTRON_RUN_AS_NODE', 'PORTABLE_EXECUTABLE_DIR', 'PORTABLE_EXECUTABLE_FILE', 'PORTABLE_EXECUTABLE_APP_FILENAME']) delete env[name];
    // The wrapper must discover the EXE folder, independently of the working directory.
    const result = spawnSync(copy, ['--disable-gpu'], {
      cwd: __dirname, env, timeout: 90000, windowsHide: true, stdio: 'ignore'
    });
    if (result.error || result.status !== 0) throw new Error('Windows portable launch failed: ' + (result.error?.code || result.status));
    const receipt = path.join(folder, 'SafeLedgerData', 'portable-smoke.json');
    if (!fs.existsSync(receipt)) throw new Error('No successful GUI check in adjacent SafeLedgerData.');
    const report = JSON.parse(fs.readFileSync(receipt, 'utf8'));
    if (report.id !== id || report.version !== version || report.commit !== commit) {
      throw new Error('Portable startup receipt does not match this run, version and commit.');
    }
    console.log(`PASS Windows portable GUI, adjacent data folder and build identity: ${version} ${commit}`);
  } finally {
    fs.rmSync(folder, {recursive: true, force: true, maxRetries: 5, retryDelay: 300});
  }
}

if (require.main === module) {
  if (process.argv[2] === 'build') {
    execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), '--win', 'portable',
      '--publish', 'never', '--config.extraMetadata.safeLedgerCommit=' + checkoutCommit()], {stdio: 'inherit'});
  } else if (process.argv[2] === 'check' && process.argv[3]) {
    checkDownload(process.argv[3]);
  } else throw new Error('Expected build or check <staged EXE>.');
}

module.exports = { checkoutCommit };
