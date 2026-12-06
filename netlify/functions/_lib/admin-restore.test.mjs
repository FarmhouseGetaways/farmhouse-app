// Lives under _lib on purpose. A file in netlify/functions/ is a function,
// and a test with top-level await would fail the site deploy.
import assert from "node:assert/strict";
import { mock } from "node:test";
import test from "node:test";

const stores = {
  "submissions-handled": new Map(),
  "stands-overlay": new Map(),
};

function storeName(arg) {
  return typeof arg === "string" ? arg : arg && arg.name;
}

mock.module("@netlify/blobs", {
  namedExports: {
    getStore(arg) {
      const name = storeName(arg);
      const map = stores[name] || new Map();
      stores[name] = map;
      return {
        async get(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
        async set(key, val) { map.set(String(key), val); },
        async setJSON(key, val) { map.set(String(key), val); },
        async delete(key) { map.delete(String(key)); },
        async list() { return { blobs: [...map.keys()].map((key) => ({ key })) }; },
      };
    },
  },
});

process.env.ADMIN_PASSWORD = "test-admin-key";
process.env.NETLIFY_TOKEN = "test-token";

const fetches = [];
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  fetches.push({ url: u, method: opts.method || "GET" });
  if (u.includes("/sites?") || u.endsWith("/sites?filter=all&per_page=100")) {
    return Response.json([{ id: "site-fstv", name: "farmstandtv" }]);
  }
  if (u.includes("/submissions")) {
    return Response.json([
      {
        id: "pets",
        form_name: "farmstand",
        created_at: "2026-12-05T20:54:28.000Z",
        data: {
          email: "chandra@littlefarmpets.com",
          "stand-name": "Little Farm Pets",
          phone: "8589524350",
          "owner-first": "Chandra",
          "owner-last": "Wohlgemuth",
          sells: "Goat Milk Soaps",
        },
      },
      {
        id: "fresh",
        form_name: "farmstand",
        created_at: "2026-12-06T12:00:00.000Z",
        data: { "stand-name": "Fresh Stand", email: "fresh@example.com" },
      },
      {
        id: "listed",
        form_name: "farmstand",
        created_at: "2026-11-01T12:00:00.000Z",
        data: { "stand-name": "Listed Stand", email: "listed@example.com", phone: "7605550100" },
      },
    ]);
  }
  throw new Error("unexpected fetch " + u);
};

const { restoreDecision, decorateSubmission } = await import("./admin.mjs");
const { isLittleFarmPets, littleFarmPetsPlan, isRestoreTest } = await import("../inbox-restore-once.mjs");
const { default: approve } = await import("../admin-approve.mjs");
const { default: submissions } = await import("../admin-submissions.mjs");

function post(body, key = "test-admin-key") {
  return approve(new Request("https://app.example/.netlify/functions/admin-approve", {
    method: "POST",
    headers: { "content-type": "application/json", "x-admin-key": key },
    body: JSON.stringify(body),
  }));
}

async function inbox() {
  const res = await submissions(new Request("https://app.example/.netlify/functions/admin-submissions", {
    headers: { "x-admin-key": "test-admin-key" },
  }));
  return res.json();
}

function row(list, id) {
  return list.submissions.find((s) => String(s.id) === id);
}

test("restore refuses a published stand and allows everything else", () => {
  assert.equal(restoreDecision(null).ok, true);
  assert.equal(restoreDecision({}).ok, true);
  assert.equal(restoreDecision({ name: "   " }).ok, true);
  const no = restoreDecision({ name: "Listed Stand", lat: 33, lng: -116 });
  assert.equal(no.ok, false);
  assert.equal(no.status, 409);
});

test("decorateSubmission tells dismissed apart from approved", () => {
  const dismissed = decorateSubmission({ id: "pets" }, { pets: true }, {});
  assert.equal(dismissed.handled, true);
  assert.equal(dismissed.approved, false);
  const approved = decorateSubmission({ id: "listed" }, { listed: true }, { listed: true });
  assert.equal(approved.handled, true);
  assert.equal(approved.approved, true);
  const waiting = decorateSubmission({ id: "fresh" }, {}, {});
  assert.equal(waiting.handled, false);
  assert.equal(waiting.approved, false);
});

