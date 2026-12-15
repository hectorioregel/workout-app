import puppeteer from "puppeteer-core";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url));
const RunMath = require(path.join(root, "run-math.js"));

const SCREEN = path.join(root, "screens");
fs.mkdirSync(SCREEN, { recursive: true });
const dl = "/tmp/pw/downloads";
fs.mkdirSync(dl, { recursive: true });
for (const f of fs.readdirSync(dl)) fs.unlinkSync(path.join(dl, f));

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: "new",
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
});

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.setDefaultTimeout(15000);
await page.setCacheEnabled(false);

const client = await page.createCDPSession();
await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: dl });

const results = [];
function ok(name, pass, detail = "") {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

async function tapAct(act, extra = "") {
  const sel = `[data-act="${act}"]${extra}`;
  await page.waitForSelector(sel);
  await page.$eval(sel, (el) => el.click());
}

{
  const eq = (a, b, eps = 0.001) => Math.abs(a - b) <= eps;
  const equator = RunMath.haversineMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  const expected = RunMath.EARTH_RADIUS_M * Math.PI / 180;
  ok("haversine 1° longitude at equator", eq(equator, expected, 0.5), equator.toFixed(2) + " vs " + expected.toFixed(2));
  ok("haversine identical points is 0", RunMath.haversineMeters({ lat: 34, lng: -118 }, { lat: 34, lng: -118 }) === 0);

  const dlat = (RunMath.METERS_PER_MILE / RunMath.EARTH_RADIUS_M) * (180 / Math.PI);
  const a = { lat: 34, lng: -118, t: 1_000_000, accuracy: 8 };
  const b = { lat: 34 + dlat, lng: -118, t: 1_000_000 + 8 * 60 * 1000, accuracy: 8 };
  const meters = RunMath.haversineMeters(a, b);
  ok("1 mile north is ~1609.3 m", eq(meters, RunMath.METERS_PER_MILE, 0.5), String(meters));
  const stats = RunMath.computeStats([a, b], 8 * 60 * 1000);
  ok("1 mile in 8:00 is 7.5 mph", eq(stats.miles, 1, 0.002) && eq(stats.avgSpeedMph, 7.5, 0.02), JSON.stringify({ miles: stats.miles, mph: stats.avgSpeedMph }));
  ok("1 mile in 8:00 is 8:00 /mi", eq(stats.avgPaceSecPerMile, 480, 0.5) && RunMath.formatPace(stats.avgPaceSecPerMile) === "8:00 /mi", RunMath.formatPace(stats.avgPaceSecPerMile));

  const bad = RunMath.filterPoint(null, { lat: 34, lng: -118, t: 1, accuracy: 80 });
  ok("poor accuracy is rejected", bad.accept === false && bad.reason === "accuracy", bad.reason);
  const first = RunMath.filterPoint(null, a);
  ok("first accurate point is accepted", first.accept && first.reason === "first");
  const jitter = RunMath.filterPoint(a, { lat: 34.00001, lng: -118, t: a.t + 2000, accuracy: 8 });
  ok("GPS jitter is rejected", jitter.accept === false && jitter.reason === "jitter", jitter.reason + " d=" + jitter.deltaM);
  const tooFast = RunMath.filterPoint(a, { lat: 34.2, lng: -118, t: a.t + 1000, accuracy: 8 });
  ok("unrealistic speed is rejected", tooFast.accept === false && tooFast.reason === "speed", tooFast.reason);
  const good = RunMath.filterPoint(a, b);
  ok("valid run point is accepted", good.accept && good.reason === "ok", good.reason);

  const recent = [];
  for (let i = 0; i < 6; i++) {
    recent.push({ lat: 34 + dlat * (i / 80), lng: -118, t: 2_000_000 + i * 5000, accuracy: 8 });
  }
  const cur = RunMath.currentPaceSecPerMile(recent);
  ok("current pace uses a recent window", cur > 0 && cur < 3600, String(cur));
}


await page.goto("http://127.0.0.1:8765/?fresh=1", { waitUntil: "networkidle0" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".group-card.day-a");

await page.screenshot({ path: path.join(SCREEN, "01-home.png") });
ok("home renders", await page.$(".group-card.day-a") && await page.$(".group-card.day-b") && await page.$(".group-card.day-c") && !(await page.$(".group-card.day-d")));
const homeText = await page.evaluate(() => document.body.innerText);
ok("home has days and actions", /Day A/.test(homeText) && /Day B/.test(homeText) && /Day C/.test(homeText) && /Home/.test(homeText) && /Gym/.test(homeText) && !/Day 4/.test(homeText) && /Export/.test(homeText));

await tapAct("open-group", "[data-id='day-a']");
await page.waitForSelector(".ex-card");
const armsText = await page.evaluate(() => document.body.innerText);
ok("day A list loaded", /Goblet squat to box/.test(armsText) && /DB bench\/floor press/.test(armsText) && /Plank/.test(armsText) && /Rest 60-90 s/.test(armsText));
const gobletCard = await page.evaluate(() => {
  const card = [...document.querySelectorAll(".ex-card")].find((el) => /Goblet squat/.test(el.innerText));
  return card ? card.innerText : "";
});
ok("goblet squat shows 3 sets of 10 at 55 lb", /Goblet squat/.test(gobletCard) && (gobletCard.match(/\b10\b/g) || []).length >= 3 && /55 lb/.test(gobletCard), gobletCard.replace(/\s+/g, " ").slice(0, 160));

const firstSet = await page.$(".ex-card .set-btn");
await firstSet.tap();
await page.waitForFunction(() => document.querySelector(".ex-card .set-btn")?.classList.contains("done"));
ok("tap marks set done", true);

await page.waitForSelector(".adjust");
const plusBtns = await page.$$(".adjust .stepper button");
await plusBtns[1].tap();
await page.waitForFunction(() => document.querySelector(".ex-card .set-btn.done .reps")?.textContent === "11");
ok("plus control bumps reps to 11", true);

// only one adjuster visible
const adjustCount = await page.$$eval(".adjust", (els) => els.length);
ok("only selected exercise shows adjuster", adjustCount === 1, "count=" + adjustCount);

await page.screenshot({ path: path.join(SCREEN, "02-arms-logging.png") });

await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".ex-card .set-btn.done");
const afterReload = await page.evaluate(() => {
  const btn = document.querySelector(".ex-card .set-btn.done");
  return { done: !!btn, reps: btn?.querySelector(".reps")?.textContent };
});
ok("persistence after reload", afterReload.done && afterReload.reps === "11", JSON.stringify(afterReload));

await tapAct("save-workout");
await page.waitForFunction(() => {
  const t = document.getElementById("toast");
  return t && !t.hidden && /saved/i.test(t.textContent);
});
ok("save workout toasts", true);

await tapAct("open-history");
await page.waitForSelector(".hist-item");
const hist = await page.evaluate(() => document.querySelector(".sheet")?.innerText || "");
ok("history shows saved set", /11/.test(hist) && /Goblet squat/.test(hist), hist.replace(/\s+/g, " ").slice(0, 180));
await tapAct("close-sheet");
await page.waitForFunction(() => !document.querySelector(".sheet"));

// wait for toast to be gone / hidden by sheet open
await page.$eval("#toast", (el) => { el.hidden = true; });

ok("no header rest timer", !(await page.$("[data-act='open-timer']")) && /Rest 60-90 s/.test(await page.evaluate(() => document.body.innerText)));
await tapAct("go-home");
await page.waitForSelector("[data-act='export']");

await page.$eval("[data-act='export']", (el) => el.click());
let exported = null;
for (let i = 0; i < 25; i++) {
  const files = fs.readdirSync(dl).filter((f) => f.endsWith(".json") && !f.endsWith(".crdownload"));
  if (files.length) { exported = path.join(dl, files[0]); break; }
  await new Promise((r) => setTimeout(r, 150));
}
if (exported) {
  const json = JSON.parse(fs.readFileSync(exported, "utf8"));
  const hasHistory = json.groups?.some((g) => g.exercises?.some((e) => e.history?.length));
  ok("export json has data and history", !!(json.groups && json.groups.length === 3 && hasHistory), path.basename(exported));
} else {
  const raw = await page.evaluate(() => localStorage.getItem("hector-workout-v1"));
  const json = JSON.parse(raw);
  const hasHistory = json.groups?.some((g) => g.exercises?.some((e) => e.history?.length));
  ok("export download missing; localStorage valid", false, hasHistory ? "data ok but no file" : "no data");
}

const manifestOk = await page.evaluate(async () => {
  const r = await fetch("manifest.json");
  const j = await r.json();
  return j.display === "standalone" && Array.isArray(j.icons) && j.icons.length >= 2;
});
ok("manifest is valid", manifestOk);

const swOk = await page.evaluate(async () => {
  if (!("serviceWorker" in navigator)) return false;
  const reg = await navigator.serviceWorker.ready;
  return !!reg.active;
});
ok("service worker is active", swOk);

await page.$eval(".group-card.day-c", (el) => el.click());
await page.waitForSelector(".stage-btn");
const legs = await page.evaluate(() => document.body.innerText);
ok("treadmill stages shown", /Walk/.test(legs) && /3 min/.test(legs) && /3\.5/.test(legs) && /Sprint/.test(legs) && /10\.5/.test(legs) && /Set 1 of 2/i.test(legs));
ok("day C is the gym day", /Leg extension/.test(legs) && /Leg curl/.test(legs) && /Treadmill intervals/.test(legs) && !/DB hip thrust/.test(legs));
const gymEnd = await page.evaluate(() => {
  const cards = [...document.querySelectorAll(".ex-card h3")].map((el) => el.textContent.trim());
  const superman = document.querySelector("[data-ex='c-superman']");
  const push = document.querySelector("[data-ex='b-push']");
  const calf = document.querySelector("[data-ex='c-calf']");
  const stored = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const copies = stored.groups.flatMap((g) => g.exercises).filter((e) => e.id === "b-push");
  const calfCopies = stored.groups.flatMap((g) => g.exercises).filter((e) => e.id === "c-calf");
  return {
    cards,
    superText: superman ? superman.innerText : "",
    pushText: push ? push.innerText : "",
    calfText: calf ? calf.innerText : "",
    sets: superman ? superman.querySelectorAll(".set-btn").length : 0,
    pushSets: push ? push.querySelectorAll(".set-btn").length : 0,
    calfSets: calf ? calf.querySelectorAll(".set-btn").length : 0,
    copies: copies.length,
    calfCopies: calfCopies.length,
    calfGroup: stored.groups.find((g) => (g.exercises || []).some((e) => e.id === "c-calf"))?.id
  };
});
ok("day C ends with supermans and the shared push-ups",
  gymEnd.cards.indexOf("Treadmill intervals") >= 0
  && gymEnd.cards.indexOf("Calf raise") > gymEnd.cards.indexOf("Treadmill intervals")
  && gymEnd.cards.indexOf("Calf raise") === gymEnd.cards.indexOf("Supermans") - 1
  && gymEnd.cards.indexOf("Supermans") === gymEnd.cards.length - 2
  && gymEnd.cards.indexOf("Push-ups") === gymEnd.cards.length - 1
  && gymEnd.sets === 3
  && /10–12/.test(gymEnd.superText)
  && /Body weight/.test(gymEnd.superText)
  && /2 s hold at the top/.test(gymEnd.superText)
  && /done at home after the gym/.test(gymEnd.superText)
  && gymEnd.pushSets === 3
  && /2 reps short of failure/.test(gymEnd.pushText)
  && /done at home after the gym/.test(gymEnd.pushText)
  && gymEnd.copies === 1
  && gymEnd.calfSets === 3
  && /30 lb/.test(gymEnd.calfText)
  && /15–20/.test(gymEnd.calfText)
  && /30 lb each hand · 1 s pause/.test(gymEnd.calfText)
  && gymEnd.calfCopies === 1
  && gymEnd.calfGroup === "day-c",
  JSON.stringify(gymEnd));

await page.$eval("#toast", (el) => { el.hidden = true; });
await page.screenshot({ path: path.join(SCREEN, "04-treadmill-stages.png") });

const speedSize = await page.$eval(".speed-btn", (el) => {
  const r = el.getBoundingClientRect();
  return { w: Math.round(r.width), h: Math.round(r.height) };
});
ok("speed buttons are about 40px", speedSize.w >= 40 && speedSize.h >= 40, JSON.stringify(speedSize));

await page.$eval('.stage-btn[data-i="0"] [data-act="stage-speed"][data-dir="1"]', (el) => el.click());
const bumped = await page.$eval('.stage-btn[data-i="0"] .setting', (el) => el.textContent.trim());
ok("plus raises walk speed by 0.1", bumped === "@ 3.6", bumped);
ok("plus does not open the timer", !(await page.$(".sheet")));

await page.$eval('.stage-btn[data-i="0"] [data-act="stage-speed"][data-dir="-1"]', (el) => el.click());
const restored = await page.$eval('.stage-btn[data-i="0"] .setting', (el) => el.textContent.trim());
ok("minus lowers walk speed by 0.1", restored === "@ 3.5", restored);
ok("minus does not open the timer", !(await page.$(".sheet")));

const clamped = await page.evaluate(() => {
  const click = (dir) => document.querySelector(`.stage-btn[data-i="0"] [data-dir="${dir}"]`).click();
  const read = () => document.querySelector('.stage-btn[data-i="0"] .setting').textContent.trim();
  for (let i = 0; i < 40; i++) click("-1");
  const low = read();
  for (let i = 0; i < 200; i++) click("1");
  const high = read();
  for (let i = 0; i < 115; i++) click("-1");
  const back = read();
  return { low, high, back, sheet: !!document.querySelector(".sheet") };
});
ok("speed clamps to 0.5 and 15.0", clamped.low === "@ 0.5" && clamped.high === "@ 15.0" && clamped.back === "@ 3.5" && !clamped.sheet, JSON.stringify(clamped));

async function closeSheet() {
  if (await page.$(".backdrop")) {
    await page.$eval(".backdrop", (el) => el.click());
    await page.waitForFunction(() => !document.querySelector(".sheet"));
  }
}

async function readTimer() {
  return page.evaluate(() => ({
    time: document.querySelector("#timer-display")?.textContent,
    title: document.querySelector(".sheet h2")?.textContent,
    sub: document.querySelector("#timer-stage-sub")?.textContent,
    toggle: document.querySelector('[data-act="timer-toggle"]')?.textContent
  }));
}

const walkBtn = await page.$('[data-act="tap-stage"][data-i="0"] .stage-name');
ok("walk stage is tappable", !!walkBtn);
await page.$eval('[data-act="tap-stage"][data-i="0"] .stage-name', (el) => el.click());
await page.waitForSelector("#timer-display");
const walkTimer = await readTimer();
ok("tapping walk starts 3:00 timer", /^(3:00|2:5\d)$/.test(walkTimer.time), JSON.stringify(walkTimer));
ok("walk timer shows name and speed", walkTimer.title === "Walk" && /@\s*3\.5/.test(walkTimer.sub) && /Set 1 of 2/.test(walkTimer.sub), JSON.stringify(walkTimer));
ok("walk timer is running", walkTimer.toggle === "Pause", walkTimer.toggle);

await page.$eval('[data-act="timer-toggle"]', (el) => el.click());
await closeSheet();

await page.$eval('[data-act="tap-stage"][data-i="1"] .stage-name', (el) => el.click());
await page.waitForSelector("#timer-display");
const jogTimer = await readTimer();
ok("tapping jog starts 4:00 timer", /^(4:00|3:5\d)$/.test(jogTimer.time), JSON.stringify(jogTimer));
ok("jog timer shows name and speed", jogTimer.title === "Jog" && /@\s*7\.1/.test(jogTimer.sub), JSON.stringify(jogTimer));

await page.$eval('[data-act="timer-toggle"]', (el) => el.click());
await closeSheet();

await page.$eval('[data-act="tap-stage"][data-i="2"] .stage-name', (el) => el.click());
await page.waitForSelector("#timer-display");
const sprintTimer = await readTimer();
ok("tapping sprint starts 1:00 timer", /^(1:00|0:5\d)$/.test(sprintTimer.time), JSON.stringify(sprintTimer));
ok("sprint timer shows name and speed", sprintTimer.title === "Sprint" && /@\s*10\.5/.test(sprintTimer.sub), JSON.stringify(sprintTimer));

await page.$eval('[data-act="timer-toggle"]', (el) => el.click()).catch(() => {});
if (await page.$(".backdrop")) {
  await page.$eval(".backdrop", (el) => el.click());
  await page.waitForFunction(() => !document.querySelector(".sheet"));
}
if (await page.$("[data-act='go-home']")) await tapAct("go-home");
await page.waitForSelector("[data-act='export']");
ok("home has no outdoor run card", !(await page.$("[data-act='open-run']")) && !(await page.$("[data-act='start-run']")));

const homeQuiet = await page.evaluate(() => document.body.innerText);
ok("home has no legacy sections", !/Past runs|Previous plan|Earlier|Outdoor/.test(homeQuiet), homeQuiet.replace(/\s+/g, " ").slice(0, 180));

await page.evaluate(() => { location.hash = "#/g/day-c"; });
await page.waitForSelector('.stage-btn[data-i="0"] [data-dir="1"]');
await page.$eval('.stage-btn[data-i="0"] [data-dir="1"]', (el) => el.click());
await page.waitForFunction(() => document.querySelector('.stage-btn[data-i="0"] .setting')?.textContent.includes("3.6"));

await page.evaluate(() => {
  let now = Date.now();
  Date.now = () => now;
  window.__jump = (ms) => { now += ms; };
});

const sequence = [];
async function readStage() {
  return page.evaluate(() => ({
    title: document.querySelector(".sheet h2")?.textContent || "",
    sub: document.querySelector("#timer-stage-sub")?.textContent || ""
  }));
}
async function finishStage() {
  await page.evaluate(() => window.__jump(20 * 60 * 1000));
  await page.waitForFunction(() => {
    return !!document.querySelector(".timer-complete") || !!document.querySelector('[data-act="start-next-stage"]');
  }, { timeout: 4000 });
  return page.evaluate(() => document.querySelector('[data-act="start-next-stage"]')?.textContent || "");
}

await page.$eval('[data-act="tap-stage"][data-i="0"]', (el) => el.click());
await page.waitForSelector("#timer-display");
sequence.push(await readStage());
let nextLabel = await finishStage();
ok("set 1 starts at walk", sequence[0].title === "Walk" && /Set 1 of 2/.test(sequence[0].sub), JSON.stringify(sequence[0]));
sequence.push(await (async () => {
  ok("next after walk is jog", /Jog/.test(nextLabel) && !/Set 2/.test(nextLabel), nextLabel);
  await page.$eval('[data-act="start-next-stage"]', (el) => el.click());
  await page.waitForSelector("#timer-display");
  const started = await readStage();
  nextLabel = await finishStage();
  return started;
})());
sequence.push(await (async () => {
  ok("next after jog is sprint", /Sprint/.test(nextLabel), nextLabel);
  await page.$eval('[data-act="start-next-stage"]', (el) => el.click());
  await page.waitForSelector("#timer-display");
  const started = await readStage();
  nextLabel = await finishStage();
  return started;
})());
ok("set 1 ran walk jog sprint", sequence.map((s) => s.title).join(",") === "Walk,Jog,Sprint", JSON.stringify(sequence));
ok("finishing set 1 sprint offers set 2 walk", /Set 2/.test(nextLabel) && /Walk/.test(nextLabel) && !/Sprint/.test(nextLabel), nextLabel);

const set1Progress = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const day = d.groups.find((g) => g.id === "day-c");
  const tread = day.exercises.find((e) => e.name === "Treadmill intervals");
  const sets = d.activeSession.exercises[tread.id].sets;
  return sets.map((s) => s.stagesDone);
});
ok("set 1 stages stay done and set 2 is fresh", JSON.stringify(set1Progress) === JSON.stringify([[true, true, true], [false, false, false]]), JSON.stringify(set1Progress));

