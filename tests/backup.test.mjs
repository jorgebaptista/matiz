import assert from "node:assert/strict";
import test from "node:test";
import { createBackup, importBackup, mergeSave, parseBackup, readSaves } from "../src/backup.js";
import { answer, fresh, learned, levels, next, restoreState, start, startDaily, wordsById } from "../src/game.js";
import { dailyDay } from "../src/daily.js";
import { createSurvival, survivalAttempt, survivalId } from "../src/survival.js";
import { loadDays, streakPrefix } from "../src/streak.js";

const DAY = 86_400_000;
const now = Date.parse("2026-12-26T12:00:00Z");
const today = dailyDay(now);
const key = "matiz.pt-PT.v1";
const copy = value => JSON.parse(JSON.stringify(value));

/** Mimic localStorage: values are enumerable keys and methods are not. */
function memoryStorage(entries = {}, limit = Infinity) {
  return Object.create({
    getItem(name) { return Object.hasOwn(this, name) ? this[name] : null; },
    setItem(name, value) {
      const size = Object.entries(this).reduce((sum, [k, v]) => sum + (k === name ? 0 : v.length), 0);
      if (size + value.length > limit) throw new Error("QuotaExceededError");
      this[name] = value;
    },
    removeItem(name) { delete this[name]; },
  }, Object.getOwnPropertyDescriptors(entries));
}
const stored = saves => Object.fromEntries(Object.entries(saves).map(([locale, save]) => [`matiz.${locale}.v1`, JSON.stringify(save)]));
const transfer = (from, to, at = today) => importBackup(to, parseBackup(createBackup(readSaves(from), loadDays(from), now)), at);

function playRound(state, when, correct = true) {
  start(state, when, () => 0.5);
  while (state.session.cursor < state.session.cards.length) {
    const card = state.session.cards[state.session.cursor];
    answer(state, correct || card.correction ? card.key : null, when);
    next(state);
  }
  const words = state.session.cards.map(card => card.id);
  state.session = null;
  state.active = false;
  return words;
}

test("a backup moves every language, the streak and an unfinished round to a new device", () => {
  const state = fresh();
  const [id] = playRound(state, now - 3 * DAY);
  start(state, now, () => 0.5);
  answer(state, state.session.cards[0].key, now);
  const english = { ...fresh(), progress: { mend: { box: 1, seen: 1, correct: 1, incorrect: 0, lastSeen: now } }, answerBest: 7, answerRun: 2 };
  const phone = memoryStorage({ ...stored({ "pt-PT": state, "en-GB": english }), [streakPrefix + (today - 1)]: "1", [streakPrefix + today]: "1", "matiz.theme": "dark" });
  const browser = memoryStorage();
  assert.equal(transfer(phone, browser), true);
  const restored = restoreState(JSON.parse(browser.getItem(key)));
  assert.equal(restored.progress[id].seen, state.progress[id].seen);
  assert.deepEqual(restored.session, copy(state.session));
  assert.equal(restored.active, false);
  assert.equal(restored.answerBest, state.answerBest);
  assert.equal(JSON.parse(browser.getItem("matiz.en-GB.v1")).answerRun, 2);
  assert.deepEqual(loadDays(browser), new Set([today - 1, today]));
  assert.equal(browser.getItem("matiz.theme"), null);
});

test("importing the same file again changes nothing", () => {
  const state = fresh();
  playRound(state, now - DAY);
  startDaily(state, now);
  answer(state, state.daily.cards[0].key, now);
  const phone = memoryStorage(stored({ "pt-PT": state }));
  const browser = memoryStorage();
  transfer(phone, browser);
  const once = copy(browser);
  assert.equal(transfer(phone, browser), false);
  assert.deepEqual(copy(browser), once);
  assert.equal(transfer(phone, phone), false);
});

