'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const commandCenter = require('../src/main/recovery-command-center.js');
const simulator = require('../src/main/recovery-simulator.js');
const duplicateAsset = require('../src/main/duplicate-asset.js');
const dashboardSummary = require('../src/main/dashboard-summary.js');

const root = path.join(__dirname, '..');
const now = Date.parse('2026-09-07T16:00:00.000Z');
const entries = [{
  profileName: 'Primary',
  profileFile: 'zvault-0.json',
  profile: { name: 'Primary', created: '2026-08-01T12:00:00.000Z', modified: '2026-09-01T12:00:00.000Z' },
  vaultData: {
    groups: [{
      name: 'Ledger',
      category: 'Hardware Wallet',
      created: '2026-08-02T12:00:00.000Z',
      modified: '2026-09-02T12:00:00.000Z',
      recoveryFormat: 'BIP39',
      recoveryLocation: 'Home safe',
      backupLocation: 'Bank box',
      recoveryInstructions: 'Use the documented recovery process.',
      beneficiary: 'Family',
      deviceLocation: 'Desk safe',
      lastVerified: '2026-09-03T12:00:00.000Z',
      lastRecoveryDrill: '2026-09-04T12:00:00.000Z',
      seedPhrase: 'simulator-must-never-show-this-secret',
      records: [{
        name: 'Bitcoin', symbol: 'BTC', publicAddress: 'bc1q-simulator-private-metadata',
        created: '2026-08-03T12:00:00.000Z', modified: '2026-09-05T12:00:00.000Z'
      }]
    }]
  }
}];

const facts = commandCenter.buildSimulationFacts(entries);
assert.deepStrictEqual(facts, {
  profileCount: 1,
  vaultItemCount: 1,
  assetCount: 1,
  addressCoverageCount: 1,
  methodCoverageCount: 1,
  locationCoverageCount: 1,
  instructionCoverageCount: 1,
  beneficiaryCoverageCount: 1,
  separateLocationCoverageCount: 1,
  devicePlacementCount: 1,
  exchangeCount: 0,
  exchangePlanCoverageCount: 0,
  serviceCount: 0,
  walletCount: 1
});
const mixed = dashboardSummary.summarize([{ vaultData: {
  groups: ['Wallet', 'Exchange Account', 'Web3 Account', 'Website Account', 'Web3 / Website Account']
    .map(category => ({ name: category, category }))
} }]);
const { counts, simulationFacts } = mixed;
assert.deepStrictEqual([counts.vaultItems, counts.wallets, counts.exchanges, counts.services], [5, 1, 1, 3]);
assert.deepStrictEqual([simulationFacts.vaultItemCount, simulationFacts.walletCount,
  simulationFacts.exchangeCount, simulationFacts.serviceCount], [5, 1, 1, 3]);
const factsJson = JSON.stringify(facts);
for (const sensitiveFieldName of ['seedPhrase', 'password', 'privateAddress', 'recoveryLocation', 'publicAddress', 'backupPath']) {
  assert(!factsJson.includes(sensitiveFieldName), `Simulation facts must not expose a raw sensitive-field name: ${sensitiveFieldName}`);
}
for (const secret of ['simulator-must-never-show-this-secret', 'bc1q-simulator-private-metadata']) {
  assert(!factsJson.includes(secret), 'Simulation facts must remain aggregate-only.');
}

for (const scenario of simulator.SCENARIOS) {
  const result = simulator.simulate(scenario.id, facts, {
    backup: { state: 'current' },
    verified: { state: 'current' }
  });
  assert(['Ready', 'Needs Review', 'Incomplete'].includes(result.status));
  assert(Number.isInteger(result.score) && result.score >= 0 && result.score <= 100);
  assert(result.headline);
}
assert.strictEqual(simulator.simulate('device-lost', facts).status, 'Ready');
assert.strictEqual(simulator.simulate('family-access', facts).status, 'Ready');
const backupHealth = require('../src/main/backup-health');
const ago = days => new Date(now - days * 86400000).toISOString();
const recent = {
  lastBackupAt: ago(2), lastVerifiedBackupCreatedAt: ago(2),
  lastVerifiedBackupAt: ago(1), lastBackupVerificationMode: 'backup-password'
};
const deviceLoss = patch => simulator.simulate('safeledger-device-lost', facts,
  backupHealth.summarize({ ...recent, ...patch }, now));
assert.strictEqual(deviceLoss({}).score, 100);
for (const patch of [
  { lastBackupVerificationMode: 'legacy-current-session' },
  { lastBackupVerificationMode: null },
  { lastVerifiedBackupAt: ago(-1) },
  { lastVerifiedBackupCreatedAt: null },
  { lastVerifiedBackupCreatedAt: ago(400) },
  { lastBackupAt: ago(0) }
]) {
  const outcome = deviceLoss(patch);
  assert.strictEqual(outcome.status, 'Needs Review');
  assert.strictEqual(outcome.actions[0].id, 'verify-backup');
}
for (const backupReminderDays of [0, 90, 180, 365]) {
  const outcome = deviceLoss({lastBackupAt: ago(400), lastVerifiedBackupCreatedAt: ago(400), backupReminderDays});
  assert.strictEqual(outcome.status, 'Incomplete');
  assert.strictEqual(outcome.actions[0].id, 'create-backup');
}
assert.strictEqual(simulator.simulate('safeledger-device-lost', facts, { backup: { state: 'current' }, verified: { state: 'due' } }).status, 'Needs Review');