await closeSheet();
await page.$eval('[data-act="select-set"][data-i="1"]', (el) => el.click());
await page.waitForSelector("#timer-display");
const set2Start = await readStage();
ok("selecting set 2 starts at walk", set2Start.title === "Walk" && /Set 2 of 2/.test(set2Start.sub), JSON.stringify(set2Start));
sequence.push(set2Start);
nextLabel = await finishStage();
for (const expected of ["Jog", "Sprint"]) {
  ok("set 2 continues in order toward " + expected, nextLabel.startsWith("Next: " + expected), nextLabel);
  await page.$eval('[data-act="start-next-stage"]', (el) => el.click());
  await page.waitForSelector("#timer-display");
  const started = await readStage();
  sequence.push(started);
  nextLabel = await finishStage();
}
ok("full six-stage order", sequence.map((s) => s.title + " " + (s.sub.includes("Set 1") ? "1" : "2")).join(" | ") === "Walk 1 | Jog 1 | Sprint 1 | Walk 2 | Jog 2 | Sprint 2", JSON.stringify(sequence));
ok("set 2 ends with no further stage", nextLabel === "", nextLabel);
await closeSheet();
await tapAct("save-workout");
await page.waitForFunction(() => {
  const t = document.getElementById("toast");
  return t && !t.hidden && /saved/i.test(t.textContent);
});
const savedSpeed = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const day = d.groups.find((g) => g.id === "day-c");
  const tread = day.exercises.find((e) => e.name === "Treadmill intervals");
  const hist = tread.history && tread.history[0];
  return {
    setting: tread.stages[0].setting,
    jog: tread.stages[1].setting,
    sprint: tread.stages[2].setting,
    sets: hist ? hist.sets.map((s) => (s.stages || []).map((st) => st.setting)) : null
  };
});
ok("adjusted speed is the next-workout default", savedSpeed.setting === "3.6" && savedSpeed.jog === "7.1" && savedSpeed.sprint === "10.5", JSON.stringify(savedSpeed));
ok("history records the speed used", Array.isArray(savedSpeed.sets) && savedSpeed.sets.length === 2 && savedSpeed.sets.every((row) => row[0] === "3.6" && row[1] === "7.1" && row[2] === "10.5"), JSON.stringify(savedSpeed));
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector('.stage-btn[data-i="0"] .setting');
const after = await page.$eval('.stage-btn[data-i="0"] .setting', (el) => el.textContent.trim());
ok("adjusted speed survives reload", after === "@ 3.6", after);

