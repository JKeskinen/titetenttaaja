/* Titenttaaja – selainversio
 * Näkymät: Koti, Tentit, Kertaa, Tilastot + harjoitus-, tulos- ja lukunäkymä.
 * Edistyminen tallennetaan selaimen localStorageen (avain STORE_KEY).
 */

const BASE = "./tentit/";
const STORE_KEY = "tt.progress.v1";
const THEME_KEY = "theme";
const NAV_KEY = "tt.nav";
const DAY = 86400000;
const CATEGORY_ORDER = [
  "Ohjelmointi",
  "Palvelinohjelmointi",
  "Verkko-ohjelmointi",
  "Tietotekniikka",
  "Reaaliaikajärjestelmät",
  "Ohjelmistosuunnittelu",
  "Sähkötekniikka",
  "Fysiikka",
];
const MIN_SEEN_FOR_LEVEL = 5; // näin monta kysyttyä kysymystä ennen kuin tasoa arvioidaan
const FORGET_AFTER_DAYS = 14;

const ICONS = {
  koti: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  tentit:
    '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>',
  kertaa: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  tilastot:
    '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
};
const NAV = [
  { id: "koti", label: "Koti" },
  { id: "tentit", label: "Tentit" },
  { id: "kertaa", label: "Kertaa" },
  { id: "tilastot", label: "Tilastot" },
];

// ---------- Apufunktiot ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const svg = (name) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const pctOf = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);
const fmt = (n) => n.toLocaleString("fi-FI");

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function hashStr(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function relTime(ts) {
  const d = new Date(ts);
  const days = Math.round(
    (new Date(dayKey()).getTime() - new Date(dayKey(ts)).getTime()) / DAY,
  );
  const time = d.toLocaleTimeString("fi-FI", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (days <= 0) return `Tänään ${time}`;
  if (days === 1) return `Eilen ${time}`;
  if (days < 7)
    return `${d.toLocaleDateString("fi-FI", { weekday: "short" })} ${d.getDate()}.${d.getMonth() + 1}.`;
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
}

// ---------- Tallennus ----------
function emptyStore() {
  return { v: 1, q: {}, sessions: [], days: {}, read: {}, active: null };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyStore();
    const s = JSON.parse(raw);
    return { ...emptyStore(), ...s };
  } catch {
    return emptyStore();
  }
}

let store = loadStore();
let saveWarned = false;
function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    if (!saveWarned) toast("Edistymistä ei voitu tallentaa tähän selaimeen.");
    saveWarned = true;
  }
}

// ---------- Tenttidata ----------
const data = { exams: [], byId: new Map(), qIndex: new Map(), categories: [] };

async function fetchJson(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  const text = (await res.text()).replace(/^﻿/, "");
  return JSON.parse(text);
}

async function loadAll() {
  const manifest = await fetchJson(BASE + "manifest.json");
  const loaded = await Promise.all(
    manifest.map(async (entry) => {
      try {
        return { entry, json: await fetchJson(BASE + entry.file) };
      } catch (err) {
        console.error("Tentin lataus epäonnistui:", entry.file, err);
        return null;
      }
    }),
  );

  for (const item of loaded) {
    if (!item) continue;
    const { entry, json } = item;
    const id = entry.id ?? entry.file.replace(/\.json$/i, "");
    const exam = {
      id,
      title: entry.title ?? json.TITLE ?? id,
      cat: (entry.category || "Muut").trim(),
      order: entry.order ?? 999,
      questions: [],
      content: Array.isArray(json.content) ? json.content : null,
    };
    const seen = new Set();
    (json.questions || []).forEach((q, i) => {
      if (!q || !Array.isArray(q.options)) return;
      let qid = `${id}:${hashStr(`${q.question ?? ""}\n${q.code ?? ""}`)}`;
      if (seen.has(qid)) qid += `-${i}`;
      seen.add(qid);
      const question = { ...q, id: qid, examId: id };
      exam.questions.push(question);
      data.qIndex.set(qid, question);
    });
    data.exams.push(exam);
    data.byId.set(id, exam);
  }

  const cats = [...new Set(data.exams.map((e) => e.cat))];
  cats.sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a),
      ib = CATEGORY_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, "fi");
  });
  data.categories = cats.map((name) => ({
    name,
    exams: data.exams
      .filter((e) => e.cat === name)
      .sort(
        (a, b) => a.order - b.order || a.title.localeCompare(b.title, "fi"),
      ),
  }));
}

const totalQuestions = () => data.qIndex.size;

// ---------- Tilastot ----------
function recordAnswer(q, correct) {
  const rec =
    store.q[q.id] || (store.q[q.id] = { a: 0, c: 0, s: 0, l: 0, w: false });
  rec.a++;
  if (correct) {
    rec.c++;
    rec.s++;
    rec.w = false;
  } else {
    rec.s = 0;
    rec.w = true;
  }
  rec.l = Date.now();
  const k = dayKey();
  store.days[k] = (store.days[k] || 0) + 1;
}

/** Kooste joukosta kysymyksiä: kysytyt, viimeksi oikein, hallitut, väärin menneet. */
function summarize(questions) {
  let seen = 0,
    lastRight = 0,
    mastered = 0,
    wrong = 0,
    answers = 0,
    rights = 0,
    lastTs = 0;
  for (const q of questions) {
    const r = store.q[q.id];
    if (!r) continue;
    seen++;
    answers += r.a;
    rights += r.c;
    if (!r.w) lastRight++;
    else wrong++;
    if (r.s >= 3) mastered++;
    if (r.l > lastTs) lastTs = r.l;
  }
  return {
    total: questions.length,
    seen,
    lastRight,
    mastered,
    wrong,
    answers,
    rights,
    lastTs,
    pct: pctOf(lastRight, seen),
  };
}

const examSummary = (exam) => summarize(exam.questions);
const catQuestions = (cat) =>
  data.exams.filter((e) => e.cat === cat).flatMap((e) => e.questions);

function level(sum) {
  if (!sum || sum.seen === 0) return "neutral";
  if (sum.seen < Math.min(MIN_SEEN_FOR_LEVEL, sum.total)) return "accent";
  return sum.pct >= 80 ? "good" : sum.pct >= 60 ? "warn" : "bad";
}
const levelColor = (lv) => (lv === "neutral" ? "var(--muted)" : `var(--${lv})`);

