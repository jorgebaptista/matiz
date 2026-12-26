import { fresh, restoreProgress } from "./game.js";
import { mergeAttempts, restoreAttempts, restoreSurvival } from "./survival.js";
import { streakPrefix } from "./streak.js";

const FORMAT = 1;
const SAVE_VERSION = 2;
export const MAX_BACKUP_LENGTH = 5_000_000;
const MAX_TIME = 8.64e15;
const localePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const saveKey = locale => `matiz.${locale}.v1`;

/** An expected problem with a backup file; `code` names its interface message. */
export class BackupError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const time = value => Number.isFinite(value) && Math.abs(value) <= MAX_TIME;
const progressFields = {
  box: count, seen: count, correct: count, incorrect: count, delayedReviews: count,
  reviewStep: value => Number.isSafeInteger(value) && value >= -1,
  lastSeen: time, dueAt: time, scheduledDueAt: time,
};

/** Read every edition's save, including editions this build does not contain. */
export function readSaves(storage) {
  const saves = {};
  for (const key of Object.keys(storage)) {
    const locale = /^matiz\.([a-z0-9-]+)\.v1$/i.exec(key)?.[1];
    if (!locale) continue;
    try {
      const save = JSON.parse(storage.getItem(key));
      if (isObject(save) && isObject(save.progress)) saves[locale] = save;
    } catch { /* The game also starts afresh from an unreadable save. */ }
  }
  return saves;
}

/** Serialise all editions and completed daily dates into one portable file. */
export function createBackup(saves, days, now = Date.now()) {
  return JSON.stringify({
    app: "matiz", format: FORMAT, exportedAt: new Date(now).toISOString(),
    saves, days: [...days].sort((a, b) => a - b),
  });
}

/** Validate an untrusted file in full, so a damaged one never changes any progress. */
export function parseBackup(text) {
  let backup;
  try { backup = text.length <= MAX_BACKUP_LENGTH && JSON.parse(text); }
  catch { throw new BackupError("backupInvalid"); }
  if (!isObject(backup) || backup.app !== "matiz" || !count(backup.format)) throw new BackupError("backupInvalid");
  if (backup.format > FORMAT) throw new BackupError("backupNewer");
  if (backup.format !== FORMAT || !isObject(backup.saves) || !Array.isArray(backup.days) || !backup.days.every(count))
    throw new BackupError("backupInvalid");
  for (const [locale, save] of Object.entries(backup.saves)) {
    if (!localePattern.test(locale) || !isObject(save)) throw new BackupError("backupInvalid");
    if (Number.isSafeInteger(save.version) && save.version > SAVE_VERSION) throw new BackupError("backupNewer");
    if (![1, SAVE_VERSION].includes(save.version) || !isObject(save.progress) ||
      !Object.entries(save.progress).every(([id, progress]) => id !== "__proto__" && isObject(progress) &&
        Object.entries(progressFields).every(([field, valid]) => progress[field] == null || valid(progress[field]))))
      throw new BackupError("backupInvalid");
  }
  return { saves: backup.saves, days: backup.days };
}

// Rounds in a v1 save belong to its own pack; their counted answers are already in progress.
function upgrade(save) {
  if (!save) return fresh();
  const progress = restoreProgress(save);
  return save.version === 1 ? { ...fresh(), progress } : { ...save, progress };
}

/**
 * Keep one device's whole record for a word. Adding tallies would count shared answers twice.
 * Later copies of a record never have fewer delayed reviews or views, so they always win.
 */
function furthest(mine, theirs) {
  const rank = p => [Math.max(p.delayedReviews ?? 0, p.legacyLearned ? 1 : 0), p.seen ?? 0, p.lastSeen ?? 0];
  const a = rank(mine), b = rank(theirs);
  const difference = a.findIndex((value, index) => value !== b[index]);
  return difference >= 0 && b[difference] > a[difference] ? theirs : mine;
}

function newerDaily(mine, theirs, today) {
  if (!count(theirs?.day) || theirs.day > today || !Array.isArray(theirs.answers)) return false;
  if (!count(mine?.day) || !Array.isArray(mine.answers)) return true;
  return theirs.day > mine.day || (theirs.day === mine.day && theirs.answers.length > mine.answers.length);
}

/** Combine two saves of one edition without losing or double-counting either side. */
export function mergeSave(local, incoming, today) {
  const mine = upgrade(local), theirs = upgrade(incoming);
  const progress = { ...mine.progress };
  for (const [id, record] of Object.entries(theirs.progress))
    progress[id] = Object.hasOwn(progress, id) ? furthest(progress[id], record) : record;
  const merged = { ...mine, progress, active: false, dailyActive: false, survivalActive: false };

  // An older file must not reopen a round that was finished here after the export.
  if (!mine.session && !Object.keys(mine.progress).length) {
    merged.session = theirs.session ?? null;
    if (theirs.parkedSessions) merged.parkedSessions = theirs.parkedSessions;
  }
  if (newerDaily(mine.daily, theirs.daily, today)) {
    merged.daily = theirs.daily;
    delete merged.dailyReplay;
  }

  const best = value => count(value) ? value : 0;
  const answerBest = Math.max(best(mine.answerBest), best(theirs.answerBest));
  if (answerBest) {
    merged.answerBest = answerBest;
    merged.answerRun = best(best(mine.answerBest) ? mine.answerRun : theirs.answerRun);
  }
  const attempts = mergeAttempts(restoreAttempts(theirs.survivalAttempts), restoreAttempts(mine.survivalAttempts));
  if (Object.keys(attempts).length) merged.survivalAttempts = attempts;
  const bests = { ...mine.survivalBests };
  if (isObject(theirs.survivalBests)) for (const [version, score] of Object.entries(theirs.survivalBests))
    if (/^s1-[a-f0-9]{8}$/.test(version)) bests[version] = Math.max(best(bests[version]), best(score));
  if (Object.keys(bests).length) merged.survivalBests = bests;
  const survival = mine.survival ?? restoreSurvival(theirs.survival);
  if (survival) merged.survival = survival;
  return merged;
}

/** Merge a parsed backup into storage; return whether it added anything. Failed writes are undone. */
export function importBackup(storage, backup, today) {
  const local = readSaves(storage);
  const writes = new Map();
  for (const [locale, incoming] of Object.entries(backup.saves)) {
    const merged = JSON.stringify(mergeSave(local[locale], incoming, today));
    if (merged !== JSON.stringify(mergeSave(local[locale], local[locale], today))) writes.set(saveKey(locale), merged);
  }
  for (const day of backup.days)
    if (day <= today && storage.getItem(streakPrefix + day) === null) writes.set(streakPrefix + day, "1");
  const previous = [...writes.keys()].map(key => [key, storage.getItem(key)]);
  try {
    for (const [key, value] of writes) storage.setItem(key, value);
  } catch (error) {
    // Remove additions first: a full store may need that room to take the old values back.
    for (const [key] of previous) storage.removeItem(key);
    for (const [key, value] of previous) if (value !== null) storage.setItem(key, value);
    throw error;
  }
  return writes.size > 0;
}
