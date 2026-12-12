'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const sessionLock = require('../src/main/session-lock-main');
const deviceSecurity = require('../src/main/device-security-main');
const backupHealth = require('../src/main/backup-health');
const settingsManager = require('../src/main/settings-manager');

async function testCentralLockController() {
  const sequence = [];
  let unlocked = true;
  let audits = 0;
  const cryptoSession = {
    isUnlocked: () => unlocked,
    clearSession: () => { sequence.push('clear'); unlocked = false; }
  };
  const win = {
    isDestroyed: () => false,
    minimize: () => sequence.push('minimize'),
    webContents: {
      send: (channel, payload) => sequence.push(`send:${channel}:${payload.reason}`),
      reload: () => sequence.push('reload')
    }
  };
  const controller = sessionLock.createSessionLockController({
    cryptoSession,
    getMainWindow: () => win,
    getDataRoot: () => '/safeledger-test',
    audit: async (_root, eventName) => { audits++; sequence.push(`audit:${eventName}`); },
    onLock: () => sequence.push('session-only-clear')
  });

  const first = controller.lockSession('emergency-lock', { minimize: true, reload: true });
  assert.strictEqual(first.wasUnlocked, true);
  assert.strictEqual(first.reason, 'session-locked-manual');
  assert.strictEqual(sequence[0], 'clear', 'DEK must be cleared before any UI/audit/session-only cleanup work');
  assert.strictEqual(sequence[1], 'session-only-clear', 'session-only secret state must clear immediately after the DEK');
  assert(sequence.indexOf('session-only-clear') < sequence.indexOf('minimize'));
  assert(sequence.includes('minimize'));
  assert(sequence.includes('reload'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(audits, 1);

  const before = sequence.length;
  const second = controller.lockSession('screen-lock');
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(second.wasUnlocked, false);
  assert.strictEqual(audits, 1, 'repeated lock must not create a duplicate transition audit');
  assert.strictEqual(sequence.length, before + 2, 'repeated lock must clear the already-empty DEK and any session-only secret state');
  assert.deepStrictEqual(sequence.slice(before), ['clear', 'session-only-clear']);

  controller.lockSession('storage-unavailable', { reload: false, forceUi: true });
  assert(sequence.some((entry) => entry.includes('session-locked-storage-unavailable')));

  const failureSequence = [];
  let failureUnlocked = true;
  const failureController = sessionLock.createSessionLockController({
    cryptoSession: {
      isUnlocked: () => failureUnlocked,
      clearSession: () => { failureSequence.push('clear'); failureUnlocked = false; }
    },
    getMainWindow: () => ({
      isDestroyed: () => false,
      webContents: {
        send: () => failureSequence.push('send'),
        reload: () => failureSequence.push('reload')
      }
    }),
    onLock: () => { failureSequence.push('cleanup-error'); throw new Error('simulated cleanup failure'); }
  });
  failureController.lockSession('emergency-lock');
  assert.deepStrictEqual(failureSequence.slice(0, 2), ['clear', 'cleanup-error']);
  assert(failureSequence.includes('send'), 'session-only cleanup failure must not block locked UI state');
  assert(failureSequence.includes('reload'), 'session-only cleanup failure must not block renderer reset');
}

async function testStorageIdentityAndHealth() {
  const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'safeledger-device-security-'));
  try {
    const first = await deviceSecurity.ensureStorageIdentity(temp);
    const second = await deviceSecurity.ensureStorageIdentity(temp);
    assert.strictEqual(first.id, second.id, 'storage identity must remain stable for the same SafeLedgerData root');
    assert(deviceSecurity.validStorageIdDocument(first));

    const ok = await deviceSecurity.probeStorageIdentity(temp, first.id);
    assert.strictEqual(ok.ok, true);
    const mismatch = await deviceSecurity.probeStorageIdentity(temp, '00000000-0000-0000-0000-000000000000');
    assert.strictEqual(mismatch.ok, false);
    assert.strictEqual(mismatch.reason, 'identity-mismatch');

    const health = await deviceSecurity.getStorageHealth(temp, first.id);
    assert.deepStrictEqual(Object.keys(health).sort(), [
      'connected', 'freeBytes', 'lastCheckedAt', 'portableRoot', 'reason', 'status', 'writable'
    ]);
    assert.strictEqual(health.connected, true);
    assert.strictEqual(health.writable, true);
    assert(!('serial' in health));
    assert(!('deviceId' in health));
    assert(!('volumeId' in health));

    const rotated = await deviceSecurity.writeNewStorageIdentity(temp);
    assert.notStrictEqual(rotated.id, first.id, 'restore must rotate device-local storage identity');
    assert.strictEqual((await deviceSecurity.probeStorageIdentity(temp, rotated.id)).ok, true);
    assert.strictEqual((await deviceSecurity.probeStorageIdentity(temp, first.id)).reason, 'identity-mismatch');

    await fs.promises.writeFile(path.join(temp, deviceSecurity.STORAGE_ID_FILE), '{malformed', 'utf8');
    assert.strictEqual((await deviceSecurity.probeStorageIdentity(temp, rotated.id)).reason, 'identity-mismatch', 'malformed marker must fail closed during an unlocked session');
    const repaired = await deviceSecurity.ensureStorageIdentity(temp);
    assert(deviceSecurity.validStorageIdDocument(repaired), 'startup baseline may repair a malformed non-secret marker');
    assert.notStrictEqual(repaired.id, rotated.id);
  } finally {
    await fs.promises.rm(temp, { recursive: true, force: true });
  }
}

