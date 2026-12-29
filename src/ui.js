import {
  levels,
  fresh,
  learned,
  wordsById,
  restoreState,
  start,
  answer, answerRecall, recallPrompt, wordStage, RETAINED_REVIEWS,
  next,
  collectionCounts, nextMilestone, finish, missedWords, retryMissed,
  roundScore,
  hasDaily, startDaily, retryDaily, activeSession, practiceLevels, startSurvival, reconcileSurvival,
} from "./game.js";
import { locale, survivalArchives } from "./pack.js";
import { dailyDay } from "./daily.js";
import { flamePath, completedDay, loadDays, streakCounts, streakPrefix } from "./streak.js";
import { translate, storageKey } from "./i18n.js";
import { escapeHTML as esc } from "./html.js";
import { resultImage } from "./share-image.js";
import { readChallenge, survivalVersion, survivalId } from "./survival.js";
import { BackupError, createBackup, importBackup, MAX_BACKUP_LENGTH, parseBackup, readSaves } from "./backup.js";

const t = (key, values) => esc(translate(key, values));

const root = document.querySelector("#game");
const alert = document.querySelector("#storage-alert");
const bundledApp = location.protocol === "file:" && location.pathname.startsWith("/android_asset/");
const editionPicker = document.querySelector("#edition-picker").content.querySelector("select");
const canSwitch = (bundledApp || /^https?:$/.test(location.protocol)) && editionPicker.options.length > 1;
function themeControl() {
  const button = document.querySelector("#theme-control").content.firstElementChild.cloneNode(true);
  button.setAttribute("aria-pressed", String(document.documentElement.dataset.theme === "dark"));
  return button.outerHTML;
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    const restored = restoreState(saved);
    if (restored.dailyActive && restored.daily.day !== dailyDay()) restored.dailyActive = false;
    return restored;
  } catch {
    return fresh();
  }
}
let playedDays = new Set();
try { playedDays = loadDays(localStorage); } catch { alert.hidden = false; }
let state = restore();
let invitation = null;
let shareCard = null;
let renderVersion = 0;
function save() {
  const day = completedDay(state.daily);
  const newlyCompleted = day !== undefined && !playedDays.has(day);
  if (newlyCompleted) playedDays.add(day);
  try {
    if (newlyCompleted) localStorage.setItem(streakPrefix + day, "1");
    if (state.survivalAttempts) {
      let previous;
      try { previous = JSON.parse(localStorage.getItem(storageKey)); }
      catch { previous = null; }
      reconcileSurvival(state, previous);
    }
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    alert.hidden = false;
  }
}
const badge =
  '<span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>';
const header = () =>
  '<header><span class="brand">' +
  badge +
  t("brand") + '</span><div class="header-tools">' + (canSwitch ? editionPicker.outerHTML :
    '<span class="locale">' + esc(locale.languageName) + '</span>') + themeControl() + '</div></header>';