const btcA = { name: 'Bitcoin', symbol: 'BTC', customFields: [{ label: 'Network', type: 'text', value: 'Bitcoin' }] };
const btcB = { name: 'Bitcoin', symbol: 'BTC', publicAddress: 'bc1q-another', customFields: [{ label: 'Network', type: 'text', value: 'Bitcoin' }] };
assert(duplicateAsset.sameIdentity(btcA, btcB), 'Public addresses and notes must not change Asset identity.');
assert(duplicateAsset.warning([btcA], btcB, -1), 'Creating the same BTC identity should produce a warning.');

const usdcEth = { name: 'USD Coin', symbol: 'USDC', customFields: [{ label: 'Network', type: 'text', value: 'Ethereum' }, { label: 'Contract address', type: 'text', value: '0xeth' }] };
const usdcPolygon = { name: 'USD Coin', symbol: 'USDC', customFields: [{ label: 'Network', type: 'text', value: 'Polygon' }, { label: 'Contract address', type: 'text', value: '0xpolygon' }] };
assert(!duplicateAsset.sameIdentity(usdcEth, usdcPolygon), 'Same ticker on different networks/contracts must remain a legitimate distinct Asset.');
assert.strictEqual(duplicateAsset.warning([usdcEth], usdcPolygon, -1), null);
assert.strictEqual(duplicateAsset.warning([btcA], btcB, 0), null, 'Editing the selected Asset must exclude itself from duplicate detection.');

const summary = dashboardSummary.summarize(entries, {
  now,
  backupHealth: { backup: { state: 'current' }, verified: { state: 'current' } }
});
assert.strictEqual(summary.counts.vaultItems, 1);
assert(Number.isInteger(summary.readinessPercent));
assert.strictEqual(summary.simulationFacts.vaultItemCount, 1);
assert(!Object.prototype.hasOwnProperty.call(summary, 'scorecards'), 'Recovery scores should be consolidated into Recovery Needs Attention, not a second scorecard collection.');
assert(!Object.prototype.hasOwnProperty.call(summary, 'securityTimeline'), 'Activity History is the only timeline surface; dashboard summary must not create a duplicate timeline.');
const summaryJson = JSON.stringify(summary);
for (const secret of ['simulator-must-never-show-this-secret', 'bc1q-simulator-private-metadata']) {
  assert(!summaryJson.includes(secret), 'Dashboard summary must remain aggregate/metadata-only.');
}
for (const sensitiveFieldName of ['seedPhrase', 'password', 'privateAddress', 'recoveryLocation', 'publicAddress', 'backupPath']) {
  assert(!summaryJson.includes(sensitiveFieldName), `Dashboard summary must not expose a raw sensitive-field name: ${sensitiveFieldName}`);
}

const dashboardUiSource = fs.readFileSync(path.join(root, 'src/main/dashboard-ui.js'), 'utf8');
assert(dashboardUiSource.includes("list.className = 'dashboard-list dashboard-maintenance-list-shell'"), 'Maintenance Snapshot must continue to reuse standard dashboard list-row structure.');
assert(dashboardUiSource.includes("row.className = 'dashboard-list-row'"), 'Maintenance Snapshot must use standard dashboard list rows.');
assert(dashboardUiSource.includes('appendMaintenanceRow'), 'Maintenance Snapshot must have a list-row renderer.');
assert(!dashboardUiSource.includes('dashboard-maintenance-icon'), 'Maintenance Snapshot must not create icon/circle chrome.');
assert(!dashboardUiSource.includes("icon: 'fa-clock-o'"), 'Recovery verification must not own a Maintenance Snapshot icon.');
assert(!dashboardUiSource.includes("icon: 'fa-life-ring'"), 'Recovery coverage must not own a Maintenance Snapshot icon.');
assert(!dashboardUiSource.includes("icon: 'fa-archive'"), 'Backup activity must not own a Maintenance Snapshot icon.');

const dashboardLayoutSource = fs.readFileSync(path.join(root, 'src/main/css/dashboard-layout.css'), 'utf8');
assert(dashboardLayoutSource.includes('.dashboard-maintenance-list-shell'), 'Maintenance Snapshot must have an explicit shell presentation contract.');
assert(dashboardLayoutSource.includes('background: transparent !important;'), 'Maintenance Snapshot must not render a separate filled card around its rows.');
assert(dashboardLayoutSource.includes('border: 0 !important;'), 'Maintenance Snapshot must not render an outer border around its text rows.');
assert(dashboardLayoutSource.includes('box-shadow: none !important;'), 'Maintenance Snapshot must not render separate card elevation.');
const resolveOrderRule = /\.recovery-needs-attention-section\s+\.dashboard-resolve-button\s*\{[^}]*\border\s*:\s*1\s*;?[^}]*\}/m;
const statusOrderRule = /\.recovery-needs-attention-section\s+\.dashboard-status\s*\{[^}]*\border\s*:\s*2\s*;?[^}]*\}/m;
assert(
  resolveOrderRule.test(dashboardLayoutSource),
  'Recovery Needs Attention must place Resolve before the informational status pill.'
);
assert(
  statusOrderRule.test(dashboardLayoutSource),
  'Recovery Needs Attention status pill must follow Resolve to match health and maintenance rows.'
);
for (const retiredSelector of ['.dashboard-maintenance-card', '.dashboard-maintenance-icon', '.dashboard-maintenance-copy', '.dashboard-maintenance-end', '.dashboard-maintenance-cards']) {
  assert(!dashboardLayoutSource.includes(retiredSelector), `Retired Maintenance Snapshot parallel card styling must stay removed: ${retiredSelector}`);
}

console.log('PASS SafeLedger recovery command center keeps redacted scenario facts, consolidated attention scoring, borderless Maintenance Snapshot rows, health-aligned attention controls, accordion-ready scenarios, and network-aware duplicate identities local.');