test("an old backup cannot rewind newer progress or reopen a finished round", () => {
  const state = fresh();
  const words = playRound(state, now - 5 * DAY);
  start(state, now - 5 * DAY, () => 0.5);
  answer(state, state.session.cards[0].key, now - 5 * DAY);
  const old = copy(state);
  while (state.session.cursor < state.session.cards.length) {
    if (state.session.answers.length === state.session.cursor)
      answer(state, state.session.cards[state.session.cursor].key, now - 5 * DAY);
    next(state);
  }
  state.session = null;
  playRound(state, now);
  assert.ok(learned(state, wordsById.get(words[0])));
  const merged = mergeSave(copy(state), old, today);
  assert.deepEqual(merged.progress, copy(state.progress));
  assert.equal(merged.session, null);
});

test("each word keeps the more advanced record without adding answers together, in either direction", () => {
  const [a, b, c, d] = levels[0].words.map(word => word.id);
  const record = (seen, delayedReviews, lastSeen, extra = {}) =>
    ({ box: 1, seen, correct: seen, incorrect: 0, delayedReviews, reviewStep: 1, lastSeen, dueAt: lastSeen + DAY, ...extra });
  const phone = { ...fresh(), progress: { [a]: record(5, 3, now - DAY), [b]: record(2, 0, now), [c]: record(1, 0, now, { legacyLearned: true }) }, answerBest: 9, answerRun: 1 };
  const browser = { ...fresh(), progress: { [a]: record(6, 0, now), [b]: record(4, 0, now - DAY), [c]: record(3, 0, now), [d]: record(1, 0, now) }, answerBest: 4, answerRun: 3 };
  for (const [local, incoming] of [[phone, browser], [browser, phone]]) {
    const { progress, answerBest } = mergeSave(copy(local), copy(incoming), today);
    assert.deepEqual([a, b, c, d].map(id => progress[id].seen), [5, 4, 1, 1]);
    assert.equal(answerBest, 9);
  }
  assert.equal(mergeSave(copy(browser), copy(phone), today).answerRun, 3);
});

test("the local round survives when both devices have one", () => {
  const phone = fresh(), browser = fresh();
  start(phone, now, () => 0.1);
  start(browser, now, () => 0.9);
  answer(browser, browser.session.cards[0].key, now);
  assert.deepEqual(mergeSave(copy(browser), copy(phone), today).session, copy(browser.session));
});

test("the daily keeps the latest day, then the attempt with more answers, and never a future one", () => {
  const daily = (day, answers) => ({ ...fresh(), daily: { day, cards: [{}, {}, {}, {}], cursor: answers.length, answers } });
  const pick = (mine, theirs) => mergeSave(mine, theirs, today).daily;
  assert.deepEqual(pick(daily(today, ["a"]), daily(today, ["b", "c"])).answers, ["b", "c"]);
  assert.deepEqual(pick(daily(today, ["a", "b", "c", "d"]), daily(today, ["w", "x", "y", "z"])).answers, ["a", "b", "c", "d"]);
  assert.equal(pick(daily(today - 1, ["a"]), daily(today, [])).day, today);
  assert.equal(pick(daily(today, []), daily(today - 1, ["a", "b", "c", "d"])).day, today);
  assert.equal(pick(daily(today, []), daily(today + 1, ["a"])).day, today);
  const replay = { ...daily(today - 1, ["a", "b", "c", "d"]), dailyReplay: { day: today - 1 } };
  assert.equal(Object.hasOwn(mergeSave(replay, daily(today, ["a"]), today), "dailyReplay"), false);
});

