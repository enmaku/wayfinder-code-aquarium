import assert from "node:assert/strict";
import { test } from "node:test";
import { confineToFrame, TANK_PAD, type TankBox, type TankFrame, type TankNode } from "../src/aquarium-tank";

/** A 1000x600 view at zoom 1, origin top-left. */
const frame: TankFrame = { l: 0, t: 0, r: 1000, b: 600, k: 1 };
const dot: TankBox = { l: -10, r: 10, t: -10, b: 10 };
const n = (x: number, y: number, vx = 0, vy = 0): TankNode => ({ x, y, vx, vy });

test("a node inside the view is left alone", () => {
  const a = n(500, 300, 2, -1);
  assert.equal(confineToFrame([a], frame, () => dot), 0);
  assert.deepEqual([a.x, a.y, a.vx, a.vy], [500, 300, 2, -1]);
});

test("a node past any edge is put back inside, whole: its extent, not just its centre", () => {
  const left = n(-50, 300);
  const right = n(1200, 300);
  const top = n(500, -9);
  const bottom = n(500, 900);
  assert.equal(confineToFrame([left, right, top, bottom], frame, () => dot), 4);
  assert.equal(left.x, 10 + TANK_PAD);
  assert.equal(right.x, 1000 - 10 - TANK_PAD);
  assert.equal(top.y, 10 + TANK_PAD);
  assert.equal(bottom.y, 600 - 10 - TANK_PAD);
});

test("a wide label keeps the whole label on screen", () => {
  const ticket: TankBox = { l: -8, r: 60, t: -8, b: 8 }; // dot plus a label to the right
  const a = n(990, 300);
  confineToFrame([a], frame, () => ticket);
  assert.equal(a.x, 1000 - 60 - TANK_PAD);
});

test("hitting a wall removes the outward speed only, so a node slides along it", () => {
  const a = n(1100, 300, 5, 3);
  confineToFrame([a], frame, () => dot);
  assert.equal(a.vx, 0, "no more going out");
  assert.equal(a.vy, 3, "still sliding along the wall");
  const back = n(-30, 300, 4, 0); // moving back inward keeps its speed
  confineToFrame([back], frame, () => dot);
  assert.equal(back.vx, 4);
});

test("pinned nodes are held inside the view too", () => {
  const a: TankNode = { x: 1100, y: 100, vx: 0, vy: 0, fx: 1100, fy: 100 };
  confineToFrame([a], frame, () => dot);
  assert.equal(a.fx, 1000 - 10 - TANK_PAD);
  assert.equal(a.fy, 100);
});

test("the margin is the same on screen at any zoom", () => {
  for (const k of [0.5, 2]) {
    const a = n(-999, 300 / k);
    confineToFrame([a], { l: 0, t: 0, r: 1000 / k, b: 600 / k, k }, () => ({ l: 0, r: 0, t: 0, b: 0 }));
    assert.ok(Math.abs((a.x ?? 0) * k - TANK_PAD) < 1e-9);
  }
});

test("a view too small for a node centres it instead of flipping it between walls", () => {
  const a = n(5, 5);
  confineToFrame([a], { l: 0, t: 0, r: 20, b: 20, k: 1 }, () => ({ l: -30, r: 30, t: -30, b: 30 }));
  assert.equal(a.x, 10);
  assert.equal(a.y, 10);
});

test("zooming in carries nodes on the wall's side along with it", () => {
  const a = n(900, 300);
  confineToFrame([a], { l: 0, t: 0, r: 500, b: 300, k: 2 }, () => dot);
  assert.ok((a.x ?? 0) <= 500, "pulled into the smaller view");
});