function practiceStreak() {
  let streak = 0;
  let t = Date.now();
  if (!store.days[dayKey(t)]) t -= DAY; // tämä päivä ei vielä katkaise putkea
  while (store.days[dayKey(t)]) {
    streak++;
    t -= DAY;
  }
  return streak;
}

function daysPracticedLastWeek() {
  let n = 0;
  for (let i = 0; i < 7; i++) if (store.days[dayKey(Date.now() - i * DAY)]) n++;
  return n;
}

const allQuestions = () => [...data.qIndex.values()];
const wrongQuestions = () => allQuestions().filter((q) => store.q[q.id]?.w);
const forgettingQuestions = () =>
  allQuestions().filter((q) => {
    const r = store.q[q.id];
    return r && !r.w && r.s < 3 && Date.now() - r.l > FORGET_AFTER_DAYS * DAY;
  });

function weakestCategory() {
  let best = null;
  for (const { name } of data.categories) {
    const s = summarize(catQuestions(name));
    if (s.seen < 10) continue;
    if (!best || s.pct < best.sum.pct) best = { name, sum: s };
  }
  return best && best.sum.pct < 80 ? best : null;
}

/** Painotettu valinta: ensin väärin menneet, sitten kysymättömät, sitten loput. */
function weightedPick(questions, n) {
  const wrong = [],
    unseen = [],
    rest = [];
  for (const q of shuffle(questions)) {
    const r = store.q[q.id];
    if (!r) unseen.push(q);
    else if (r.w) wrong.push(q);
    else rest.push(q);
  }
  rest.sort((a, b) => store.q[a.id].s - store.q[b.id].s);
  return [...wrong, ...unseen, ...rest].slice(0, n);
}

function recommendations() {
  const recs = [];
  const wrong = wrongQuestions();
  if (wrong.length) {
    recs.push({
      title: "Väärin menneet kysymykset",
      text: `${wrong.length} kysymystä, joihin vastasit viimeksi väärin. Kertaa ne ennen uusia.`,
      lv: "accent",
      action: "pack:vaarat",
      label: "Kertaa",
    });
  }
  const weak = data.exams
    .filter((e) => e.questions.length)
    .map((e) => ({ e, s: examSummary(e) }))
    .filter(
      ({ s }) => s.seen >= Math.min(MIN_SEEN_FOR_LEVEL, s.total) && s.pct < 70,
    )
    .sort((a, b) => a.s.pct - b.s.pct);
  for (const { e, s } of weak.slice(0, 3)) {
    const ago = Math.round((Date.now() - s.lastTs) / DAY);
    recs.push({
      title: e.title,
      text: `${s.pct} % viimeksi oikein (${s.seen}/${s.total} kysytty). ${ago >= 2 ? `Harjoiteltu viimeksi ${ago} päivää sitten.` : "Harjoiteltu äskettäin."}`,
      lv: level(s),
      action: `focus:${e.id}`,
      label: "Kertaa",
    });
  }
  const forgetting = forgettingQuestions();
  if (forgetting.length >= 5) {
    recs.push({
      title: "Unohtumassa",
      text: `${forgetting.length} kysymystä, joihin vastasit oikein yli ${FORGET_AFTER_DAYS} päivää sitten.`,
      lv: "warn",
      action: "pack:unohtumassa",
      label: "Kertaa",
    });
  }
  if (recs.length < 3) {
    const started = new Set(
      data.categories
        .filter(({ name }) => summarize(catQuestions(name)).seen > 0)
        .map((c) => c.name),
    );
    const untouched = data.exams.find(
      (e) =>
        e.questions.length && started.has(e.cat) && examSummary(e).seen === 0,
    );
    if (untouched) {
      recs.push({
        title: untouched.title,
        text: `Et ole vielä aloittanut tätä tenttiä (${untouched.questions.length} kysymystä).`,
        lv: "neutral",
        action: `sheet:${untouched.id}`,
        label: "Aloita",
      });
    }
  }
  return recs;
}

// ---------- Harjoitussessio ----------
let session = null; // käynnissä oleva harjoitus (peilataan store.active)
let lastResult = null;
let reading = null;

function startQuiz({ title, questions, mode = "harjoitus", examId = null }) {
  if (!questions.length) {
    toast("Tähän harjoitukseen ei löytynyt kysymyksiä.");
    return;
  }
  session = {
    title,
    mode,
    examId,
    items: questions.map((q) => ({ qid: q.id, opts: shuffle(q.options) })),
    index: 0,
    answers: [],
    started: Date.now(),
  };
  store.active = session;
  save();
  go("harjoitus");
}

function resumeSession() {
  const a = store.active;
  if (!a || !Array.isArray(a.items)) return null;
  a.items = a.items.filter((it) => data.qIndex.has(it.qid));
  a.answers = (a.answers || []).filter((x) => data.qIndex.has(x.qid));
  if (!a.items.length || a.index >= a.items.length) return null;
  return a;
}

function finishQuiz() {
  const s = session;
  const correct = s.answers.filter((a) => a.ok).length;
  const exam = s.examId ? data.byId.get(s.examId) : null;
  const record = {
    title: s.title,
    examId: s.examId,
    cat: exam?.cat ?? null,
    mode: s.mode,
    total: s.answers.length,
    correct,
    start: s.started,
    end: Date.now(),
  };
  if (record.total) {
    store.sessions.push(record);
    if (store.sessions.length > 300)
      store.sessions = store.sessions.slice(-300);
  }
  store.active = null;
  save();
  lastResult = { ...record, answers: s.answers, examId: s.examId };
  session = null;
  go("tulokset");
}

function packQuestions(kind) {
  if (kind === "vaarat")
    return {
      title: "Väärin menneet",
      questions: shuffle(wrongQuestions()).slice(0, 40),
    };
  if (kind === "unohtumassa")
    return {
      title: "Unohtumassa",
      questions: shuffle(forgettingQuestions()).slice(0, 20),
    };
  if (kind === "heikoin") {
    const w = weakestCategory();
    return w
      ? {
          title: `Heikoin aihe: ${w.name}`,
          questions: weightedPick(catQuestions(w.name), 15),
        }
      : { title: "", questions: [] };
  }
  if (kind.startsWith("cat:")) {
    const name = kind.slice(4);
    return {
      title: `Sekoitus: ${name}`,
      questions: weightedPick(catQuestions(name), 20),
    };
  }
  return { title: "", questions: [] };
}

