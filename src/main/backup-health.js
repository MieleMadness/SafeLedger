'use strict';

const DEFAULT_REMINDER_DAYS = 90;
const ALLOWED_REMINDER_DAYS = Object.freeze([0, 90, 180, 365]);

function normalizeTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeReminderDays(value) {
  const parsed = Number.parseInt(value, 10);
  return ALLOWED_REMINDER_DAYS.includes(parsed) ? parsed : DEFAULT_REMINDER_DAYS;
}

function ageState(timestamp, reminderDays = DEFAULT_REMINDER_DAYS, now = Date.now()) {
  const days = normalizeReminderDays(reminderDays);
  const normalized = normalizeTimestamp(timestamp);
  if (!normalized) return { state: 'never', ageDays: null, reminderDays: days };
  const ageMs = Number(now) - new Date(normalized).getTime();
  if (ageMs < 0) return { state: 'due', ageDays: null, reminderDays: days, reason: 'Check device date' };
  const ageDays = Math.floor(ageMs / 86400000);
  if (days === 0) return { state: 'current', ageDays, reminderDays: days };
  return { state: ageDays >= days ? 'due' : 'current', ageDays, reminderDays: days };
}

function normalizeMode(mode) {
  return ['backup-password', 'legacy-current-session'].includes(mode) ? mode : null;
}

function summarize(settings = {}, now = Date.now()) {
  const reminderDays = normalizeReminderDays(settings.backupReminderDays);
  // Disabling reminders must not make an old copy count as recent forever.
  const freshnessDays = reminderDays || DEFAULT_REMINDER_DAYS;
  const exported = normalizeTimestamp(settings.lastBackupAt);
  const verifiedBackupCreatedAt = normalizeTimestamp(settings.lastVerifiedBackupCreatedAt);
  const checked = normalizeTimestamp(settings.lastVerifiedBackupAt);
  const backup = ageState(exported, freshnessDays, now);
  const verified = ageState(checked, freshnessDays, now);
  verified.mode = normalizeMode(settings.lastBackupVerificationMode);
  const copy = ageState(verifiedBackupCreatedAt, freshnessDays, now);
  if (checked && !verified.reason) {
    if (verified.mode === 'legacy-current-session') verified.reason = 'Legacy compatibility check only';
    else if (!verified.mode || !verifiedBackupCreatedAt) verified.reason = 'Independent verification unknown';
    else if (verifiedBackupCreatedAt > checked) verified.reason = 'Check device date';
    else if (copy.state !== 'current') verified.reason = 'Verified copy is out of date';
    else if (exported !== verifiedBackupCreatedAt) verified.reason = 'Latest export needs verification';
    else if (verified.state === 'due') verified.reason = 'Verification is due';
    if (verified.reason) verified.state = 'due';
  }
  return { reminderDays, backup, verified, verifiedBackupCreatedAt };
}

function hasCurrentVerification(health) {
  return health?.backup?.state === 'current' && health.verified?.state === 'current' &&
    health.verified.mode === 'backup-password' && !!health.verifiedBackupCreatedAt;
}

module.exports = {
  DEFAULT_REMINDER_DAYS,
  ALLOWED_REMINDER_DAYS,
  normalizeTimestamp,
  normalizeMode,
  hasCurrentVerification,
  normalizeReminderDays,
  ageState,
  summarize
};
