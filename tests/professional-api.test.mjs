import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleProfessionalUser, handleProfessionalSync } from "../lib/professional-api.mjs";

const base = "https://site.example/api/professional-exercises";
const user = { email: "student@example.test" };
const other = { email: "other@example.test" };
const requestId = "8a12bcde-1234-4789-8123-0123456789ab";
const fields = { requestId, course: "燃烧学", chapter: "一", title: "求解", question: "$x$", solution: "$2x$", answer: "$2$" };
const request = (url, method = "GET", body, headers = {}) => new Request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test("user and sync routes enforce authentication, ownership, CSRF and idempotence", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "professional-api-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "exercise.db");
  const userOpts = { user, dbPath, date: "2026-12-03" };
  const syncOpts = { dbPath, owner: user.email, token: "synthetic-token" };
  const headers = { origin: "https://site.example", "content-type": "application/json" };
  assert.equal((await handleProfessionalUser(request(base), { dbPath })).status, 401);
  assert.equal((await handleProfessionalUser(request(base), { user })).status, 503);
  assert.equal((await handleProfessionalUser(request(base, "POST", fields, { ...headers, origin: "https://evil.example" }), userOpts)).status, 403);
  assert.equal((await handleProfessionalUser(request(base, "POST", fields, { ...headers, "sec-fetch-site": "cross-site" }), userOpts)).status, 403);
  const created = await handleProfessionalUser(request(base, "POST", fields, headers), userOpts);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("cache-control"), "no-store");
  assert.equal((await created.json()).status, "pending");
  assert.equal((await handleProfessionalUser(request(base, "POST", fields, headers), { ...userOpts, date: "2026-12-04" })).status, 200);
  assert.equal((await handleProfessionalUser(request(base, "POST", { ...fields, title: "不同" }, headers), userOpts)).status, 409);
  assert.equal((await handleProfessionalUser(request(base, "POST", { ...fields, owner: other.email }, headers), userOpts)).status, 400);
  let list = await (await handleProfessionalUser(request(base), userOpts)).json();
  assert.equal(list.items.length, 0);
  assert.deepEqual(list.pending, [{ id: requestId, title: "求解", status: "pending" }]);
  assert.deepEqual(await (await handleProfessionalUser(request(base), { ...userOpts, user: other })).json(), { items: [], pending: [] });
  const syncUrl = `${base}/sync`;
  assert.equal((await handleProfessionalSync(request(syncUrl), { dbPath })).status, 503);
  assert.equal((await handleProfessionalSync(request(syncUrl, "GET", undefined, { "oai-authenticated-user-email": user.email }), syncOpts)).status, 401);
  assert.equal((await handleProfessionalSync(request(syncUrl, "GET", undefined, { authorization: "Bearer wrong" }), syncOpts)).status, 401);
  const bearer = { authorization: "Bearer synthetic-token" };
  const pending = await (await handleProfessionalSync(request(syncUrl, "GET", undefined, bearer), syncOpts)).json();
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].id, requestId);
  assert.match(pending.items[0].markdown, /\$x\$/);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: "0".repeat(64) }, bearer), syncOpts)).status, 409);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: pending.items[0].contentHash, owner: other.email }, bearer), syncOpts)).status, 400);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: pending.items[0].contentHash, errorCode: "/sensitive/local/path" }, bearer), syncOpts)).status, 400);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: "0".repeat(64), errorCode: "write_failed" }, bearer), syncOpts)).status, 409);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: pending.items[0].contentHash, errorCode: "target_conflict" }, bearer), syncOpts)).status, 200);
  const failed = await (await handleProfessionalUser(request(base), userOpts)).json();
  assert.deepEqual(failed.pending, [{ id: requestId, title: "求解", status: "failed", error: "本地目标文件内容冲突，请检查后重试。" }]);
  assert.equal((await (await handleProfessionalSync(request(syncUrl, "GET", undefined, bearer), syncOpts)).json()).items.length, 1);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: pending.items[0].contentHash }, bearer), syncOpts)).status, 200);
  assert.equal((await handleProfessionalSync(request(syncUrl, "POST", { id: requestId, contentHash: pending.items[0].contentHash, errorCode: "write_failed" }, bearer), syncOpts)).status, 409);
  list = await (await handleProfessionalUser(request(base), userOpts)).json();
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, requestId);
  assert.equal(list.items[0].date, "2026-12-03");
  assert.deepEqual(Object.keys(list.items[0]).sort(), ["answer", "chapter", "course", "date", "id", "pitfalls", "question", "solution", "title"]);
  assert.equal(list.items[0].question, fields.question);
  assert.equal(list.items[0].solution, fields.solution);
  assert.equal(list.pending.length, 0);
  assert.deepEqual(await (await handleProfessionalUser(request(base), { ...userOpts, user: other })).json(), { items: [], pending: [] });
});

test("rejects malformed, oversized and client-supplied location or identity", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "professional-api-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opts = { user, dbPath: path.join(dir, "exercise.db"), date: "2026-12-03" };
  const headers = { origin: "https://site.example" };
  for (const body of [{ ...fields, date: "2000-01-01" }, { ...fields, path: "/tmp/other" }, { ...fields, requestId: "../x" }, { ...fields, question: "x".repeat(170000) }]) {
    assert.equal((await handleProfessionalUser(request(base, "POST", body, headers), opts)).status, 400);
  }
});
