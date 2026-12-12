// Lives under _lib on purpose. A file in netlify/functions/ is a function.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { mock } from "node:test";
import test from "node:test";
import { compareStands } from "./stand-order.mjs";

// stands.mjs imports data/stands.json. Node requires an import attribute for
// JSON; Netlify's bundler inlines the same import without one. This hook
// lets the test load the real function unchanged.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".json")) {
      return {
        format: "json",
        source: readFileSync(new URL(url), "utf8"),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

const stores = new Map();

mock.module("@netlify/blobs", {
  namedExports: {
    getStore(arg) {
      const name = typeof arg === "string" ? arg : arg && arg.name;
      if (!stores.has(name)) stores.set(name, new Map());
      const map = stores.get(name);
      return {
        async get(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
        async setJSON(key, val) { map.set(String(key), val); },
        async list() { return { blobs: [...map.keys()].map((key) => ({ key })) }; },
      };
    },
  },
});

const { default: standsFn } = await import("../stands.mjs");

const standsJson = JSON.parse(
  readFileSync(new URL("../../../data/stands.json", import.meta.url), "utf8")
);

function namesOf(list) {
  return list.map((s) => s.name);
}

test("Mini Barn Market is #1 and The Lodge is #2, whatever order they arrived in", () => {
  const sample = [
    { name: "The Lodge", ours: true },
    { name: "Zebra Ours", ours: true },
    { name: "apple ours", ours: true },
    { name: "Mini Barn Market", ours: true },
    { name: "mango stand" },
    { name: "Apple Stand" },
  ];
  const expected = [
    "Mini Barn Market",
    "The Lodge",
    "apple ours",
    "Zebra Ours",
    "Apple Stand",
    "mango stand",
  ];

  const orders = [
    sample,
    [...sample].reverse(),
    [sample[3], sample[5], sample[0], sample[2], sample[4], sample[1]],
    [sample[4], sample[5], sample[2], sample[1], sample[0], sample[3]],
  ];
  for (const order of orders) {
    assert.deepEqual(namesOf(order.slice().sort(compareStands)), expected);
  }

  const mbm = { name: "MINI BARN MARKET", ours: true };
  const lodge = { name: " the lodge " };
  assert.ok(compareStands(mbm, lodge) < 0);
  assert.equal(compareStands(mbm, lodge), -compareStands(lodge, mbm));
  // A third stand we run stays after the pinned pair, ahead of everyone else.
  const other = { name: "Alpha Farm", ours: true };
  assert.ok(compareStands(lodge, other) < 0);
  assert.ok(compareStands(other, { name: "Zoo Stand" }) < 0);
});

test("The Lodge matches the Mini Barn Market record shape", () => {
  const mbm = standsJson.stands.find((s) => s.name === "Mini Barn Market");
  const lodge = standsJson.stands.find((s) => s.name === "The Lodge");
  assert.ok(mbm);
  assert.ok(lodge);
  assert.equal(lodge.address, "17753 Dos Picos Park Rd, Ramona, CA 92065");
  assert.equal(lodge.lat, 32.999286);
  assert.equal(lodge.lng, -116.947258);
  assert.ok(lodge.lat > 32 && lodge.lat < 34.5);
  assert.ok(lodge.lng > -118.5 && lodge.lng < -115.5);
  assert.equal(lodge.phone, "760-232-6999");
  assert.equal(lodge.phone, mbm.phone);
  assert.equal(lodge.url, "https://thelodgefarmstand.com");
  assert.deepEqual(lodge.tags, ["produce"]);
  assert.equal(lodge.ours, true);
  assert.equal(Object.hasOwn(lodge, "hours"), false);
  assert.equal(lodge.instagram, undefined);
  assert.equal(lodge.facebook, undefined);
  assert.equal(lodge.email, undefined);
  assert.equal(lodge.sells, undefined);

  const sorted = standsJson.stands.slice().sort(compareStands);
  assert.equal(sorted[0].name, "Mini Barn Market");
  assert.equal(sorted[1].name, "The Lodge");
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(compareStands(sorted[i - 1], sorted[i]) <= 0, sorted[i].name);
  }
  const rest = sorted.slice(2);
  assert.ok(rest.every((s) => !s.ours));
  const alpha = rest.map((s) => s.name.toLowerCase());
  assert.deepEqual(alpha, alpha.slice().sort((a, b) => a.localeCompare(b)));
});

test("the browser list pins the same two names as the endpoint", () => {
  const server = readFileSync(new URL("./stand-order.mjs", import.meta.url), "utf8");
  const client = readFileSync(new URL("../../../js/map.js", import.meta.url), "utf8");
  const grab = (src) => {
    const m = src.match(/PINNED(?:_STANDS)? = \[([^\]]+)\]/);
    assert.ok(m, "pinned name list missing");
    return m[1];
  };
  assert.equal(grab(server), grab(client));
});

test("the stands endpoint returns Mini Barn Market then The Lodge, then A–Z", async () => {
  stores.clear();
  const first = await (await standsFn()).json();
  assert.equal(first.stands[0].name, "Mini Barn Market");
  assert.equal(first.stands[1].name, "The Lodge");
  assert.equal(first.stands[1].phone, "760-232-6999");
  assert.equal(first.stands[1].url, "https://thelodgefarmstand.com");
  assert.equal(first.stands[1].ours, true);
  assert.deepEqual(first.stands[1].tags, ["produce"]);
  assert.equal(first.stands[1].hours, undefined);
  assert.equal(first.stands[1].email, undefined);
  assert.equal(first._approved, 0);

  const names = namesOf(first.stands);
  const alpha = names.slice(2).map((n) => n.toLowerCase());
  assert.deepEqual(alpha, alpha.slice().sort((a, b) => a.localeCompare(b)));

  stores.set("stands-overlay", new Map([
    ["apple", {
      name: "Apple Orchard",
      ours: true,
      approvedAt: "2026-02-01T00:00:00.000Z",
      address: "1 Apple Rd, Ramona, CA 92065",
    }],
    ["aaa", {
      name: "Aaa Creek",
      approvedAt: "2026-03-01T00:00:00.000Z",
      address: "2 Creek Rd, Ramona, CA 92065",
    }],
  ]));

  const second = await (await standsFn()).json();
  assert.deepEqual(namesOf(second.stands).slice(0, 4), [
    "Mini Barn Market",
    "The Lodge",
    "Apple Orchard",
    "Aaa Creek",
  ]);
  assert.equal(second._approved, 2);
  const tail = namesOf(second.stands).slice(3);
  const tailAlpha = tail.map((n) => n.toLowerCase());
  assert.deepEqual(tailAlpha, tailAlpha.slice().sort((a, b) => a.localeCompare(b)));
});
