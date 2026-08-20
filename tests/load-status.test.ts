import assert from "node:assert/strict";
import test from "node:test";
import { getActiveConversions, getLoadStatus, withTrackedConversion } from "../lib/load-status";

test("conversion tracking increments and always releases the lightweight load counter", async () => {
  let release: (() => void) | undefined;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const operation = withTrackedConversion(() => waiting);
  assert.equal(getActiveConversions(), 1);
  assert.equal(getLoadStatus().activeConversions, 1);
  release?.();
  await operation;
  assert.equal(getActiveConversions(), 0);
});

test("conversion tracking releases the counter after errors", async () => {
  await assert.rejects(withTrackedConversion(async () => { throw new Error("expected"); }));
  assert.equal(getActiveConversions(), 0);
});

test("conversion work is serialized to protect a small server", async () => {
  let releaseFirst: (() => void) | undefined;
  let markStarted: (() => void) | undefined;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const firstStarted = new Promise<void>((resolve) => { markStarted = resolve; });
  let secondStarted = false;
  const first = withTrackedConversion(async () => {
    markStarted?.();
    await firstGate;
  });
  await firstStarted;
  const second = withTrackedConversion(async () => {
    secondStarted = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(getActiveConversions(), 2);
  assert.equal(secondStarted, false);
  releaseFirst?.();
  await Promise.all([first, second]);
  assert.equal(secondStarted, true);
  assert.equal(getActiveConversions(), 0);
});