const bandById = new Map(levels.map((level) => [level.id, level]));
const difficultyKeys = ["entryBand", "easyBand", "mediumBand", "hardBand"];
function wordHeading(word) {
  const key = difficultyKeys[word.levelId];
  const label = key ? t(key) : esc(bandById.get(word.levelId).name);
  return '<div class="word-heading"><h1>' + esc(word.word) + '</h1><span class="difficulty" data-band="' +
    esc(word.levelId) + '">' + label + '</span></div>';
}
const stages = ["discovered", "learning", "learned", "retained"];
function stageBar(word, card) {
  const status = wordStage(state, word);
  const stageIndex = stages.indexOf(status);
  const reviews = state.progress[word.id]?.delayedReviews ?? 0;
  const stage = t(status);
  const label = card ? "" : ' aria-label="' + esc(word.word) + ', ' + stage + '"';
  const caption = card ? '<span>' + stage +
    (card.learnedReview ? ' <small>· ' + t("reviewLabel") + '</small>' : '') +
    '</span><i class="stage-chevron" aria-hidden="true"></i>' : "";
  return '<details class="word-stage" data-stage="' + status + '"><summary' + label + '>' +
    '<span class="stage-track" aria-hidden="true">' +
    stages.map((_, index) =>
      index === stageIndex ? '<i class="filled current"></i>' : index < stageIndex ? '<i class="filled"></i>' : '<i></i>'
    ).join("") + '</span>' + caption + '</summary>' +
    '<p class="stage-tip">' + (card ? "" : '<strong>' + stage + '</strong><br>') + t("stageTip." + status, { count: reviews, total: RETAINED_REVIEWS }) + '</p></details>';
}
function currentWordStage() {
  if (state.survivalActive) return;
  const session = activeSession(state);
  const word = wordsById.get(session?.cards[session.cursor]?.id);
  if (word) return wordStage(state, word);
}
function recallQuestion(prompt) {
  return '<section class="question"><h1>' + t("recallPrompt") + '</h1><p>' + esc(prompt) + '</p></section>' +
    '<form class="recall-form"><input name="word" required type="text" autocomplete="off" autocapitalize="none" spellcheck="false"' +
    ' aria-label="' + t("recallWord") + '" aria-describedby="recall-result"><button class="primary" type="submit">' +
    t("recallCheck") + '</button><p id="recall-result" role="status"></p></form>' +
    '<button class="unsure" data-action="recall-options">' + t("recallOptions") + '</button>';
}
function reviewTime(word) {
  const progress = state.progress[word.id];
  const due = progress?.dueAt;
  if (!Number.isFinite(due)) return "";
  if (due <= Date.now())
    return '<p class="review-time">' + t("reviewAvailable") + '</p>';
  const when = new Intl.DateTimeFormat(locale.locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(due);
  return (
    '<p class="review-time">' +
    t("nextReview", { when }) +
    "</p>"
  );
}
function action(id, label, symbol = "→") {
  const isNext = id === "next";
  return (
    '<button class="primary" data-action="' + id + '"' +
    (isNext ? ' aria-keyshortcuts="Space"' : "") + '>' +
    esc(label) +
    '<span aria-hidden="true">' +
    (isNext ? '<kbd>' + t("spaceKey") + '</kbd>' : "") +
    symbol + '</span></button>'
  );
}
const reportUrl = document.querySelector('meta[name="matiz-report-url"]').content;
/** Link to the website's report form with the answered question filled in. Empty when reporting is off. */
function reportLink(card, word, value) {
  if (!reportUrl) return "";
  const question = new URLSearchParams({ id: card.id, word: word.phrase ?? word.word, key: card.key ?? word.key, answer: value ?? "" });
  for (const option of card.options) question.append("option", option);
  return '<a class="unsure report" target="_blank" rel="noopener" href="' + esc(reportUrl + "#" + question) + '">' + t("report") + '</a>';
}
const icon = (name, shapes) =>
  '<svg class="row-icon ' + name + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  shapes + '</svg>';
/** Where today's daily stands: "unplayed", "started" or "completed". */
function dailyStatus() {
  const daily = state.daily;
  if (daily?.day !== dailyDay() || !daily.answers.length) return "unplayed";
  return daily.answers.length === daily.cards.length ? "completed" : "started";
}
const dailyButton = () =>
  '<div class="daily-row"><button class="daily" data-action="daily" aria-describedby="daily-status">' +
  icon("calendar", '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7.5 3v4m9-4v4M3 10h18m-14.5 5.5 2.4 2.3 4.8-5"/>') +
  '<strong>' + t("daily") + '</strong></button>' +
  '<span hidden id="daily-status">' + t("dailyCompleted") + '</span>' + streakLine() + '</div>';
const practiceButton = () =>
  '<button class="practice" data-action="start">' +
  icon("cards", '<rect x="4" y="7" width="11" height="14" rx="2"/><path d="M9 3h8a3 3 0 0 1 3 3v11"/>') +
  '<strong>' + t("practice") + '</strong><span class="row-note">' +
  (state.session ? t("inProgress") : '<span aria-hidden="true">→</span>') + '</span></button>';
/** Lead with the unfinished daily, then with practice once today's words are done. */
function mainAction(status) {
  if (!hasDaily) return action("start", translate(state.session ? "resume" : "play"));
  if (status === "completed") return action("start", translate(state.session ? "resume" : "practice"));
  return '<div class="daily-row">' + action("daily", translate(status === "started" ? "resumeDaily" : "playDaily")) +
    streakLine() + '</div>';
}

function flame(count, label) {
  return '<span class="flame" role="img" aria-label="' + label + '" title="' + label + '">' +
    '<svg aria-hidden="true" viewBox="0 0 40 48" preserveAspectRatio="none">' +
    '<path d="' + flamePath + '"/></svg>' +
    '<b aria-hidden="true">' + count + '</b></span>';
}
function dailyStreakBadge() {
  const { current, best, freezes, protectedYesterday } = streakCounts(playedDays, dailyDay());
  if (!best) return "";
  const balance = t("freezeBalance", { count: freezes });
  const freeze = protectedYesterday ? t("freezeUsed") + " · " + balance : balance;
  const label = current ? t("dailyStreak", { count: current }) : t("dailyStreakLabel");
  return '<summary aria-label="' + label + ' · ' + freeze + '">' +
    flame(current, label) + (freezes || protectedYesterday ? '<span class="freeze" aria-hidden="true">❄</span>' : '') +
    '</summary><p>' + t("bestStreak", { count: best }) + ' · ' + freeze +
    '</p><p>' + t("freezeRule") + '</p>';
}
function streakLine() {
  return '<details class="streak daily-streak">' + dailyStreakBadge() + '</details>';
}

function refreshDailyButton() {
  const line = root.querySelector(".daily-streak");
  if (line) {
    const dailyShare = root.querySelector("[data-share-streak]");
    if (dailyShare && Number(dailyShare.dataset.shareStreak) !== streakCounts(playedDays, dailyDay()).current) {
      render();
      return;
    }
    const badge = dailyStreakBadge();
    if (line.dataset.badge !== badge) {
      line.innerHTML = badge;
      line.dataset.badge = badge;
    }
  }
  // Midnight or another tab can change which game comes first.
  if (root.querySelector(".hero") && root.dataset.daily !== dailyStatus()) render();
}
function home() {
  const available = practiceLevels(dailyDay(), state.progress);
  const { total: wordTotal, mastered: total } = collectionCounts(state, available);
  const status = dailyStatus();
  const dailyFirst = hasDaily && status !== "completed";
  root.dataset.daily = status;
  return (
    header() +
    '<section class="hero"><div class="art" aria-hidden="true">' +
    [...locale.strings.heroArt].map((letter) => '<i>' + esc(letter) + '</i>').join('') + '</div>' +
    '<h1>' + t("heroTitle") + '</h1><p>' + (dailyFirst ? t("dailyIntro") : esc(locale.description)) + '</p>' +
    mainAction(status) +
    '</section>' + (dailyFirst ? practiceButton() : hasDaily ? dailyButton() : '') +
    '<button class="survival" data-action="survival"><span class="survival-icon" aria-hidden="true">⚡</span><strong>' +
    t(state.survival && state.survival.cursor < state.survival.cards.length ? "resumeSurvival" : "survival") +
    '</strong><span class="row-note">' + t("personalBest", { count: state.survivalBests?.[survivalVersion(levels)] ?? 0 }) + '</span></button>' +
    '<div class="section-title"><h2>' + t("yourWords") + '</h2><span>' +
    t("learnedTotal", { count: total, total: wordTotal }) +
    '</span></div><div class="levels">' +
    available
      .map((level) => {
        const seen = level.words.filter(
          (w) => state.progress[w.id]?.seen,
        ).length;
        return (
          '<details class="band"><summary class="level"><span class="number">' +
          (level.id === "0" ? t("entryBadge") : esc(level.id)) +
          '</span><span class="level-text"><strong>' +
          esc(level.name) +
          "</strong><small>" +
          t("seenTotal", { count: seen, total: level.words.length }) +
          '</small></span><span class="trail" aria-hidden="true">›</span></summary><ul>' +
          level.words
            .map(
              (w) =>
                "<li><span>" +
                esc(w.word) +
                (state.progress[w.id]?.seen ? "<small class=\"synonym\">" + esc(w.key) + "</small>" : "") +
                "</span>" + stageBar(w) + "</li>",
            )
            .join("") +
          "</ul></details>"
        );
      })
      .join("") +
    "</div>"
  );
}
function roundTop(s, card) {
  const start = s.retryStart ?? 0;
  const cursor = s.cursor - start;
  const caption = state.survivalActive ? t("survival") : state.dailyActive ? t(state.dailyReplay ? "dailyRetry" : "daily") : card.correction ? t("correction") : card.practice ? t("practice") : "";
  return (
    '<div class="nav"><button class="back" data-action="home"><span aria-hidden="true">‹</span> ' + t("home") + '</button><div class="header-tools"><span class="position">' +
    (state.survivalActive ? '' : t("wordPosition", { count: cursor + 1, total: s.cards.length - start })) +
    '</span>' + themeControl() + '</div></div>' + (state.survivalActive ? '' : '<div class="steps" aria-hidden="true">' +
    s.cards.slice(start)
      .map(
        (_, i) =>
          '<i class="' +
          (i < cursor ? "done" : i === cursor ? "here" : "") +
          '"></i>',
      )
      .join("") +
    "</div>") + (caption ? '<div class="eyebrow">' + caption + "</div>" : "") +
    (state.survivalActive ? survivalStats(s) : '')
  );
}
function survivalStats(s, summary = false) {
  const stats = [["currentScore", roundScore(s)], ["yourBest", Math.max(roundScore(s), state.survivalBests?.[s.version] ?? 0)]];
  if (s.target != null) stats.push(["challenger", s.target]);
  return '<dl class="survival-stats' + (summary ? ' final-stats' : '') + '">' + stats.map(([key, value], index) =>
    '<div><dt>' + t(key) + '</dt><dd data-stat="' + key + '"' +
    (summary && index === 0 ? ' class="score"' : '') + '>' + esc(value) + '</dd></div>').join('') + '</dl>';
}
function play(s) {
  if (s.cursor >= s.cards.length) return summary(s);
  const card = s.cards[s.cursor],
    word = state.survivalActive ? card : wordsById.get(card.id);
  const answered = s.answers.length > s.cursor,
    value = s.answers[s.cursor],
    correct = value === (card.key ?? word.key);
  const top = roundTop(s, card);
  if (answered) {
    const status = correct
      ? t("correct")
      : value === null
        ? t("skipped")
        : t("incorrect");
    return (
      top +
      '<section class="feedback"><div class="feedback-status"><div class="result ' +
      (correct ? "good" : "learn") +
      '">' +
      status +
      "</div>" + (correct && !card.correction && !(state.dailyActive && state.dailyReplay) && state.answerRun >= 1
        ? '<details class="run-tip"><summary class="answer-run" data-tier="' +
          (state.answerRun <= 3 ? "low" : state.answerRun >= 8 ? "high" : "mid") + '" aria-label="' + t("answerRun", { count: state.answerRun }) + '">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 1 3 14h7l-1 9L21 9h-8z"/></svg>' +
          '<span class="run-count" aria-hidden="true"><span>' + state.answerRun + '</span></span></summary><p>' +
          t("answerRunTip", { count: state.answerRun }) + '</p></details>' : '') + '</div>' + wordHeading(word) + '<p class="meaning">' +
      esc(card.key ?? word.key) +
      '</p><div class="example"><h2>' + t("example") + '</h2><blockquote>' +
      esc(word.example) +
      "</blockquote></div>" +
      (state.survivalActive ? "" : stageBar(word, card)) +
      (state.dailyActive || state.survivalActive ? "" : !correct && !card.correction
        ? '<p class="review-time">' + t("endRetry") + '</p>' : reviewTime(word)) +
      (value && !correct
        ? '<p class="your">' + t("yourAnswer", { answer: value }) + '</p>'
        : "") +
      "</section>" +
      action(
        "next",
        translate(s.cursor === s.cards.length - 1 || (state.survivalActive && !correct) ? "result" : "nextWord"),
      ) + reportLink(card, word, value)
    );
  }
  if (card.recall && !card.correction && !state.dailyActive && !state.survivalActive) {
    const prompt = recallPrompt(word);
    if (prompt) return top + recallQuestion(prompt);
  }
  return (
    top +
    '<section class="question">' + wordHeading(word) +
    (word.phrase ? '<p><i>' + esc(word.phrase) + '</i></p>' : '') +
    '<p>' + t("prompt") + '</p></section>' +
    '<div class="choices">' +
    card.options
      .map(
        (opt, i) =>
          '<button class="choice" data-action="answer-' + i + '" aria-keyshortcuts="' + (i + 1) +
          '"><span aria-hidden="true">' + (i + 1) +
          "</span>" +
          esc(opt) +
          "</button>",
      )
      .join("") +
    "</div>" +
    '<button class="unsure" data-action="unsure">' + t("unsure") + '</button>'
  );
}
function dailyLabel(s) {
  const date = new Intl.DateTimeFormat(locale.locale, { day: "numeric", month: "short", timeZone: "UTC" });
  return t("daily") + " · " + esc(date.format(s.day * 86_400_000)) + (s.debut ? "" : " · " + t("dailyEncore"));
}
function collectionPanel(session) {
  const collection = session.collection?.retained == null ? collectionCounts(state) : session.collection;
  const { total, discovered, mastered, retained } = collection;
  if (!total) return "";
  const discoveries = session.discoveries ?? 0, promotions = session.promotions ?? 0;
  const consolidations = session.consolidations ?? 0;
  const gains = [];
  if (discoveries) gains.push(t("roundDiscovered", { count: discoveries }));
  if (promotions) gains.push(t("roundLearned", { count: promotions }));
  if (consolidations) gains.push(t("roundRetained", { count: consolidations }));
  if (!gains.length) gains.push(t("roundPractised", { count: new Set(session.cards.map(c => c.id)).size }));
  const goal = nextMilestone(mastered, total);
  const hit = session.milestone;
  const segment = (kind, count, gain) =>
    '<i class="' + kind + '" style="width:' + (100 * count / total) + '%;--from:' +
    (count ? Math.max(0, count - gain) / count : 1) + '"></i>';
  const legend = [
    ["stageRetained", retained],
    ["stageLearned", mastered - retained],
    ["stageLearning", discovered - mastered],
    ["unseen", total - discovered],
  ];
  return '<section class="collection-progress"><h2>' + t("yourWords") + '</h2><p class="round-gains">' +
    gains.join(" · ") + '</p><div class="collection-bar" aria-hidden="true">' +
    segment("discovered", discovered, discoveries) + segment("mastered", mastered, promotions) +
    segment("retained", retained, consolidations) +
    '</div><dl>' + legend.map(([label, value]) => '<div><dt>' + t(label) + '</dt><dd>' + esc(value) + '</dd></div>').join("") +
    '</dl><p class="collection-goal' + (hit ? ' hit' : '') + '">' +
    (hit ? t("goalReached", { count: hit }) : mastered >= total ? t("allLearned") :
      t("goalRemaining", { count: goal - mastered, goal })) + '</p></section>';
}
function summary(s) {
  if (state.survivalActive) return survivalSummary(s);
  const missed = state.dailyActive ? 0 : missedWords(s).length;
  const showStreak = state.dailyActive && !state.dailyReplay;
  return (
    header() +
    '<section class="summary"><h1>' + (state.dailyActive ? (state.dailyReplay ? t("dailyRetry") : dailyLabel(s)) : t("roundComplete")) + '</h1>' +
    (showStreak ? '<div class="daily-result">' : '') + '<div class="score">' +
    roundScore(s) +
    "<span> / " +
    s.cards.filter(card => !card.correction).length +
    '</span></div><p>' + t("correctAnswers") + '</p>' + (showStreak ? streakLine() + '</div>' : '') + '</section>' +
    (state.dailyActive && state.dailyReplay ? '' : collectionPanel(s)) +
    (state.dailyActive ? (state.dailyReplay
      ? action("original-daily", translate("originalResult"))
      : shareControls("shareResult")) +
      '<button class="secondary" data-action="daily-retry">' + t("retry") + '</button>' +
      '<button class="unsure" data-action="home">' + t("backHome") + '</button>' :
    (missed ? action("retry-missed", translate("retryMissed", { count: missed })) +
      '<button class="secondary" data-action="continue">' + t("playAgain") + '</button>' :
      action("continue", translate("playAgain"))) +
    '<button class="unsure" data-action="close">' + t("backHome") + '</button>')
  );
}
function survivalSummary(s) {
  const score = roundScore(s);
  const comparison = score > s.target ? "challengeWon" : score === s.target ? "challengeTied" : "challengeLost";
  return header() + '<section class="summary"><h1>' + t(score === s.cards.length ? "survivalCleared" : "survivalOver") +
    '</h1>' + survivalStats(s, true) +
    (s.target !== null ? '<p class="challenge-target">' + t(comparison, { count: s.target }) + '</p>' : '') + '</section>' +
    shareControls("challengeFriend") +
    '<button class="secondary" data-action="new-survival">' + t("newRun") + '</button>' +
    '<button class="unsure" data-action="home">' + t("backHome") + '</button>';
}
function survivalInvitation() {
  if (invitation.error) return header() + '<section class="summary"><h1>' + t("survival") + '</h1><p>' +
    t(invitation.error) + '</p></section>' + action("home", translate("backHome"));
  const replacesRun = state.survival && state.survival.cursor < state.survival.cards.length &&
    (!invitation.run || state.survival.seed !== invitation.run.seed || state.survival.version !== invitation.run.version);
  const completed = invitation.run && state.survivalAttempts?.[survivalId(invitation.run)]?.cursor === invitation.run.cards.length;
  return header() + '<section class="summary"><h1>' + t("survival") + '</h1><p class="survival-rules">' +
    t("survivalRules") + '</p>' + (invitation.run?.target != null ? '<p class="challenge-target">' +
      t("scoreToBeat", { count: invitation.run.target }) + '</p>' : '') + '</section>' +
    action("accept-survival", translate(completed ? "result" : replacesRun ? "replaceRun" : "startSurvival")) +
    '<button class="unsure" data-action="home">' + t("backHome") + '</button>';
}
function shareControls(label) {
  return action("share", translate(label), "↗") + '<p class="share-status" role="status"></p>' +
    '<div class="share-fallback" hidden><img class="share-preview" alt="' + t("shareResult") + '">' +
    '<div class="share-actions"><a class="secondary" data-download>' + t("saveImage") + '</a>' +
    '<button class="secondary" data-action="copy-link">' + t("copyLink") + '</button></div></div>' +
    '<textarea class="share-text" hidden readonly aria-label="' + t("copyLink") + '"></textarea>';
}
function showShareFallback() {
  const fallback = root.querySelector(".share-fallback");
  if (!shareCard || !fallback) return;
  fallback.hidden = false;
  fallback.querySelector("img").src = shareCard.dataUrl;
  const download = fallback.querySelector("[data-download]");
  download.href = shareCard.dataUrl;
  download.download = shareCard.file.name;
}
// Android reads this only after a main-frame request from a bundled edition.
window.matizSharePayload = () => shareCard ? { image: shareCard.dataUrl, text: shareCard.text } : null;
window.matizShareFailed = () => {
  const status = root.querySelector(".share-status");
  if (status) status.textContent = translate("imageUnavailable");
};
async function copyShareLink() {
  if (!shareCard) return;
  const url = shareCard.url;
  const status = root.querySelector(".share-status"), field = root.querySelector(".share-text");
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = translate("linkCopied");
  } catch {
    field.value = url;
    field.hidden = false;
    field.focus();
    field.select();
  }
}
async function shareResult(button) {
  const version = renderVersion;
  const status = root.querySelector(".share-status");
  status.textContent = "";
  root.querySelector(".share-text").hidden = true;
  if (!shareCard) { render(); return; }
  if (bundledApp) {
    location.assign("matiz-share://result");
    return;
  }
  button.disabled = true;
  try {
    if (navigator.share && navigator.canShare?.({ files: [shareCard.file] })) {
      await navigator.share({ files: [shareCard.file], text: shareCard.text });
      return;
    }
    showShareFallback();
  } catch (error) {
    if (error.name !== "AbortError" && version === renderVersion) showShareFallback();
  } finally {
    if (version === renderVersion) button.disabled = false;
  }
}
function prepareShareCard(s, shareButton) {
  const version = ++renderVersion;
  shareCard = null;
  const fallback = root.querySelector(".share-fallback");
  fallback.querySelector("[data-download]").removeAttribute("href");
  shareButton.disabled = true;
  const streak = state.survivalActive ? undefined : streakCounts(playedDays, dailyDay()).current;
  if (streak !== undefined) shareButton.dataset.shareStreak = streak;
  resultImage(s, {
    streak,
    survival: state.survivalActive,
    playUrl: document.querySelector(state.survivalActive ? 'meta[name="matiz-play-url"]' : 'meta[name="matiz-daily-url"]').content,
  }).then(card => {
    if (version !== renderVersion) return;
    shareCard = card;
    if (!fallback.hidden) showShareFallback();
  }).catch(() => {
    if (version === renderVersion) root.querySelector(".share-status").textContent = translate("imageUnavailable");
  }).finally(() => { if (version === renderVersion) shareButton.disabled = false; });
}
function backupStatus(key) {
  const panel = root.querySelector(".backup details");
  if (!panel) return;
  panel.open = true;
  panel.querySelector(".backup-status").textContent = translate(key);
  panel.scrollIntoView({ block: "nearest" });
}
function backupText() {
  let saves = {};
  try { saves = readSaves(localStorage); } catch { /* Export this page's progress when storage is blocked. */ }
  saves[locale.locale] ??= state;
  return createBackup(saves, playedDays);
}
function exportProgress() {
  if (bundledApp) {
    location.assign("matiz-export://progress");
    return;
  }
  const url = URL.createObjectURL(new Blob([backupText()], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "matiz-" + new Date().toISOString().slice(0, 10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  backupStatus("backupExported");
}
async function importProgress(file) {
  let result;
  try {
    if (file.size > MAX_BACKUP_LENGTH) throw new BackupError("backupInvalid");
    const backup = parseBackup(await file.text());
    // Storage must hold this page's latest state, in the current format, before merging into it.
    save();
    result = importBackup(localStorage, backup, dailyDay()) ? "backupImported" : "backupUnchanged";
    playedDays = loadDays(localStorage);
    state = restore();
    // The player can start a round while a large file is still being read.
    render();
  } catch (error) {
    if (!(error instanceof BackupError)) console.error("Could not import progress", error);
    result = error instanceof BackupError ? error.code : "backupFailed";
  }
  backupStatus(result);
  // The redraw replaced the button that had keyboard focus.
  root.querySelector('[data-action="import-progress"]')?.focus({ preventScroll: true });
}
// Android asks for the text once the player has chosen where to save it.
window.matizBackupText = backupText;
window.matizBackupResult = saved => backupStatus(saved ? "backupExported" : "exportFailed");
document.addEventListener("matiz-theme-change", () => {
  const button = root.querySelector('[data-action="share"]');
  if (button) prepareShareCard(activeSession(state), button);
});
function render(focus = false) {
  ++renderVersion;
  shareCard = null;
  const s = activeSession(state);
  root.classList.toggle("in-round", Boolean(!invitation && s && s.cursor < s.cards.length));
  root.innerHTML = invitation ? survivalInvitation() : s ? play(s) : home();
  const shareButton = root.querySelector('[data-action="share"]');
  if (shareButton) prepareShareCard(s, shareButton);
  if (!s && !invitation) {
    root.append(document.querySelector("#backup").content.cloneNode(true));
    root.append(document.querySelector("#credits").content.cloneNode(true));
    refreshDailyButton();
  }
  window.scrollTo(0, 0);
  if (focus) {
    const h = root.querySelector(".result") ?? root.querySelector("h1");
    h.tabIndex = -1;
    h.focus({ preventScroll: true });
  }
}
function goHome() {
  if (!activeSession(state) && !invitation) return false;
  invitation = null;
  clearChallengeUrl();
  state.active = false;
  delete state.dailyReplay;
  state.dailyActive = false;
  state.survivalActive = false;
  save();
  if (root.dataset.mode === "daily") location.replace(document.baseURI);
  else render(true);
  return true;
}
window.matizBack = goHome;
root.addEventListener("change", event => {
  const file = event.target.matches('.backup input[type="file"]') && event.target.files[0];
  if (file) {
    // Clearing the input lets the same file be chosen again.
    event.target.value = "";
    importProgress(file);
    return;
  }
  if (!canSwitch || !event.target.matches("select.locale")) return;
  location.assign(event.target.value + (bundledApp ? "index.html" : ""));
});
if (hasDaily) {
  // Refresh the indicator if the home screen stays open across Lisbon midnight.
  window.setInterval(refreshDailyButton, 30_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshDailyButton();
  });
}
window.addEventListener("storage", (e) => {
  if (e.key === null || e.key?.startsWith(streakPrefix)) {
    try { playedDays = loadDays(localStorage); } catch { alert.hidden = false; }
    refreshDailyButton();
  }
  if (e.key === storageKey) {
    state = restore();
    render();
  }
});
const openTips = ".run-tip[open], .word-stage[open]";
document.addEventListener("click", event => {
  for (const tip of root.querySelectorAll(openTips)) if (!tip.contains(event.target)) tip.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  const tip = root.querySelector(openTips);
  if (tip) {
    tip.open = false;
    tip.querySelector("summary").focus();
  }
});
document.addEventListener("keydown", event => {
  if (event.defaultPrevented || event.repeat || event.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key !== " " && !/^[1-4]$/.test(event.key)) return;
  if (event.target.isContentEditable || event.target.matches("input, textarea, select")) return;
  if (event.key === " " && event.target.closest("button, summary, a")) return;
  const shortcut = event.key === " " ? "Space" : event.key;
  const button = root.querySelector(`button[aria-keyshortcuts="${shortcut}"]`);
  if (!button) return;
  event.preventDefault();
  button.click();
});
root.addEventListener("submit", event => {
  const form = event.target;
  if (!form.matches(".recall-form")) return;
  event.preventDefault();
  const previousRun = state.answerRun ?? 0;
  const previousStage = currentWordStage();
  if (!answerRecall(state, form.elements.word.value)) {
    form.querySelector("#recall-result").textContent = translate("recallTryAgain");
    form.elements.word.select();
    return;
  }
  refreshAfterAnswer(previousRun, previousStage);
});
root.addEventListener("click", (e) => {
  const target = e.target.closest("button[data-action]");
  if (!target || target.disabled) return;
  const id = target.dataset.action;
  const previousRun = state.answerRun ?? 0;
  const previousStage = id.startsWith("answer-") || id === "unsure" ? currentWordStage() : undefined;
  if (id === "copy-link") { copyShareLink(); return; }
  if (id === "export-progress") { exportProgress(); return; }
  if (id === "import-progress") { root.querySelector('.backup input[type="file"]').click(); return; }
  if (id === "share" && (state.dailyActive || state.survivalActive)) {
    shareResult(target);
    return;
  }
  if (id === "home") {
    goHome();
    return;
  }
  if (id === "survival") {
    if (state.survival) startSurvival(state);
    else invitation = {};
  } else if (id === "new-survival") {
    state.survival = null;
    startSurvival(state);
  } else if (id === "accept-survival" && invitation && !invitation.error) {
    startSurvival(state, invitation.run?.seed, invitation.run?.target ?? null, invitation.levels ?? levels);
    invitation = null;
    clearChallengeUrl();
  } else if (id === "start") start(state);
  else if (id === "retry-missed") retryMissed(state);
  else if (id === "daily-retry") retryDaily(state);
  else if (id === "original-daily") delete state.dailyReplay;
  else if (id === "daily") startDaily(state);
  else if (activeSession(state)) {
    const s = activeSession(state);
    if (id.startsWith("answer-"))
      answer(state, s.cards[s.cursor].options[Number(id.slice(7))]);
    else if (id === "recall-options") delete s.cards[s.cursor].recall;
    else if (id === "unsure") answer(state, null);
    else if (id === "next") next(state);
    else if (id === "continue" || id === "close") {
      finish(state);
      if (id === "continue") start(state);
    }
  }
  refreshAfterAnswer(previousRun, previousStage);
  if (id === "next" && !activeSession(state)?.retryStart) root.querySelector(".collection-progress")?.classList.add("show-gains");
});
function refreshAfterAnswer(previousRun, previousStage) {
  save();
  render(true);
  const progress = root.querySelector(".word-stage");
  if (progress && previousStage && progress.dataset.stage !== previousStage)
    progress.classList.add("stage-advanced");
  const bolt = root.querySelector(".answer-run");
  if (bolt && state.answerRun > previousRun) {
    bolt.querySelector(".run-count").dataset.previous = previousRun;
    bolt.classList.add("run-increased");
  }
}
const entry = new URL(window.location.href);
function clearChallengeUrl() {
  if (!["http:", "https:", "file:"].includes(entry.protocol)) return;
  for (const key of ["mode", "seed", "v", "score"]) entry.searchParams.delete(key);
  history.replaceState(null, "", entry.href);
}
if (entry.searchParams.get("mode") === "survival") {
  invitation = readChallenge(entry.searchParams, levels, survivalArchives);
} else if (hasDaily && (root.dataset.mode === "daily" || entry.searchParams.get("mode") === "daily")) {
  startDaily(state);
  save();
  entry.searchParams.delete("mode");
  if (entry.protocol === "http:" || entry.protocol === "https:")
    history.replaceState(null, "", entry.href);
}
render();