function runAction(action) {
  const [kind, ...rest] = action.split(":");
  const arg = rest.join(":");
  if (kind === "pack") {
    const p = packQuestions(arg);
    startQuiz({ title: p.title, questions: p.questions });
  } else if (kind === "focus") {
    const e = data.byId.get(arg);
    if (e)
      startQuiz({
        title: e.title,
        questions: weightedPick(e.questions, 15),
        examId: e.id,
      });
  } else if (kind === "sheet") {
    openStartSheet(arg);
  } else if (kind === "read") {
    reading = { examId: arg, index: 0 };
    go("lue");
  }
}

// ---------- Näkymät ----------
function topBar() {
  return `<div class="bar"><button class="icon-btn" id="nav-open" type="button" aria-label="Näytä valikko" aria-controls="side">${svg("menu")}</button><span class="brand-small">Titenttaaja</span></div>`;
}

function catRows(cats) {
  return cats
    .map(({ name, sum }) => {
      const lv = level(sum);
      const w = sum.pct ?? 0;
      return `<div class="cat-row"><span title="${esc(name)}">${esc(name)}</span>
        <div class="meter" role="img" aria-label="${esc(name)}: ${sum.pct == null ? "ei vastauksia" : sum.pct + " % viimeksi oikein"}"><i style="width:${w}%;background:${levelColor(lv)}"></i></div>
        <span class="pct num" style="color:${levelColor(lv)}">${sum.pct == null ? "–" : sum.pct + " %"}</span></div>`;
    })
    .join("");
}

function recRow(r) {
  return `<div class="rec"><span class="rec-dot" style="background:${levelColor(r.lv)}"></span>
    <div><h3>${esc(r.title)}</h3><p>${esc(r.text)}</p></div>
    <button class="btn" type="button" data-action="${esc(r.action)}">${esc(r.label)}</button></div>`;
}

function greeting() {
  const h = new Date().getHours();
  return h < 5
    ? "Hyvää yötä"
    : h < 10
      ? "Hyvää huomenta"
      : h < 17
        ? "Hyvää päivää"
        : h < 22
          ? "Hyvää iltaa"
          : "Hyvää yötä";
}

