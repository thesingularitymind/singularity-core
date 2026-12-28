import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { ensureLivingCanvas, livingCanvasSnapshot, livingCanvasPng, paintLivingCanvas } from "../src/living-canvas.js";

test("living canvas seeds from Day 0 and records paints", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "living-canvas-"));
  const st = await ensureLivingCanvas(dir);
  assert.equal(st.editCount, 0);
  const snap0 = await livingCanvasSnapshot(dir);
  assert.equal(snap0.ok, true);
  assert.equal(snap0.width, 256);
  const meta0 = await sharp(await livingCanvasPng(dir)).metadata();
  assert.equal(meta0.width, 256);
  assert.equal(meta0.height, 256);

  const res = await paintLivingCanvas(dir, {
    ops: [
      { type: "rect", x: 10, y: 10, w: 20, h: 20, color: "#FF8A2B" },
      { type: "pixel", x: 0, y: 0, color: "#FFFFFF" },
      { type: "line", x1: 0, y1: 255, x2: 255, y2: 0, color: "#000000", thickness: 2 },
      { type: "circle", cx: 128, cy: 128, r: 12, color: "#33AAFF", fill: true },
    ],
    note: "A small orange square and a blue circle",
  });
  assert.equal(res.ok, true);
  assert.equal(res.editCount, 1);
  assert.ok(existsSync(path.join(dir, "living-canvas", "frames", "edit-001.png")));
  const snap = await livingCanvasSnapshot(dir);
  assert.equal(snap.editCount, 1);
  assert.equal(snap.latestNote, "A small orange square and a blue circle");
  assert.equal(snap.history.length, 2);
  const { data } = await sharp(readFileSync(path.join(dir, "living-canvas", "current.png"))).raw().toBuffer({ resolveWithObject: true });
  const at = (x, y) => { const i = (y * 256 + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  assert.deepEqual(at(15, 15), [255, 138, 43]);
  assert.deepEqual(at(0, 0), [255, 255, 255]);
  assert.deepEqual(at(128, 128), [51, 170, 255]);

  const bad = await paintLivingCanvas(dir, { ops: [{ type: "blob", color: "red" }] });
  assert.equal(bad.ok, false);
  assert.equal((await livingCanvasSnapshot(dir)).editCount, 1);
});