await page.evaluate(() => { location.hash = "#/g/day-a"; });
await page.waitForSelector(".ex-card .set-btn");
for (let i = 0; i < 3; i++) {
  const btns = await page.$$(".ex-card .set-btn");
  await btns[i].tap();
  await page.waitForSelector(".adjust");
  for (let n = 0; n < 2; n++) {
    const plus = (await page.$$(".adjust .stepper button"))[1];
    await plus.tap();
  }
}
await tapAct("save-workout");
await page.waitForFunction(() => /saved/i.test(document.getElementById("toast")?.textContent || ""));
await page.reload({ waitUntil: "networkidle0" });
await page.waitForSelector(".overload");
const bumpedLoad = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const squat = d.groups.find((g) => g.id === "day-a").exercises.find((e) => e.id === "a-squat");
  const text = document.body.innerText;
  return {
    weight: squat.sets[0].weight,
    hint: squat.overload === true && /Weight up next time/.test(text),
    used: squat.history[0].sets.every((s) => s.weight === 55 && s.reps >= 12)
  };
});
ok("top of the rep range raises next weight by 5 lb", bumpedLoad.weight === 60 && bumpedLoad.hint && bumpedLoad.used, JSON.stringify(bumpedLoad));

await page.$eval("[data-act='toggle-mobility']", (el) => el.click());
await tapAct("save-workout");
await page.waitForFunction(() => /saved/i.test(document.getElementById("toast")?.textContent || ""));
await page.reload({ waitUntil: "networkidle0" });
const mobility = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const logged = (d.mobilityLog || []).some((m) => m.groupId === "day-a");
  const checked = document.querySelector("[data-act='toggle-mobility']")?.checked;
  return { logged, checked };
});
ok("mobility warm-up is logged and stays checked", mobility.logged && mobility.checked, JSON.stringify(mobility));

