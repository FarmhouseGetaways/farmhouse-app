/**
 * One call, then this file goes away.
 *
 * Clears the dismiss flag for Little Farm Pets so it is waiting in the inbox
 * again, without approving it or writing the map. Also runs a throwaway
 * dismiss/restore when asked, and deletes that test submission before returning.
 *
 * Not a public admin tool. A wrong key is a 404.
 */
import { allSubmissions, HANDLED, STANDS, json } from "./_lib/admin.mjs";

const KEY = "r8c4e1b7a6d24f0c9e3";
const TEST_EMAIL = "inbox-restore-test@example.com";
const PETS_EMAIL = "chandra@littlefarmpets.com";

export function isLittleFarmPets(sub) {
  const d = (sub && sub.data) || {};
  const email = String(d.email || "").trim().toLowerCase();
  if (email === PETS_EMAIL) return true;
  const name = String(d["stand-name"] || d.name || "").trim().toLowerCase();
  const phone = String(d.phone || "").replace(/\D/g, "");
  return name === "little farm pets" && phone === "8589524350";
}

export function isRestoreTest(sub) {
  const d = (sub && sub.data) || {};
  return String(d.email || "").trim().toLowerCase() === TEST_EMAIL;
}

export function littleFarmPetsPlan(subs, handled, approved) {
  const hits = (subs || []).filter(isLittleFarmPets);
  const restore = [];
  const published = [];
  const pending = [];
  for (const s of hits) {
    const id = String(s.id);
    if (approved && approved[id]) published.push(id);
    else if (handled && (handled[id] || handled[s.id])) restore.push(id);
    else pending.push(id);
  }
  return { found: hits.length, restore, published, pending };
}

function token() {
  return (process.env.NETLIFY_TOKEN || "").trim();
}

async function netlify(path, opts = {}) {
  const key = token();
  if (!key) throw new Error("NETLIFY_TOKEN is not set");
  const res = await fetch("https://api.netlify.com/api/v1" + path, {
    ...opts,
    headers: { authorization: "Bearer " + key, ...(opts.headers || {}) },
  });
  return res;
}

async function flagMap(store) {
  const out = {};
  const { blobs } = await store.list();
  for (const b of blobs) out[String(b.key)] = true;
  return out;
}

async function publishedMap() {
  const out = {};
  const store = STANDS();
  const { blobs } = await store.list();
  for (const b of blobs) {
    const row = await store.get(b.key, { type: "json" });
    if (row && String(row.name || "").trim()) out[String(b.key)] = true;
  }
  return out;
}

async function deleteSubmission(id) {
  const res = await netlify("/submissions/" + encodeURIComponent(id), { method: "DELETE" });
  return res.ok || res.status === 404;
}

async function wipeTests(subs) {
  const ids = (subs || []).filter(isRestoreTest).map((s) => String(s.id));
  for (const id of ids) {
    await deleteSubmission(id);
    await HANDLED().delete(id);
  }
  return ids.length;
}

function formBody(fields) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return body;
}

async function postForm(fields) {
  const res = await fetch("https://farmstand.tv/", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "user-agent": "FarmhouseInboxRestore/1.0",
    },
    body: formBody(fields).toString(),
  });
  return res.status;
}

async function waitFor(pred, tries = 6) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await allSubmissions();
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}

async function runTestItem() {
  const before = await allSubmissions();
  await wipeTests(before);
  const status = await postForm({
    "form-name": "farmstand",
    "bot-field": "",
    "submission-type": "new",
    "owner-first": "Test",
    "owner-last": "Restore",
    "stand-name": "ZZZ Inbox Restore Test",
    sells: "Test item, delete me",
    email: TEST_EMAIL,
    phone: "0000000000",
    "address-1": "1 Test Road",
    city: "Ramona",
    state: "CA",
    zip: "92065",
  });
  const found = await waitFor((subs) => (subs || []).some(isRestoreTest));
  const row = (found || []).find(isRestoreTest);
  if (!row) return { testItem: "not-in-inbox", postStatus: status };
  const id = String(row.id);
  await HANDLED().set(id, new Date().toISOString());
  const dismissed = Boolean(await HANDLED().get(id));
  await HANDLED().delete(id);
  const back = !(await HANDLED().get(id));
  const stillThere = (await allSubmissions()).some((s) => String(s.id) === id);
  const removed = await deleteSubmission(id);
  await HANDLED().delete(id);
  const gone = !(await allSubmissions()).some(isRestoreTest);
  return {
    testItem: gone ? "removed" : "still-present",
    dismissed,
    restoredToInbox: back && stillThere,
    removed,
    postStatus: status,
  };
}