test("Little Farm Pets is recognized without treating a published stand as dismissed", () => {
  const pets = { id: "pets", data: { email: "Chandra@LittleFarmPets.com", "stand-name": "Little Farm Pets" } };
  const byPhone = { id: "phone", data: { "stand-name": "Little Farm Pets", phone: "(858) 952-4350" } };
  const stranger = { id: "no", data: { "stand-name": "Little Farm Pets", phone: "7605550100", email: "other@example.com" } };
  assert.equal(isLittleFarmPets(pets), true);
  assert.equal(isLittleFarmPets(byPhone), true);
  assert.equal(isLittleFarmPets(stranger), false);
  assert.equal(isRestoreTest({ data: { email: "inbox-restore-test@example.com" } }), true);
  const plan = littleFarmPetsPlan(
    [pets, { id: "listed", data: { email: "chandra@littlefarmpets.com" } }, { id: "fresh", data: { email: "chandra@littlefarmpets.com" } }],
    { pets: true },
    { listed: true },
  );
  assert.deepEqual(plan.restore, ["pets"]);
  assert.deepEqual(plan.published, ["listed"]);
  assert.deepEqual(plan.pending, ["fresh"]);
  assert.equal(littleFarmPetsPlan([], {}, {}).found, 0);
});

test("dismiss, restore, and a refused restore of a published stand", async () => {
  stores["submissions-handled"].clear();
  stores["stands-overlay"].clear();
  fetches.length = 0;

  const denied = await post({ id: "pets", action: "restore" }, "nope");
  assert.equal(denied.status, 401);

  const dismissed = await post({ id: "pets", action: "dismiss" });
  assert.equal((await dismissed.json()).action, "dismiss");
  assert.equal(stores["submissions-handled"].has("pets"), true);
  assert.equal(stores["stands-overlay"].size, 0);
  assert.equal(fetches.some((f) => f.method === "DELETE"), false);

  let list = await inbox();
  assert.equal(list.ok, true);
  assert.equal(row(list, "pets").handled, true);
  assert.equal(row(list, "pets").approved, false);
  assert.equal(row(list, "pets").preview.name, "Little Farm Pets");
  assert.equal(row(list, "fresh").handled, false);
  assert.equal(list.submissions.some((s) => s.id === "pets"), true);

  const restored = await post({ id: "pets", action: "restore" });
  assert.deepEqual(await restored.json(), { ok: true, action: "restore" });
  assert.equal(stores["submissions-handled"].has("pets"), false);
  assert.equal(stores["stands-overlay"].size, 0);

  list = await inbox();
  assert.equal(row(list, "pets").handled, false);
  assert.equal(row(list, "pets").approved, false);
  assert.equal(row(list, "fresh").handled, false);

  const approved = await post({
    id: "listed",
    action: "approve",
    data: {
      "stand-name": "Listed Stand",
      "address-1": "1 Main St",
      city: "Ramona",
      state: "CA",
      zip: "92065",
      email: "listed@example.com",
      phone: "7605550100",
    },
    lat: 33.04,
    lng: -116.86,
  });
  const approvedBody = await approved.json();
  assert.equal(approvedBody.action, "approve");
  assert.equal(approvedBody.stand.name, "Listed Stand");
  const before = stores["stands-overlay"].get("listed");

  const refused = await post({ id: "listed", action: "restore", data: { "stand-name": "Listed Stand" } });
  assert.equal(refused.status, 409);
  assert.equal(stores["submissions-handled"].has("listed"), true);
  assert.deepEqual(stores["stands-overlay"].get("listed"), before);

  list = await inbox();
  assert.equal(row(list, "listed").handled, true);
  assert.equal(row(list, "listed").approved, true);
  assert.equal(row(list, "pets").handled, false);
  assert.equal(row(list, "pets").approved, false);
  assert.equal(fetches.some((f) => f.method === "DELETE"), false);
  assert.equal(fetches.some((f) => f.url.includes("nominatim")), false);
});