await page.evaluate(() => { location.hash = "#/g/day-a"; });
await page.waitForSelector(".ex-card");
const dayA = await page.evaluate(() => document.body.innerText);
ok("day A is home and includes the moved exercises", /Incline DB press/.test(dayA) && /One-arm DB row/.test(dayA) && /55 lb/.test(dayA) && !/Push-ups/i.test(dayA) && !/OPTIONAL/i.test(dayA) && !/Leg curl/.test(dayA));
const lr = await page.evaluate(() => {
  const card = [...document.querySelectorAll(".ex-card")].find((el) => /One-arm DB row/.test(el.innerText));
  const bug = [...document.querySelectorAll(".ex-card")].find((el) => /Dead bug/.test(el.innerText));
  return {
    left: card.querySelectorAll('[data-side="L"]').length,
    right: card.querySelectorAll('[data-side="R"]').length,
    bugSides: bug ? bug.querySelectorAll("[data-side]").length : 0
  };
});
ok("one-arm row logs one number per side", lr.left === 0 && lr.right === 0 && /per side/.test(dayA), JSON.stringify(lr));
await page.evaluate(() => { location.hash = "#/g/day-b"; });
await page.waitForFunction(() => /Dead bug/.test(document.body.innerText) && /DB hip thrust/.test(document.body.innerText));
const dayBText = await page.evaluate(() => document.body.innerText);
ok("day B has no optional push-ups or calf raise", /DB Romanian deadlift/.test(dayBText) && /Dead bug/.test(dayBText) && /DB hip thrust/.test(dayBText) && !/Push-ups/i.test(dayBText) && !/Calf raise/.test(dayBText) && !/OPTIONAL/i.test(dayBText), dayBText.replace(/\s+/g, " ").slice(0, 180));
const bugSides = await page.evaluate(() => {
  const bug = [...document.querySelectorAll(".ex-card")].find((el) => /Dead bug/.test(el.innerText));
  return bug ? bug.querySelectorAll("[data-side]").length : -1;
});
ok("dead bug stays one number per set", bugSides === 0, String(bugSides));
const dayBRow = await page.evaluate(() => {
  const cards = [...document.querySelectorAll(".ex-card")].filter((el) => /One-arm DB row/.test(el.innerText));
  const stored = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const ids = stored.groups.flatMap((g) => g.exercises).filter((e) => e.id === "a-row");
  return {
    cards: cards.length,
    sets: cards[0] ? cards[0].querySelectorAll(".set-btn").length : 0,
    note: cards[0] ? /per side/.test(cards[0].innerText) : false,
    copies: ids.length,
    weight: ids[0] && ids[0].sets[0].weight
  };
});
ok("day B uses the same one-arm row", dayBRow.cards === 1 && dayBRow.sets === 3 && dayBRow.note && dayBRow.copies === 1 && dayBRow.weight === 55, JSON.stringify(dayBRow));
await page.evaluate(() => { location.hash = "#/g/day-a"; });
await page.waitForFunction(() => /Plank/.test(document.body.innerText));