const views = {
  koti() {
    const all = summarize(allQuestions());
    const week = daysPracticedLastWeek();
    const active = resumeSession();
    const recs = recommendations();
    const cats = data.categories
      .map(({ name }) => ({ name, sum: summarize(catQuestions(name)) }))
      .filter((c) => c.sum.total);
    const recent = [...store.sessions].reverse().slice(0, 5);
    const sub = all.seen
      ? `Harjoittelit ${week} päivänä viimeisen 7 päivän aikana. Jatka siitä mihin jäit tai kertaa heikoimmat aiheet.`
      : "Valitse tentti ja aloita. Sovellus kerää vastauksistasi tilastot ja suosittelee, mitä kannattaa kerrata.";

    let lead;
    if (active) {
      const done = active.answers.length;
      const right = active.answers.filter((a) => a.ok).length;
      lead = `<section class="panel continue">
        <div><span class="eyebrow">Jatka harjoitusta</span><h2>${esc(active.title)}</h2>
          <p class="num">Kysymys ${active.index + 1}/${active.items.length} · ${right} oikein tähän mennessä</p>
          <div class="bar-track"><div class="bar-fill" style="width:${pctOf(done, active.items.length)}%"></div></div></div>
        <button class="btn" type="button" data-resume>Jatka</button></section>`;
    } else {
      lead = `<section class="panel continue">
        <div><span class="eyebrow">${all.seen ? "Uusi harjoitus" : "Aloita tästä"}</span><h2>${fmt(data.exams.length)} tenttiä, ${fmt(totalQuestions())} kysymystä</h2>
          <p>Valitse tentti, kysymysten määrä ja harjoitustapa.</p></div>
        <button class="btn" type="button" data-go="tentit">Valitse tentti</button></section>`;
    }

    return `${topBar()}
      <div class="topline"><div><h1>${greeting()}!</h1><p>${sub}</p></div></div>
      ${lead}
      <section class="kpis" aria-label="Yhteenveto">
        <div class="kpi"><span class="eyebrow">Kysytty</span><strong class="num">${fmt(all.seen)}</strong><small>/ ${fmt(all.total)} kysymystä</small></div>
        <div class="kpi"><span class="eyebrow">Osaaminen</span><strong class="num">${all.pct == null ? "–" : all.pct + " %"}</strong><small>viimeksi oikein</small></div>
        <div class="kpi"><span class="eyebrow">Putki</span><strong class="num">${practiceStreak()} pv</strong><small>peräkkäisiä harjoituspäiviä</small></div>
        <div class="kpi"><span class="eyebrow">Kertattavana</span><strong class="num">${fmt(all.wrong)}</strong><small>väärin mennyttä kysymystä</small></div>
      </section>
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h2>Suosittelemme kertaamaan</h2><button class="link" type="button" data-go="kertaa">Kaikki</button></div>
          ${recs.length ? recs.slice(0, 3).map(recRow).join("") : '<p class="empty">Suositukset ilmestyvät, kun olet vastannut muutamaan kysymykseen.</p>'}
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Osaaminen aiheittain</h2><button class="link" type="button" data-go="tilastot">Tilastot</button></div>
          ${catRows(cats)}
        </section>
      </div>
      <section class="panel">
        <div class="panel-head"><h2>Viimeisimmät harjoitukset</h2></div>
        <div>${
          recent.length
            ? recent
                .map((s) => {
                  const p = pctOf(s.correct, s.total);
                  const lv = p >= 80 ? "good" : p >= 60 ? "warn" : "bad";
                  return `<div class="session"><div>${esc(s.title)}<small>${relTime(s.end)} · ${s.total} kysymystä${s.mode === "koe" ? " · koe" : ""}</small></div><span class="chip ${lv} num">${s.correct}/${s.total}</span></div>`;
                })
                .join("")
            : '<p class="empty">Suoritetut harjoitukset näkyvät tässä.</p>'
        }</div>
      </section>`;
  },

  tentit() {
    return `${topBar()}
      <div class="topline"><div><h1>Tentit</h1><p>${fmt(data.exams.length)} tenttiä, ${fmt(totalQuestions())} kysymystä. Valitse tentti ja aloita.</p></div></div>
      <div class="toolbar">
        <input class="search" id="exam-search" type="search" placeholder="Hae tenttiä…" aria-label="Hae tenttiä" value="${esc(examFilter.text)}">
        ${[
          ["kaikki", "Kaikki"],
          ["aloittamatta", "Aloittamatta"],
          ["kertaa", "Kertaa"],
        ]
          .map(
            ([id, l]) =>
              `<button class="filter" type="button" data-filter="${id}" aria-pressed="${examFilter.kind === id}">${l}</button>`,
          )
          .join("")}
      </div>
      <div id="exam-list" style="display:flex;flex-direction:column;gap:28px">${examList()}</div>`;
  },

  kertaa() {
    const wrong = wrongQuestions().length;
    const forgetting = forgettingQuestions().length;
    const weak = weakestCategory();
    const packs = [
      {
        t: "Väärin menneet",
        d: wrong
          ? `${wrong} kysymystä, joihin vastasit viimeksi väärin, kaikista tenteistä${wrong > 40 ? " (40 kerrallaan)" : ""}.`
          : "Ei väärin menneitä kysymyksiä. Hyvä!",
        lv: "accent",
        a: "pack:vaarat",
        on: wrong > 0,
      },
      {
        t: weak ? `Heikoin aihe: ${weak.name}` : "Heikoin aihe",
        d: weak
          ? `${weak.sum.pct} % viimeksi oikein. 15 kysymystä, painotus väärin menneisiin ja kysymättömiin.`
          : "Selviää, kun olet vastannut vähintään kymmeneen saman aiheen kysymykseen.",
        lv: weak ? level(weak.sum) : "neutral",
        a: "pack:heikoin",
        on: !!weak,
      },
      {
        t: "Unohtumassa",
        d: forgetting
          ? `${forgetting} kysymystä, joihin vastasit oikein yli ${FORGET_AFTER_DAYS} päivää sitten.`
          : `Kysymykset, joihin vastasit oikein yli ${FORGET_AFTER_DAYS} päivää sitten, ilmestyvät tähän.`,
        lv: "warn",
        a: "pack:unohtumassa",
        on: forgetting > 0,
      },
    ];
    const catPacks = data.categories
      .map(({ name }) => ({ name, sum: summarize(catQuestions(name)) }))
      .filter((c) => c.sum.total)
      .map(({ name, sum }) => ({
        t: `Sekoitus: ${name}`,
        d: `20 kysymystä aiheen kaikista tenteistä (${sum.total} kysymystä). Painotus väärin menneisiin ja kysymättömiin.`,
        lv: level(sum),
        a: `cat:${name}`,
        on: true,
      }));
    const row = (
      p,
    ) => `<div class="rec"><span class="rec-dot" style="background:${levelColor(p.lv)}"></span>
      <div><h3>${esc(p.t)}</h3><p>${esc(p.d)}</p></div>
      <button class="btn" type="button" data-action="${esc(p.a.startsWith("cat:") ? "pack:" + p.a : p.a)}" ${p.on ? "" : "disabled"}>Aloita</button></div>`;
    return `${topBar()}
      <div class="topline"><div><h1>Kertaa</h1><p>Kertauspaketit kootaan vastaushistoriastasi.</p></div></div>
      <section class="panel"><h2>Kertauspaketit</h2>${packs.map(row).join("")}</section>
      <section class="panel"><h2>Sekoitukset aiheittain</h2>${catPacks.map(row).join("")}</section>`;
  },

  tilastot() {
    const all = summarize(allQuestions());
    const sessions = store.sessions.length;
    const examRows = data.exams
      .filter((e) => e.questions.length)
      .map((e) => ({ e, s: examSummary(e) }))
      .filter(({ s }) => s.seen >= Math.min(MIN_SEEN_FOR_LEVEL, s.total));
    const strong = examRows
      .filter(({ s }) => s.pct >= 80)
      .sort((a, b) => b.s.pct - a.s.pct || b.s.seen - a.s.seen)
      .slice(0, 5);
    const weak = examRows
      .filter(({ s }) => s.pct < 70)
      .sort((a, b) => a.s.pct - b.s.pct)
      .slice(0, 5);
    const cats = data.categories
      .map(({ name }) => ({ name, sum: summarize(catQuestions(name)) }))
      .filter((c) => c.sum.total);
    const hardest = allQuestions()
      .map((q) => ({ q, r: store.q[q.id] }))
      .filter(({ r }) => r && r.a >= 2 && r.c < r.a)
      .sort((a, b) => a.r.c / a.r.a - b.r.c / b.r.a || b.r.a - a.r.a)
      .slice(0, 6);
    const swList = (rows, cls, empty) =>
      rows.length
        ? rows
            .map(
              ({ e, s }) =>
                `<div class="sw"><span>${esc(e.title)}</span><span class="chip ${cls} num">${s.pct} %</span></div>`,
            )
            .join("")
        : `<p class="empty">${empty}</p>`;

    return `${topBar()}
      <div class="topline"><div><h1>Tilastot</h1><p>Vastauksesi tallentuvat tämän laitteen selaimeen.</p></div></div>
      <section class="kpis">
        <div class="kpi"><span class="eyebrow">Vastauksia</span><strong class="num">${fmt(all.answers)}</strong><small>yhteensä</small></div>
        <div class="kpi"><span class="eyebrow">Oikein</span><strong class="num">${all.answers ? pctOf(all.rights, all.answers) + " %" : "–"}</strong><small>kaikista vastauksista</small></div>
        <div class="kpi"><span class="eyebrow">Harjoituksia</span><strong class="num">${fmt(sessions)}</strong><small>suoritettua</small></div>
        <div class="kpi"><span class="eyebrow">Hallitut</span><strong class="num">${fmt(all.mastered)}</strong><small>3× peräkkäin oikein</small></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Vastauksia päivittäin</h2><span class="chip neutral">14 pv</span></div>
        <div class="chart-wrap">${dailyChart()}</div>
      </section>
      <div class="strengths">
        <section class="panel"><h2>Vahvuudet</h2><div class="sw-list">${swList(strong, "good", "Tentit, joissa osaat vähintään 80 %, näkyvät tässä.")}</div></section>
        <section class="panel"><h2>Heikkoudet</h2><div class="sw-list">${swList(weak, "bad", "Ei heikkoja tenttejä. Tentit, joissa jäät alle 70 %, näkyvät tässä.")}</div></section>
      </div>
      <section class="panel"><div class="panel-head"><h2>Osaaminen aiheittain</h2><span class="muted" style="font-size:0.8rem">viimeksi oikein</span></div>${catRows(cats)}</section>
      <section class="panel"><div class="panel-head"><h2>Vaikeimmat kysymykset</h2></div><div>${
        hardest.length
          ? hardest
              .map(
                ({ q, r }) =>
                  `<div class="hard"><div>${esc(q.question)}<small>${esc(data.byId.get(q.examId)?.title ?? "")} · ${r.a} yritystä</small></div><span class="chip ${r.c === 0 ? "bad" : "warn"} num">${r.c}/${r.a}</span></div>`,
              )
              .join("")
          : '<p class="empty">Kysymykset, joihin olet vastannut useamman kerran väärin, näkyvät tässä.</p>'
      }</div></section>
      <section class="panel">
        <h2>Varmuuskopio</h2>
        <div class="settings-row"><p>Tilastot ovat vain tässä selaimessa. Vie ne tiedostoon, jos haluat siirtää ne toiselle laitteelle tai selaimeen.</p>
          <div class="btn-row"><button class="btn ghost" type="button" id="export-btn">Vie tiedostoon</button>
          <label class="btn ghost" for="import-file" style="cursor:pointer">Tuo tiedostosta</label>
          <input type="file" id="import-file" accept="application/json,.json" hidden></div></div>
        <div class="settings-row"><p>Tyhjennä kaikki tilastot ja vastaushistoria tästä selaimesta.</p>
          <div class="confirm" id="reset-area"><button class="btn danger" type="button" id="reset-btn">Tyhjennä tilastot</button></div></div>
      </section>`;
  },

  harjoitus() {
    if (!session) session = resumeSession();
    if (!session) return null;
    const it = session.items[session.index];
    const q = data.qIndex.get(it.qid);
    const multi = !!q.multiCorrect;
    return `<div class="quiz">
        <div class="quiz-top">
          <button class="icon-btn" type="button" data-quit aria-label="Keskeytä harjoitus">${svg("close")}</button>
          <div class="meter" role="progressbar" aria-valuenow="${session.index + 1}" aria-valuemin="1" aria-valuemax="${session.items.length}"><i style="width:${pctOf(session.index, session.items.length)}%;background:var(--accent)"></i></div>
          <span class="quiz-count num">${session.index + 1} / ${session.items.length}</span>
        </div>
        <article class="q-card">
          ${q.question ? `<p class="q-text">${esc(q.question)}</p>` : ""}
          ${multi ? '<p class="q-hint">Valitse kaikki oikeat vaihtoehdot.</p>' : ""}
          ${q.code ? `<pre class="code"><code>${esc(q.code)}</code></pre>` : ""}
          ${q.image ? `<img class="q-image" src="${esc(imgSrc(q.image))}" alt="${esc(q.question || "Kysymyksen kuva")}" onerror="this.hidden=true">` : ""}
          <div class="opts" id="opts">
            ${it.opts.map((o, i) => `<button class="opt" type="button" data-i="${i}"><kbd>${optKey(i)}</kbd><span>${esc(o)}</span></button>`).join("")}
          </div>
          <div class="expl" id="expl" hidden></div>
        </article>
        <div class="quiz-foot"><span class="muted spacer" style="font-size:0.85rem">${session.mode === "koe" ? "Koe: oikeat vastaukset näytetään lopussa." : ""}</span><button class="btn" type="button" id="next" hidden>Seuraava</button></div>
      </div>`;
  },

  tulokset() {
    const r = lastResult;
    if (!r) return null;
    const p = pctOf(r.correct, r.total) ?? 0;
    const lv = p >= 80 ? "good" : p >= 60 ? "warn" : "bad";
    const wrong = r.answers.filter((a) => !a.ok);
    const showAll = r.mode === "koe";
    const reviewItems = (showAll ? r.answers : wrong)
      .map((a) => {
        const q = data.qIndex.get(a.qid);
        if (!q) return "";
        const correct = Array.isArray(q.correct)
          ? q.correct.join(", ")
          : q.correct;
        return `<div class="review-item"><div class="q">${esc(q.question)}</div>
          ${q.code ? `<pre class="code"><code>${esc(q.code)}</code></pre>` : ""}
          ${a.ok ? `<div class="right">Oikein: ${esc(correct)}</div>` : `<div class="yours">Vastasit: ${esc(a.chosen.join(", ") || "–")}</div><div class="right">Oikea: ${esc(correct)}</div>`}
          ${q.explanation ? `<div class="expl-text">${esc(q.explanation)}</div>` : ""}</div>`;
      })
      .join("");
    const C = 2 * Math.PI * 40;
    return `${topBar()}
      <section class="panel result-hero">
        <svg class="ring" viewBox="0 0 96 96" role="img" aria-label="${p} % oikein">
          <circle cx="48" cy="48" r="40" fill="none" stroke="var(--surface-2)" stroke-width="8"/>
          <circle cx="48" cy="48" r="40" fill="none" stroke="${levelColor(lv)}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${(p / 100) * C} ${C}" transform="rotate(-90 48 48)"/>
          <text x="48" y="54" text-anchor="middle" font-size="18" fill="var(--fg)">${p} %</text>
        </svg>
        <div><span class="eyebrow">Harjoitus valmis</span><h1 style="margin-top:4px">${esc(r.title)}</h1>
          <p class="muted num" style="margin-top:4px">${r.correct}/${r.total} oikein${wrong.length ? ` · ${wrong.length} kerrattavaa` : ""}</p></div>
      </section>
      <div class="btn-row">
        ${wrong.length ? '<button class="btn" type="button" data-retry-wrong>Kertaa väärin menneet</button>' : ""}
        ${r.examId ? `<button class="btn ghost" type="button" data-action="sheet:${esc(r.examId)}">Uusi harjoitus tästä tentistä</button>` : ""}
        <button class="btn ghost" type="button" data-go="koti">Etusivulle</button>
      </div>
      <section class="panel"><h2>${showAll ? "Kaikki vastaukset" : wrong.length ? "Väärin menneet" : "Kaikki oikein!"}</h2>
        ${reviewItems ? `<div class="review">${reviewItems}</div>` : '<p class="empty">Hienoa, ei kerrattavaa tästä harjoituksesta.</p>'}</section>`;
  },

  lue() {
    if (!reading) return null;
    const exam = data.byId.get(reading.examId);
    if (!exam?.content?.length) return null;
    const item = exam.content[reading.index];
    const last = reading.index === exam.content.length - 1;
    return `<div class="quiz">
        <div class="quiz-top">
          <button class="icon-btn" type="button" data-go="tentit" aria-label="Sulje lukumateriaali">${svg("close")}</button>
          <div class="meter"><i style="width:${pctOf(reading.index + 1, exam.content.length)}%;background:var(--accent)"></i></div>
          <span class="quiz-count num">${reading.index + 1} / ${exam.content.length}</span>
        </div>
        <article class="q-card">
          <span class="eyebrow">${esc(exam.title)}</span>
          ${item.title ? `<h2>${esc(item.title)}</h2>` : ""}
          ${item.image ? `<img class="q-image" src="${esc(imgSrc(item.image))}" alt="${esc(item.title || "Kuva")}" onerror="this.hidden=true">` : ""}
          <div class="reading-text">${item.text ?? ""}</div>
        </article>
        <div class="reading-nav">
          <button class="btn ghost" type="button" data-read="-1" ${reading.index === 0 ? "disabled" : ""}>← Edellinen</button>
          ${last ? '<button class="btn" type="button" data-read-done>Merkitse luetuksi</button>' : '<button class="btn" type="button" data-read="1">Seuraava →</button>'}
        </div>
      </div>`;
  },
};