test("challenges keep the best score and the first attempt", () => {
  const run = createSurvival(levels, 42);
  const attempt = answers => {
    const state = { ...run, answers, cursor: answers.length };
    return { [survivalId(run)]: survivalAttempt(state) };
  };
  const right = run.cards.slice(0, 3).map(card => card.key);
  const save = (score, survivalAttempts) => ({ ...fresh(), survivalBests: { [run.version]: score }, survivalAttempts });
  const merge = (mine, theirs) => mergeSave(mine, theirs, today);
  const ahead = merge(save(1, attempt(right.slice(0, 1))), save(3, attempt(right)));
  assert.equal(ahead.survivalBests[run.version], 3);
  assert.deepEqual(ahead.survivalAttempts[survivalId(run)].answers, right);
  const behind = merge(save(3, attempt(right)), save(1, attempt(right.slice(0, 1))));
  assert.deepEqual(behind.survivalAttempts[survivalId(run)].answers, right);
  assert.equal(behind.survivalBests[run.version], 3);
});

test("a version 1 save keeps its learned words when imported", () => {
  const id = levels[0].words[0].id;
  const merged = mergeSave(undefined, { version: 1, progress: { [id]: { box: 2, seen: 2, correct: 2, incorrect: 0, lastSeen: now } }, sessions: {} }, today);
  assert.equal(merged.version, 2);
  assert.ok(learned(restoreState(merged), wordsById.get(id)));
});

test("languages and words this build does not know are kept for a later update", () => {
  const save = { ...fresh(), progress: { futuro: { box: 1, seen: 1, lastSeen: now } } };
  const browser = memoryStorage();
  transfer(memoryStorage(stored({ "pt-PT": save, "es": save })), browser);
  assert.equal(JSON.parse(browser.getItem("matiz.es.v1")).progress.futuro.seen, 1);
  assert.equal(restoreState(JSON.parse(browser.getItem(key))).progress.futuro.seen, 1);
});

test("future streak days are ignored", () => {
  const browser = memoryStorage();
  importBackup(browser, parseBackup(createBackup({}, new Set([today, today + 1]), now)), today);
  assert.deepEqual(loadDays(browser), new Set([today]));
});

test("damaged, foreign and newer files are rejected with the right message", () => {
  const valid = JSON.parse(createBackup({ "pt-PT": fresh() }, new Set([today]), now));
  const code = value => {
    try { parseBackup(typeof value === "string" ? value : JSON.stringify(value)); } catch (error) { return error.code; }
  };
  assert.equal(code(valid), undefined);
  const record = progress => ({ ...valid, saves: { "pt-PT": { version: 2, progress } } });
  for (const bad of [
    "", "null", "[]", "{", '{"app":"matiz"}', "x".repeat(5_000_001),
    { ...valid, app: "other" }, { ...valid, format: 0 }, { ...valid, saves: [] }, { ...valid, days: undefined },
    { ...valid, days: ["1"] }, { ...valid, days: [-1] }, { ...valid, saves: { "../x": fresh() } },
    { ...valid, saves: { "pt-PT": null } }, { ...valid, saves: { "pt-PT": { version: 2 } } },
    record({ x: 1 }), record({ x: { seen: "1" } }), record({ x: { seen: -1 } }), record({ x: { dueAt: 1e300 } }),
    '{"app":"matiz","format":1,"days":[],"saves":{"pt-PT":{"version":2,"progress":{"__proto__":{}}}}}',
  ]) assert.equal(code(bad), "backupInvalid", JSON.stringify(bad)?.slice(0, 80));
  assert.equal(code({ ...valid, format: 2, saves: "changed" }), "backupNewer");
  assert.equal(code({ ...valid, saves: { "pt-PT": { version: 3 } } }), "backupNewer");
});

test("a full store undoes the whole import", () => {
  const big = { ...fresh(), progress: Object.fromEntries(Array.from({ length: 50 }, (_, i) => ["w" + i, { box: 1, seen: 1, lastSeen: now }])) };
  const small = { ...fresh(), progress: { w0: { box: 2, seen: 2, lastSeen: now } } };
  const browser = memoryStorage(stored({ "pt-PT": small }), 6000);
  const before = copy(browser);
  assert.throws(() => transfer(memoryStorage(stored({ "pt-PT": big, "en-GB": big })), browser), /Quota/);
  assert.deepEqual(copy(browser), before);
});