await page.evaluate(() => { navigator.vibrate = (pattern) => { window.__vib = pattern; return true; }; });
await page.evaluate(() => {
  const card = [...document.querySelectorAll(".ex-card")].find((el) => /Plank/.test(el.innerText));
  card.querySelector("[data-act='tap-set']").click();
});
await page.waitForSelector("#timer-display");
const plankStart = await page.$eval("#timer-display", (el) => el.textContent);
ok("plank tap starts a 30 second countdown", plankStart === "0:30", plankStart);
await page.evaluate(() => {
  let now = Date.now();
  Date.now = () => now;
  window.__jump = (ms) => { now += ms; };
  window.__jump(31000);
});
await page.waitForFunction(() => {
  const card = [...document.querySelectorAll(".ex-card")].find((el) => /Plank/.test(el.innerText));
  return card && card.querySelector(".set-btn.done");
});
const plankLogged = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const plank = d.groups.flatMap((g) => g.exercises).find((e) => e.id === "a-plank");
  const session = d.activeSession.exercises["a-plank"].sets[0];
  return { reps: session.reps, done: session.done, vib: Array.isArray(window.__vib) && window.__vib.length > 0 };
});
ok("finished plank logs 30 seconds and vibrates", plankLogged.reps === 30 && plankLogged.done && plankLogged.vib, JSON.stringify(plankLogged));