const imgSrc = (p) => (p.startsWith("./") ? BASE + p.slice(2) : p);
const optKey = (i) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));

function dailyChart() {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const t = Date.now() - i * DAY;
    const d = new Date(t);
    days.push({
      v: store.days[dayKey(t)] || 0,
      label: `${d.getDate()}.${d.getMonth() + 1}.`,
    });
  }
  const maxV = Math.max(10, ...days.map((d) => d.v));
  const step = maxV <= 20 ? 5 : maxV <= 50 ? 10 : maxV <= 100 ? 25 : 50;
  const max = Math.ceil(maxV / step) * step;
  const W = 900,
    H = 200,
    padL = 32,
    padB = 24,
    top = 10;
  const bw = (W - padL - 6) / days.length;
  const y = (v) => H - padB - (v / max) * (H - padB - top);
  let grid = "";
  for (let g = 0; g <= max; g += step * (max / step > 4 ? 2 : 1)) {
    grid += `<line x1="${padL}" x2="${W - 4}" y1="${y(g)}" y2="${y(g)}" stroke="var(--line)"/><text x="${padL - 6}" y="${y(g) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${g}</text>`;
  }
  const bars = days
    .map((d, i) => {
      const x = padL + i * bw + 3;
      const h = H - padB - y(d.v);
      const label =
        i === 0 || i === 6 || i === 13
          ? `<text x="${x + (bw - 6) / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">${d.label}</text>`
          : "";
      return `<rect x="${x}" y="${y(d.v)}" width="${bw - 6}" height="${d.v ? Math.max(h, 2) : 0}" rx="3" fill="${i === 13 ? "var(--accent)" : "var(--accent-soft)"}"><title>${d.label}: ${d.v} vastausta</title></rect>${label}`;
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Vastauksia päivittäin, viimeiset 14 päivää">${grid}${bars}</svg>`;
}

// ---------- Tenttilista ----------
const examFilter = { text: "", kind: "kaikki" };

function examList() {
  const text = examFilter.text.trim().toLowerCase();
  const blocks = data.categories
    .map(({ name, exams }) => {
      const cards = exams
        .filter(
          (e) =>
            !text ||
            e.title.toLowerCase().includes(text) ||
            name.toLowerCase().includes(text),
        )
        .map((e) => ({ e, s: examSummary(e) }))
        .filter(({ e, s }) => {
          if (examFilter.kind === "aloittamatta")
            return e.content ? !store.read[e.id] : s.seen === 0;
          if (examFilter.kind === "kertaa")
            return !e.content && (s.wrong > 0 || (s.seen && s.pct < 70));
          return true;
        })
        .map(({ e, s }) => {
          if (e.content) {
            const read = !!store.read[e.id];
            return `<button class="exam" type="button" data-action="read:${esc(e.id)}"><h3>${esc(e.title)}</h3>
              <div class="exam-meta"><span>Lukumateriaali · ${e.content.length} sivua</span><span class="chip ${read ? "good" : "neutral"}">${read ? "Luettu" : "Lukematta"}</span></div></button>`;
          }
          const lv = level(s);
          const chip =
            s.seen === 0
              ? "Aloittamatta"
              : lv === "accent"
                ? `${s.seen} kysytty`
                : `${s.pct} % oikein`;
          return `<button class="exam" type="button" data-action="sheet:${esc(e.id)}"><h3>${esc(e.title)}</h3>
            <div class="exam-meta"><span class="num">${s.seen ? `${s.seen}/${s.total} kysytty` : `${s.total} kysymystä`}</span><span class="chip ${lv} num">${chip}</span></div>
            <div class="meter" aria-hidden="true"><i style="width:${pctOf(s.seen, s.total) ?? 0}%;background:${levelColor(lv === "neutral" ? "accent" : lv)}"></i></div></button>`;
        });
      if (!cards.length) return "";
      const total = exams.reduce((n, e) => n + e.questions.length, 0);
      return `<section class="cat-block"><div class="cat-title"><h2>${esc(name)}</h2><small class="num">${total} kysymystä</small></div><div class="exam-grid">${cards.join("")}</div></section>`;
    })
    .join("");
  return blocks || '<p class="empty">Hakuehdoilla ei löytynyt tenttejä.</p>';
}

// ---------- Aloitusikkuna ----------
function openStartSheet(examId) {
  const exam = data.byId.get(examId);
  if (!exam) return;
  const total = exam.questions.length;
  const wrongN = exam.questions.filter((q) => store.q[q.id]?.w).length;
  const counts = [10, 20].filter((n) => n < total);
  const choice = { count: total > 20 ? 20 : total, mode: "harjoitus" };
  const root = $("#sheet-root");
  root.innerHTML = `
    <div class="sheet-bg" id="sheet-bg">
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div><span class="eyebrow">Aloita harjoitus</span><h2 id="sheet-title" style="margin-top:4px">${esc(exam.title)}</h2></div>
        <div><span class="eyebrow">Kysymyksiä</span><div class="seg" style="margin-top:6px;grid-template-columns:repeat(${counts.length + 1},minmax(0,1fr))">
          ${counts.map((n) => `<button type="button" data-count="${n}" aria-pressed="${choice.count === n}">${n}</button>`).join("")}
          <button type="button" data-count="${total}" aria-pressed="${choice.count === total}">Kaikki (${total})</button></div></div>
        <div class="mode"><span class="eyebrow">Tapa</span>
          <label><input type="radio" name="mode" value="harjoitus" checked><span>Harjoitus<small>Oikea vastaus ja selitys näytetään heti.</small></span></label>
          <label><input type="radio" name="mode" value="koe"><span>Koe<small>Tulokset ja selitykset vasta lopussa.</small></span></label>
          <label><input type="radio" name="mode" value="vaarat" ${wrongN ? "" : "disabled"}><span>Vain väärin menneet<small>${wrongN ? `${wrongN} kysymystä, joihin vastasit viimeksi väärin.` : "Ei väärin menneitä kysymyksiä tässä tentissä."}</small></span></label>
        </div>
        <div class="sheet-actions"><button class="btn ghost" type="button" data-sheet-close>Peruuta</button><button class="btn" type="button" id="sheet-go">Aloita</button></div>
      </div>
    </div>`;
  const close = () => (root.innerHTML = "");
  root.onclick = (e) => {
    if (e.target.id === "sheet-bg" || e.target.closest("[data-sheet-close]"))
      return close();
    const c = e.target.closest("[data-count]");
    if (c) {
      choice.count = Number(c.dataset.count);
      root
        .querySelectorAll("[data-count]")
        .forEach((b) => b.setAttribute("aria-pressed", b === c));
    }
    if (e.target.closest("#sheet-go")) {
      const mode =
        root.querySelector('input[name="mode"]:checked')?.value ?? "harjoitus";
      close();
      if (mode === "vaarat") {
        startQuiz({
          title: `${exam.title} – väärin menneet`,
          questions: shuffle(exam.questions.filter((q) => store.q[q.id]?.w)),
          examId: exam.id,
        });
      } else {
        startQuiz({
          title: exam.title,
          questions: shuffle(exam.questions).slice(0, choice.count),
          mode,
          examId: exam.id,
        });
      }
    }
  };
  root.querySelector("#sheet-go").focus();
}

// ---------- Harjoituksen vuorovaikutus ----------
function wireQuiz() {
  const it = session.items[session.index];
  const q = data.qIndex.get(it.qid);
  const multi = !!q.multiCorrect;
  const exam = session.mode === "koe";
  const opts = [...document.querySelectorAll(".opt")];
  const next = $("#next");
  const correctSet = new Set(
    (Array.isArray(q.correct) ? q.correct : [q.correct]).map((s) =>
      String(s).trim(),
    ),
  );
  let committed = false;

  const selected = () =>
    opts
      .filter((b) => b.classList.contains("selected"))
      .map((b) => it.opts[Number(b.dataset.i)]);

  function commit() {
    if (committed) return;
    const chosen = selected();
    if (!chosen.length) return;
    committed = true;
    const chosenSet = new Set(chosen.map((s) => String(s).trim()));
    const ok =
      chosenSet.size === correctSet.size &&
      [...chosenSet].every((v) => correctSet.has(v));
    recordAnswer(q, ok);
    session.answers.push({ qid: q.id, chosen, ok });
    store.active = session;
    save();
    opts.forEach((b) => (b.disabled = true));
    if (exam) return advance();
    opts.forEach((b) => {
      const txt = String(it.opts[Number(b.dataset.i)]).trim();
      b.classList.remove("selected");
      if (correctSet.has(txt))
        b.classList.add(chosenSet.has(txt) || !multi ? "correct" : "missed");
      else if (chosenSet.has(txt)) b.classList.add("wrong");
    });
    if (q.explanation) {
      const ex = $("#expl");
      ex.innerHTML = `<strong>Selitys: </strong>${esc(q.explanation)}${q.source ? `<small>Lähde: ${esc(q.source)}</small>` : ""}`;
      ex.hidden = false;
    }
    next.textContent =
      session.index + 1 < session.items.length ? "Seuraava" : "Näytä tulokset";
    next.hidden = false;
    next.disabled = false;
    next.focus({ preventScroll: true });
  }

  function advance() {
    session.index++;
    store.active = session;
    save();
    if (session.index >= session.items.length) finishQuiz();
    else render();
  }

  function pick(i) {
    const b = opts[i];
    if (!b || committed) return;
    if (multi) {
      b.classList.toggle("selected");
    } else if (exam) {
      opts.forEach((x) => x.classList.toggle("selected", x === b));
    } else {
      b.classList.add("selected");
      return commit();
    }
    const any = opts.some((x) => x.classList.contains("selected"));
    next.hidden = false;
    next.disabled = !any;
    next.textContent = exam
      ? session.index + 1 < session.items.length
        ? "Seuraava"
        : "Lopeta koe"
      : "Vahvista";
  }

  opts.forEach((b, i) => b.addEventListener("click", () => pick(i)));
  next.addEventListener("click", () => (committed ? advance() : commit()));
  quizKeys = (e) => {
    if (e.target.matches("input, textarea")) return;
    const k = e.key.toLowerCase();
    let i = k.length === 1 && k >= "a" && k <= "z" ? k.charCodeAt(0) - 97 : -1;
    if (/^[1-9]$/.test(k)) i = Number(k) - 1;
    if (i >= 0 && i < opts.length && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      pick(i);
    } else if (
      e.key === "Enter" &&
      !next.hidden &&
      !next.disabled &&
      document.activeElement !== next
    ) {
      e.preventDefault();
      next.click();
    }
  };
}
let quizKeys = null;

// ---------- Reititys ja valikko ----------
const wide = () => matchMedia("(min-width: 1000px)").matches;
function navPref() {
  try {
    return localStorage.getItem(NAV_KEY) !== "closed";
  } catch {
    return true;
  }
}
function setNav(open, remember) {
  document.body.classList.toggle("nav-open", open);
  const ob = $("#nav-open");
  if (ob) ob.parentElement.hidden = open && wide();
  if (remember && wide()) {
    try {
      localStorage.setItem(NAV_KEY, open ? "open" : "closed");
    } catch {}
  }
}

function renderNav(active) {
  $("#side-nav").innerHTML = NAV.map(
    (n) =>
      `<button class="nav-btn" type="button" data-go="${n.id}" ${n.id === active ? 'aria-current="page"' : ""}>${svg(n.id)}<span>${n.label}</span></button>`,
  ).join("");
}

const FOCUS_ROUTES = new Set(["harjoitus", "lue"]);
let current = null;

function go(route) {
  if (location.hash.slice(1) === route) render();
  else location.hash = route;
}

function render() {
  let route = location.hash.slice(1) || "koti";
  if (!views[route]) route = "koti";
  let html = views[route]();
  if (html == null) {
    history.replaceState(null, "", "#koti");
    route = "koti";
    html = views.koti();
  }
  const changed = route !== current;
  current = route;
  quizKeys = null;
  $("#view").innerHTML = html;
  const focus = FOCUS_ROUTES.has(route);
  document.body.classList.toggle("in-quiz", focus);
  renderNav(NAV.some((n) => n.id === route) ? route : "");
  setNav(focus || !wide() ? false : navPref());
  if (changed) window.scrollTo(0, 0);
  if (route === "harjoitus") {
    window.scrollTo(0, 0);
    wireQuiz();
  }
}

// ---------- Tapahtumat ----------
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t.closest("#nav-open")) return setNav(true, true);
  if (t.closest("#nav-close") || t.id === "scrim") return setNav(false, true);
  const goBtn = t.closest("[data-go]");
  if (goBtn) {
    if (goBtn.closest(".side") && !wide()) setNav(false);
    return go(goBtn.dataset.go);
  }
  const act = t.closest("[data-action]");
  if (act && !act.disabled) return runAction(act.dataset.action);
  if (t.closest("[data-resume]")) {
    session = resumeSession();
    return go("harjoitus");
  }
  if (t.closest("[data-quit]")) {
    toast("Harjoitus tallennettu. Voit jatkaa sitä etusivulta.");
    session = null;
    return go("koti");
  }
  if (t.closest("[data-retry-wrong]") && lastResult) {
    const qs = lastResult.answers
      .filter((a) => !a.ok)
      .map((a) => data.qIndex.get(a.qid))
      .filter(Boolean);
    return startQuiz({
      title: `${lastResult.title} – väärin menneet`,
      questions: shuffle(qs),
      examId: lastResult.examId,
    });
  }
  const filter = t.closest("[data-filter]");
  if (filter) {
    examFilter.kind = filter.dataset.filter;
    document
      .querySelectorAll("[data-filter]")
      .forEach((b) => b.setAttribute("aria-pressed", b === filter));
    $("#exam-list").innerHTML = examList();
    return;
  }
  const readStep = t.closest("[data-read]");
  if (readStep && reading) {
    reading.index += Number(readStep.dataset.read);
    render();
    return window.scrollTo(0, 0);
  }
  if (t.closest("[data-read-done]") && reading) {
    store.read[reading.examId] = true;
    save();
    toast("Merkitty luetuksi.");
    return go("tentit");
  }
  if (t.closest("#export-btn")) return exportData();
  if (t.closest("#reset-btn")) {
    $("#reset-area").innerHTML =
      '<span>Poistetaanko kaikki tilastot?</span><button class="btn danger" type="button" id="reset-yes">Poista</button><button class="btn ghost" type="button" id="reset-no">Peruuta</button>';
    return;
  }
  if (t.closest("#reset-no")) return render();
  if (t.closest("#reset-yes")) {
    store = emptyStore();
    session = null;
    save();
    toast("Tilastot tyhjennetty.");
    return render();
  }
});