async function testDeviceSecurityEvents() {
  const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'safeledger-device-events-'));
  try {
    const powerMonitor = new EventEmitter();
    let idleState = 'active';
    powerMonitor.getSystemIdleState = () => idleState;
    let unlocked = true;
    const locks = [];
    const lockController = {
      isUnlocked: () => unlocked,
      lockSession: (reason, options) => { locks.push({ reason, options }); unlocked = false; }
    };
    const intervals = [];
    const service = deviceSecurity.createDeviceSecurityService({
      powerMonitor,
      lockController,
      getDataRoot: () => temp,
      setIntervalFn: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
      clearIntervalFn: () => {}
    });

    await service.start();
    assert.strictEqual(intervals.length, 2);
    assert.strictEqual(intervals[0].ms, deviceSecurity.STORAGE_PROBE_INTERVAL_MS);
    assert.strictEqual(intervals[1].ms, deviceSecurity.IDLE_POLL_INTERVAL_MS);

    const originalId = service.getExpectedStorageId();
    const rotatedId = await service.rotateStorageIdentity();
    assert.notStrictEqual(rotatedId, originalId);
    assert.strictEqual(service.getExpectedStorageId(), rotatedId);

    powerMonitor.emit('lock-screen');
    assert.strictEqual(locks.pop().reason, 'screen-lock');

    unlocked = true;
    powerMonitor.emit('suspend');
    assert.strictEqual(locks.pop().reason, 'suspend');

    unlocked = true;
    powerMonitor.emit('resume');
    assert.strictEqual(locks.pop().reason, 'resume');

    unlocked = true;
    idleState = 'locked';
    service.checkIdleState();
    assert.strictEqual(locks.pop().reason, 'idle-state');

    unlocked = true;
    await fs.promises.unlink(path.join(temp, deviceSecurity.STORAGE_ID_FILE));
    await service.checkStorage();
    const storageLock = locks.pop();
    assert.strictEqual(storageLock.reason, 'storage-unavailable');
    assert.strictEqual(storageLock.options.reload, false);
    assert.strictEqual(storageLock.options.forceUi, true);

    service.stop();
  } finally {
    await fs.promises.rm(temp, { recursive: true, force: true });
  }
}