async function restorePets() {
  let subs = await allSubmissions();
  let plan = littleFarmPetsPlan(subs, await flagMap(HANDLED()), await publishedMap());
  let created = false;
  let postStatus = null;
  if (!plan.found) {
    postStatus = await postForm({
      "form-name": "farmstand",
      "bot-field": "",
      "submission-type": "new",
      "owner-first": "Chandra",
      "owner-last": "Wohlgemuth",
      "stand-name": "Little Farm Pets",
      sells: "Goat Milk Soaps",
      email: PETS_EMAIL,
      phone: "8589524350",
      "address-1": "18453",
      "address-2": "Chablis Rd",
      city: "Ramona",
      state: "CA",
      zip: "92065",
      url: "www.littlefarmpets.com",
      instagram: "https://www.instagram.com/littlefarm_pets",
    });
    subs = await waitFor((rows) => (rows || []).some(isLittleFarmPets));
    plan = littleFarmPetsPlan(subs, await flagMap(HANDLED()), await publishedMap());
    created = plan.found > 0;
  }
  for (const id of plan.restore) await HANDLED().delete(id);
  const handled = await flagMap(HANDLED());
  const approved = await publishedMap();
  const after = littleFarmPetsPlan(await allSubmissions(), handled, approved);
  let state = "missing";
  if (after.published.length && !after.pending.length && !after.restore.length) state = "on-map";
  else if (after.pending.length && !after.restore.length) state = created ? "recreated-pending" : "pending";
  else if (after.restore.length) state = "still-dismissed";
  return { littleFarmPets: state, postStatus, publishedIds: after.published.length };
}

async function onPublicMap() {
  const res = await fetch("https://farmhousegetawaysapp.netlify.app/.netlify/functions/stands");
  if (!res.ok) return null;
  const data = await res.json();
  return (data.stands || []).some((s) => String(s.name || "").trim().toLowerCase() === "little farm pets");
}

export default async (req) => {
  const url = new URL(req.url);
  if (url.searchParams.get("k") !== KEY) return json({ ok: false }, 404);

  const blobId = "restore-roundtrip-test";
  await HANDLED().set(blobId, new Date().toISOString());
  const marked = Boolean(await HANDLED().get(blobId));
  await HANDLED().delete(blobId);
  const cleared = !(await HANDLED().get(blobId));
  const standUntouched = !(await STANDS().get(blobId, { type: "json" }));

  let test = { testItem: "skipped" };
  if (url.searchParams.get("test") === "1") {
    try { test = await runTestItem(); }
    catch (err) { test = { testItem: "error", error: String(err && err.message || err) }; }
  } else {
    try {
      const n = await wipeTests(await allSubmissions());
      if (n) test = { testItem: "leftovers-removed", count: n };
    } catch (err) { test = { testItem: "cleanup-error", error: String(err && err.message || err) }; }
  }

  let pets;
  try { pets = await restorePets(); }
  catch (err) { pets = { littleFarmPets: "error", error: String(err && err.message || err) }; }

  let publishedOnMap = null;
  try { publishedOnMap = await onPublicMap(); }
  catch { publishedOnMap = null; }

  return json({
    ok: pets.littleFarmPets === "pending" || pets.littleFarmPets === "recreated-pending",
    blobRoundTrip: marked && cleared && standUntouched,
    ...test,
    ...pets,
    publishedOnMap,
  });
};
