/**
 * List order for the farmstand map.
 *
 * Mini Barn Market is always #1 and The Lodge is always #2. Any other stand
 * marked `ours` comes next, A–Z, and every remaining stand follows A–Z.
 *
 * The old comparator returned -1 as soon as `a.ours` was set, even when `b`
 * was ours too. compare(a, b) and compare(b, a) were then both -1, so the
 * two stands had no defined order and which one landed first depended on
 * the engine's sort. These two names are pinned so the order is a property
 * of the stand, not of the order the records arrived in.
 *
 * js/map.js sorts again in the browser (a published sheet, or the static
 * file when the function is down). Keep that copy on the same two names.
 */

const PINNED = ["mini barn market", "the lodge"];

function standName(stand) {
  return String(stand?.name || "").trim().toLowerCase();
}

/** 0 Mini Barn Market, 1 The Lodge, 2 any other ours, 3 everyone else. */
export function standRank(stand) {
  const pin = PINNED.indexOf(standName(stand));
  if (pin !== -1) return pin;
  if (stand?.ours) return PINNED.length;
  return PINNED.length + 1;
}

export function compareStands(a, b) {
  const byRank = standRank(a) - standRank(b);
  if (byRank) return byRank;
  return standName(a).localeCompare(standName(b));
}
