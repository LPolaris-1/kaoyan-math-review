import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { pendingSubmission, clearPendingSubmission, PROFESSIONAL_SUBMISSION_KEY } from "../lib/professional-submission.mjs";

function memoryStorage() {
  const map = new Map();
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key) };
}

test("same submission reuses persisted UUID across reload without saving question text", async () => {
  const storage = memoryStorage();
  const input = { title: "示例", question: "私密题目 $x^2$" };
  const first = await pendingSubmission(storage, input, webcrypto);
  assert.equal(await pendingSubmission(storage, { ...input }, webcrypto), first);
  assert.doesNotMatch(storage.getItem(PROFESSIONAL_SUBMISSION_KEY), /私密题目|示例/);
  assert.notEqual(await pendingSubmission(storage, { ...input, title: "修改" }, webcrypto), first);
});

test("successful confirmation clears only matching request and unavailable storage fails closed", async () => {
  const storage = memoryStorage();
  const id = await pendingSubmission(storage, { title: "题" }, webcrypto);
  assert.equal(clearPendingSubmission(storage, "other"), true);
  assert.ok(storage.getItem(PROFESSIONAL_SUBMISSION_KEY));
  assert.equal(clearPendingSubmission(storage, id), true);
  assert.equal(storage.getItem(PROFESSIONAL_SUBMISSION_KEY), null);
  await assert.rejects(pendingSubmission({ getItem() { throw new Error("blocked"); } }, {}, webcrypto), /尚未发送/);
});