await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const all = d.groups.flatMap((g) => g.exercises);
  const setW = (id, weight) => all.find((e) => e.id === id).sets.forEach((s) => { s.weight = weight; });
  setW("a-squat", 50);
  setW("a-press", 70);
  setW("c-incline", 40);
  setW("a-row", 45);
  setW("b-ext", 170);
  setW("a-curl", 150);
  const tread = all.find((e) => e.id === "c-treadmill");
  tread.stages[0].setting = "3.2";
  tread.stages[1].setting = "8.0";
  all.forEach((e) => { e.history = [{ id: "old", date: "2026-11-01", sets: [{ reps: 1, weight: 1 }] }]; });
  d.groups.push({
    id: "arms",
    name: "Arms",
    archived: true,
    exercises: [{ id: "old-push", name: "Push up", sets: [{ targetReps: 23, weight: 0 }], history: [{ id: "h", date: "2026-10-01", sets: [{ reps: 23, weight: 0 }] }] }]
  });
  d.groups.find((g) => g.id === "day-b").exercises.push({
    id: "c-row",
    name: "Two-arm DB row",
    retired: true,
    sets: [{ targetReps: 10, weight: 40 }],
    history: [{ id: "two", date: "2026-11-23", sets: [{ reps: 12, weight: 40 }] }]
  });
  d.runs = [{ id: "saved-run", date: "2026-11-01", distanceMiles: 1 }];
  d.planRev = 12;
  localStorage.setItem("hector-workout-v1", JSON.stringify(d));
});
await page.reload({ waitUntil: "networkidle0" });
await page.evaluate(() => { location.hash = "#/"; });
await page.waitForSelector(".group-card.day-c");
const fresh = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const all = d.groups.flatMap((g) => g.exercises);
  const w = (id) => all.find((e) => e.id === id).sets[0].weight;
  const tread = all.find((e) => e.id === "c-treadmill");
  return {
    ids: d.groups.map((g) => g.id).join(","),
    squat: w("a-squat"),
    bench: w("a-press"),
    incline: w("c-incline"),
    row: w("a-row"),
    ext: w("b-ext"),
    curl: w("a-curl"),
    walk: tread.stages[0].setting,
    jog: tread.stages[1].setting,
    sprint: tread.stages[2].setting,
    hist: all.some((e) => (e.history || []).length),
    runs: (d.runs || []).length,
    rowNote: all.find((e) => e.id === "a-row").notes,
    text: document.body.innerText
  };
});
ok("fresh start drops legacy logs and keeps the higher working weight",
  fresh.ids === "day-a,day-b,day-c"
  && fresh.squat === 55 && fresh.bench === 70 && fresh.incline === 45
  && fresh.row === 55 && fresh.ext === 170 && fresh.curl === 160
  && fresh.walk === "3.5" && fresh.jog === "8.0" && fresh.sprint === "10.5"
  && !fresh.hist && fresh.runs === 0 && fresh.rowNote === "per side"
  && !/Previous plan|Past runs|Earlier|Two-arm|Arms/.test(fresh.text),
  JSON.stringify({ ...fresh, text: fresh.text.replace(/\s+/g, " ").slice(0, 120) }));