document.addEventListener("input", (e) => {
  if (e.target.id === "exam-search") {
    examFilter.text = e.target.value;
    $("#exam-list").innerHTML = examList();
  }
});

document.addEventListener("change", (e) => {
  if (e.target.id === "import-file" && e.target.files?.[0])
    importData(e.target.files[0]);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if ($("#sheet-bg")) return ($("#sheet-root").innerHTML = "");
    if (!wide() && document.body.classList.contains("nav-open"))
      return setNav(false);
  }
  if (quizKeys && !$("#sheet-bg")) quizKeys(e);
});

window.addEventListener("hashchange", render);
matchMedia("(min-width: 1000px)").addEventListener("change", () => render());

// ---------- Teema ----------
function applyThemeLabel() {
  const dark = document.documentElement.dataset.theme !== "light";
  $("#theme-label").textContent = dark ? "Vaalea teema" : "Tumma teema";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#0f1116" : "#dfe1e7");
}
$("#theme-btn").addEventListener("click", () => {
  const next =
    document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {}
  applyThemeLabel();
});

// ---------- Varmuuskopio ----------
function exportData() {
  const blob = new Blob(
    [
      JSON.stringify(
        { app: "titenttaaja", exported: new Date().toISOString(), ...store },
        null,
        1,
      ),
    ],
    { type: "application/json" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `titenttaaja-tilastot-${dayKey()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importData(file) {
  try {
    const obj = JSON.parse(await file.text());
    if (!obj || typeof obj.q !== "object" || !Array.isArray(obj.sessions))
      throw new Error("format");
    // Yhdistetään: kysymyskohtaisesti tuoreempi tieto voittaa, harjoitukset ja päivät lasketaan yhteen
    for (const [id, rec] of Object.entries(obj.q)) {
      const cur = store.q[id];
      if (!cur || (rec.l || 0) > (cur.l || 0)) store.q[id] = rec;
    }
    const keyOf = (s) => `${s.start}|${s.title}`;
    const have = new Set(store.sessions.map(keyOf));
    store.sessions = [
      ...store.sessions,
      ...obj.sessions.filter((s) => !have.has(keyOf(s))),
    ].sort((a, b) => a.end - b.end);
    for (const [d, n] of Object.entries(obj.days || {}))
      store.days[d] = Math.max(store.days[d] || 0, n);
    Object.assign(store.read, obj.read || {});
    save();
    toast("Tilastot tuotu.");
    render();
  } catch {
    toast(
      "Tiedostoa ei voitu lukea. Valitse Titenttaajasta viety JSON-tiedosto.",
    );
  }
}

// ---------- Käynnistys ----------
applyThemeLabel();
loadAll()
  .then(() => {
    if (!data.exams.length) throw new Error("Ei tenttejä");
    render();
  })
  .catch((err) => {
    console.error(err);
    $("#view").innerHTML =
      `<section class="panel"><h2>Tenttejä ei voitu ladata</h2><p class="muted">Tarkista, että sovellus on käynnistetty palvelimen kautta (esim. <code>python start_web.py</code>) ja että tentit/manifest.json on olemassa.</p></section>`;
  });
