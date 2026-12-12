'use strict';
const assert = require('assert');
const dashboard = require('../src/main/dashboard-summary');

const now = Date.parse('2026-08-29T00:00:00.000Z');
const current = new Date(now - (30 * 24 * 60 * 60 * 1000)).toISOString();
const result = dashboard.summarize([
  { profileName: 'Family', vaultData: { groups: [
    {
      name: 'Cold Wallet',
      recoveryFormat: 'BIP39',
      recoveryLocation: 'Home safe',
      recoveryInstructions: 'Documented offline recovery process',
      lastVerified: current,
      lastRecoveryDrill: current,
      password: 'DO-NOT-RETURN',
      seedPhrase: 'DO-NOT-RETURN',
      records: [{ publicAddress: 'bc1q-public-value-do-not-return', privateAddress: 'DO-NOT-RETURN' }]
    },
    { name: 'Travel Wallet', records: [] }
  ] } },
  { profileName: 'Damaged', vaultData: { groups: [] }, readError: true }
], {
  now,
  backupHealth: {
    backup: { state: 'current' },
    verified: { state: 'current', mode: 'backup-password', ageDays: 10, reminderDays: 30 },
    verifiedBackupCreatedAt: current,
    backupPath: 'DO-NOT-RETURN'
  }
});
assert.strictEqual(result.counts.profiles, 2);
assert.strictEqual(result.counts.wallets, 2);
assert.strictEqual(result.counts.assets, 1);
assert.strictEqual(result.counts.ready, 1);
assert.strictEqual(result.counts.incomplete, 1);
assert.strictEqual(result.profileReadErrors, 1);
assert.strictEqual(result.readinessPercent, 56);
const serialized = JSON.stringify(result);
for (const secret of ['DO-NOT-RETURN', 'seedPhrase', 'password', 'privateAddress', 'recoveryLocation', 'bc1q-public-value-do-not-return', 'backupPath']) {
  assert(!serialized.includes(secret), `dashboard summary leaked ${secret}`);
}
assert(result.needsAttention.some((item) => item.walletName === 'Travel Wallet'));
assert(result.recentlyVerified.some((item) => item.walletName === 'Cold Wallet'));
assert(result.recentlyVerified[0].checks.some((item) => item.id === 'verified-backup'));
const daysAgo = days => new Date(now - days * 86400000).toISOString();
const complete = {
  recoveryFormat: 'Documented', recoveryLocation: 'Example', recoveryInstructions: 'Example',
  lastRecoveryDrill: current, records: []
};
function overview(lastVerified, lastRecoveryDrill = current, verificationDays) {
  const groups = [{ ...complete, lastVerified, lastRecoveryDrill }];
  return dashboard.summarize([{ vaultData: { groups } }], { now, verificationDays });
}
for (const [days, reminders, ready] of [[180, 0, 1], [181, 1, 1], [365, 1, 1], [366, 1, 0]]) {
  const report = overview(daysAgo(days));
  assert.strictEqual(report.stale.count, reminders);
  assert.strictEqual(report.counts.ready, ready);
  assert.strictEqual(report.counts.needsReview, 1 - ready);
  assert.strictEqual(Boolean(report.maintenanceTargets.verification), Boolean(reminders));
}
assert.strictEqual(overview(current).stale.readinessDays, 365);
assert.strictEqual(overview(current, current, 240).stale.readinessDays, 240);
for (const invalid of [new Date(now + 1).toISOString(), 'unknown']) {
  const report = overview(invalid, invalid);
  assert.strictEqual(report.stale.count, 1);
  assert.strictEqual(report.stale.neverVerified, 0);
  assert.strictEqual(report.counts.incomplete, 1);
  assert.strictEqual(report.recentlyVerified.length, 0);
  assert.strictEqual(report.recoveryCoverage.verified, 0);
  assert.strictEqual(report.recoveryCoverage.drills, 0);
  assert(report.maintenanceTargets.coverage);
}
const unavailable = dashboard.summarize([{ readError: true, vaultData: { groups: [complete] } }]);
assert.strictEqual(unavailable.profileReadErrors, 1);
assert.strictEqual(unavailable.counts.vaultItems, 0);
assert.strictEqual(unavailable.simulationFacts.vaultItemCount, 0);
assert.strictEqual(unavailable.resolutionTargets['device-lost'], null);
console.log('PASS dashboard summary returns explainable, secret-free Recovery Health metadata and aggregate counts.');