await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  d.groups[0].exercises[0].history = [{ id: "kept-after", date: "2026-11-25", sets: [{ reps: 12, weight: 55 }] }];
  localStorage.setItem("hector-workout-v1", JSON.stringify(d));
});
await page.reload({ waitUntil: "networkidle0" });
const once = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const squat = d.groups[0].exercises.find((e) => e.id === "a-squat");
  const bench = d.groups.flatMap((g) => g.exercises).find((e) => e.id === "a-press");
  return { reps: squat.history[0].sets[0].reps, bench: bench.sets[0].weight };
});
ok("a later reload keeps new history", once.reps === 12 && once.bench === 70, JSON.stringify(once));

await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  let push = null;
  let calf = null;
  for (const group of d.groups) {
    group.exercises = group.exercises.filter((exercise) => {
      if (exercise.id === "b-push") {
        push = exercise;
        return false;
      }
      if (exercise.id === "c-calf") {
        calf = exercise;
        return false;
      }
      return true;
    });
  }
  push = push || {
    id: "b-push",
    name: "Push-ups",
    isBodyweight: true,
    notes: "2 reps short of failure",
    sets: [{ targetReps: 8, weight: 0 }, { targetReps: 8, weight: 0 }, { targetReps: 8, weight: 0 }],
    history: []
  };
  push.optionalHome = true;
  push.history = [{ id: "push-log", date: "2026-12-01", sets: [{ reps: 15, weight: 0 }, { reps: 12, weight: 0 }, { reps: 10, weight: 0 }] }];
  push.sets = [{ targetReps: 8, weight: 0 }, { targetReps: 8, weight: 0 }, { targetReps: 8, weight: 0 }];
  calf.sets.forEach((set) => { set.weight = 40; });
  calf.history = [{ id: "calf-log", date: "2026-12-02", sets: [{ reps: 20, weight: 40 }, { reps: 18, weight: 40 }, { reps: 16, weight: 35 }] }];
  const dayB = d.groups.find((group) => group.id === "day-b");
  dayB.exercises.push(calf);
  dayB.exercises.push(push);
  dayB.exercises.push({
    id: "custom-carry",
    name: "Farmer carry",
    sets: [{ targetReps: 40, weight: 55 }],
    history: [{ id: "carry-log", date: "2026-12-09", sets: [{ reps: 40, weight: 55 }] }]
  });
  const squat = d.groups.find((group) => group.id === "day-a").exercises.find((exercise) => exercise.id === "a-squat");
  squat.sets.forEach((set) => { set.weight = 60; });
  squat.history = [{ id: "squat-log", date: "2026-12-10", sets: [{ reps: 12, weight: 60 }, { reps: 12, weight: 60 }, { reps: 12, weight: 60 }] }];
  const superman = d.groups.find((group) => group.id === "day-c").exercises.find((exercise) => exercise.id === "c-superman");
  superman.history = [{ id: "super-log", date: "2026-12-08", sets: [{ reps: 12, weight: 0 }, { reps: 11, weight: 0 }, { reps: 10, weight: 0 }] }];
  d.mobilityLog = [{ date: "2026-12-10", groupId: "day-a" }, { date: "2026-12-11", groupId: "day-c" }];
  d.installTipDismissed = true;
  d.runs = [{ id: "keep-me", date: "2026-11-02", distanceMiles: 2 }];
  d.activeSession = { date: iso, exercises: { "a-squat": { sets: [{ reps: 10, weight: 60, done: true }] } }, mobility: {} };
  d.planRev = 13;
  localStorage.setItem("hector-workout-v1", JSON.stringify(d));
});
await page.reload({ waitUntil: "networkidle0" });
await page.evaluate(() => { location.hash = "#/g/day-a"; });
await page.waitForFunction(() => /Goblet squat/.test(document.body.innerText));
const keptHome = await page.evaluate(() => document.body.innerText);
ok("saved day A still hides optional push-ups", /Goblet squat/.test(keptHome) && !/Push-ups/i.test(keptHome) && !/OPTIONAL/i.test(keptHome), keptHome.replace(/\s+/g, " ").slice(0, 160));
await page.evaluate(() => { location.hash = "#/g/day-b"; });
await page.waitForFunction(() => /Farmer carry/.test(document.body.innerText));
const keptB = await page.evaluate(() => document.body.innerText);
ok("saved day B keeps other exercises and hides push-ups", /Farmer carry/.test(keptB) && /Dead bug/.test(keptB) && !/Push-ups/i.test(keptB) && !/Calf raise/.test(keptB) && !/OPTIONAL/i.test(keptB), keptB.replace(/\s+/g, " ").slice(0, 180));
await page.evaluate(() => { location.hash = "#/g/day-c"; });
await page.waitForFunction(() => /Supermans/.test(document.body.innerText) && /Push-ups/.test(document.body.innerText));
const keptGym = await page.evaluate(() => {
  const cards = [...document.querySelectorAll(".ex-card h3")].map((el) => el.textContent.trim());
  const push = document.querySelector("[data-ex='b-push']");
  const superman = document.querySelector("[data-ex='c-superman']");
  return {
    cards,
    push: push ? push.innerText : "",
    superman: superman ? superman.innerText : ""
  };
});
ok("saved day C still ends with supermans and push-ups",
  keptGym.cards.indexOf("Calf raise") === keptGym.cards.indexOf("Supermans") - 1
  && keptGym.cards.indexOf("Supermans") === keptGym.cards.length - 2
  && keptGym.cards.indexOf("Push-ups") === keptGym.cards.length - 1
  && /2 s hold at the top/.test(keptGym.superman)
  && /2 reps short of failure/.test(keptGym.push)
  && /done at home after the gym/.test(keptGym.push),
  JSON.stringify(keptGym.cards));