async function testBackupAgeSettings() {
  const now = Date.parse('2026-08-28T12:00:00.000Z');
  const current = backupHealth.ageState(new Date(now - (89 * 86400000)).toISOString(), 90, now);
  const due = backupHealth.ageState(new Date(now - (90 * 86400000)).toISOString(), 90, now);
  const never = backupHealth.ageState(null, 90, now);
  assert.strictEqual(current.state, 'current');
  assert.strictEqual(current.ageDays, 89);
  assert.strictEqual(due.state, 'due');
  assert.strictEqual(due.ageDays, 90);
  assert.strictEqual(never.state, 'never');
  assert.strictEqual(backupHealth.ageState('2026-01-01T00:00:00.000Z', 0, now).state, 'current');
  assert.deepStrictEqual(backupHealth.ALLOWED_REMINDER_DAYS, [0, 90, 180, 365]);
  assert.strictEqual(backupHealth.normalizeReminderDays(45), 90);
  assert.strictEqual(backupHealth.normalizeReminderDays(30), 90, 'retired 30-day reminders should migrate to 3 months');
  assert.strictEqual(backupHealth.normalizeReminderDays(60), 90, 'retired 60-day reminders should migrate to 3 months');

  const normalized = settingsManager._test.normalizeSettings({
    lastBackupAt: '2026-08-20T10:00:00Z',
    lastVerifiedBackupAt: 'not-a-date',
    lastVerifiedBackupCreatedAt: '2026-08-19T10:00:00Z',
    backupReminderDays: 180
  }, now);
  assert.strictEqual(normalized.lastBackupAt, '2026-08-20T10:00:00.000Z');
  assert.strictEqual(normalized.lastVerifiedBackupAt, null);
  assert.strictEqual(normalized.lastVerifiedBackupCreatedAt, '2026-08-19T10:00:00.000Z');
  assert.strictEqual(normalized.backupReminderDays, 180);
  assert(!Object.prototype.hasOwnProperty.call(normalized, 'backupPath'));

  const legacy = settingsManager._test.normalizeSettings({}, now);
  assert.strictEqual(legacy.lastBackupAt, null);
  assert.strictEqual(legacy.lastVerifiedBackupAt, null);
  assert.strictEqual(legacy.lastVerifiedBackupCreatedAt, null);
  assert.strictEqual(legacy.backupReminderDays, 90);
  assert.strictEqual(legacy.lastBackupVerificationMode, null);

  const { recordBackupMetadata } = require('../src/main/security-main')._test;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'safeledger-health-'));
  try {
    const created = new Date(Date.now() - 86400000).toISOString();
    const persist = async patch => {
      const loaded = await settingsManager.loadSettings(dir);
      await settingsManager.saveSettings(dir, { ...loaded.settings, ...patch });
    };
    const reload = async () => backupHealth.summarize((await settingsManager.loadSettings(dir)).settings);
    assert(await recordBackupMetadata(persist, created));
    assert(await recordBackupMetadata(persist, created, { verificationMode: 'legacy-current-session' }));
    assert.strictEqual((await reload()).verified.state, 'due');
    await settingsManager.saveUserSettings(dir, { appearance: 'light', lastBackupVerificationMode: 'backup-password' });
    assert.strictEqual((await reload()).verified.mode, 'legacy-current-session');
    assert(await recordBackupMetadata(persist, created, { verificationMode: 'backup-password' }));
    assert(backupHealth.hasCurrentVerification(await reload()));
    const fail = async () => { throw new Error('Simulated write failure'); };
    assert.strictEqual(await recordBackupMetadata(fail, created), false);
    assert.strictEqual(await recordBackupMetadata(fail, created, { verificationMode: 'backup-password' }), false);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

function testStaticBootstrapBoundary() {
  const root = path.join(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const bootstrap = fs.readFileSync(path.join(root, 'src/main/bootstrap.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
  const preload = fs.readFileSync(path.join(root, 'src/main/preload.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src/main/renderer.js'), 'utf8');
  const rendererServices = fs.readFileSync(path.join(root, 'src/main/renderer-services.js'), 'utf8');
  const rendererSecurity = fs.readFileSync(path.join(root, 'src/main/security-enhancements.js'), 'utf8');
  const settingsUi = fs.readFileSync(path.join(root, 'src/main/settings-ui.js'), 'utf8');
  const service = fs.readFileSync(path.join(root, 'src/main/device-security-main.js'), 'utf8');

  assert.strictEqual(pkg.main, 'src/main/bootstrap.js');
  assert(bootstrap.includes('function startAllowedRuntime()'));
  assert(bootstrap.includes("const mainRuntime = require('./main');"));
  assert(bootstrap.includes('mainRuntime.registerCoreIpcHandlers();'));
  assert(bootstrap.includes("ipc.on('panic-lock'"));
  assert(bootstrap.includes('lockController.lockSession'));
  assert(!bootstrap.includes("removeAllListeners('panic-lock')"), 'Central lock ownership must not depend on replacing another listener.');
  assert(!main.includes("ipc.on('panic-lock'"), 'main.js must not keep the retired Emergency Lock listener.');
  assert(bootstrap.includes('new SensitiveFingerprintSession()'));
  assert(bootstrap.includes('onLock: () => sensitiveFingerprints.clear()'));
  assert(bootstrap.includes("ipc.handle('device-storage-health'"));
  assert(bootstrap.includes("ipc.handle('device-reset-storage-identity'"));
  assert(!bootstrap.includes("ipc.handle('device-record-backup-"));
  assert(main.includes('async saveBackupMetadata(patch)'));
  assert(main.includes("win.webContents.send('result-save-settings', { settings: currentSettings })"));
  assert(!bootstrap.includes('filePath'), 'backup health persistence must not store backup paths');
  assert(preload.includes('getStorageHealth'));
  assert(preload.includes('resetStorageIdentity'));
  assert(preload.includes('getBackupHealth'));
  assert(!preload.includes('recordBackupSuccess'));
  assert(!preload.includes('recordBackupVerified'));
  assert(preload.includes('onSecuritySessionLocked'));
  assert.strictEqual(fs.existsSync(path.join(root, 'src/main/renderer-bridge.js')), false,
    'Device-security UI must not depend on the retired renderer pseudo-IPC bridge.');
  assert(renderer.includes('services.onSecuritySessionLocked'));
  assert(rendererServices.includes('function onSecuritySessionLocked(callback)'));
  assert(rendererSecurity.includes("const services = require('./renderer-services');"));
  assert(!rendererSecurity.includes('services.recordBackup'));
  assert(rendererSecurity.includes('result.metadataSaved === false'));
  assert(rendererSecurity.includes('services.resetStorageIdentity()'));
  assert(settingsUi.includes("makeSection('Device & Storage Security')"));
  assert(settingsUi.includes('services.getStorageHealth()'));
  assert(settingsUi.includes('services.getBackupHealth()'));
  assert(settingsUi.includes("[0, 'Off'], [90, '3 months'], [180, '6 months'], [365, '12 months']"));
  assert(service.includes("lockController.lockSession('storage-unavailable'"));
  assert(service.includes('rotateStorageIdentity'));
  assert(!service.includes('scrubContent'), 'device security must never invoke Self-Destruct cleanup');
}

(async () => {
  await testCentralLockController();
  await testStorageIdentityAndHealth();
  await testDeviceSecurityEvents();
  await testBackupAgeSettings();
  testStaticBootstrapBoundary();
  console.log('PASS SafeLedger centralized locks, OS events, storage protection/health, semantic renderer services, restore identity rotation, session-only cleanup, startup marker repair, and backup-age metadata.');
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