const preserved = await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem("hector-workout-v1"));
  const all = d.groups.flatMap((group) => group.exercises);
  const squat = all.find((exercise) => exercise.id === "a-squat");
  const push = all.find((exercise) => exercise.id === "b-push");
  const superman = all.find((exercise) => exercise.id === "c-superman");
  const carry = all.find((exercise) => exercise.id === "custom-carry");
  const pushGroup = d.groups.find((group) => (group.exercises || []).some((exercise) => exercise.id === "b-push"));
  const calves = all.filter((exercise) => exercise.id === "c-calf");
  const calf = calves[0];
  const calfGroup = d.groups.find((group) => (group.exercises || []).some((exercise) => exercise.id === "c-calf"));
  const calfCard = document.querySelector("[data-ex='c-calf']")?.innerText || "";
  return {
    planRev: d.planRev,
    squatWeight: squat.sets[0].weight,
    squatReps: squat.history[0].sets[0].reps,
    pushReps: push.history[0].sets.map((set) => set.reps).join(","),
    pushGroup: pushGroup && pushGroup.id,
    superReps: superman.history[0].sets[0].reps,
    carry: carry && carry.history[0].sets[0].reps,
    mobility: (d.mobilityLog || []).length,
    runs: (d.runs || []).length,
    session: d.activeSession && d.activeSession.exercises["a-squat"].sets[0].reps,
    dismissed: d.installTipDismissed === true,
    calfCopies: calves.length,
    calfGroup: calfGroup && calfGroup.id,
    calfWeight: calf && calf.sets[0].weight,
    calfReps: calf && calf.history[0].sets.map((set) => set.reps + "@" + set.weight).join(","),
    calfNote: calf && calf.notes,
    calfVisible: /20\/18\/16×40 lb/.test(calfCard) && /15–20/.test(calfCard) && /1 s pause/.test(calfCard)
  };
});
ok("existing logs, weights, and other saved data stay put",
  preserved.planRev === 14
  && preserved.squatWeight === 60
  && preserved.squatReps === 12
  && preserved.pushReps === "15,12,10"
  && preserved.pushGroup === "day-b"
  && preserved.superReps === 12
  && preserved.carry === 40
  && preserved.mobility === 2
  && preserved.runs === 1
  && preserved.session === 10
  && preserved.dismissed
  && preserved.calfCopies === 1
  && preserved.calfGroup === "day-c"
  && preserved.calfWeight === 40
  && preserved.calfReps === "20@40,18@40,16@35"
  && preserved.calfNote === "30 lb each hand · 1 s pause"
  && preserved.calfVisible,
  JSON.stringify(preserved));

const failed = results.filter((r) => !r.pass);
console.log("\n---- " + (results.length - failed.length) + "/" + results.length + " passed ----");
await browser.close();
process.exit(failed.length ? 1 : 0);
