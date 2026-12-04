import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { syncProfessionalExercises } from "../../scripts/sync-professional-exercises.mjs";

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

test("built selfhost supports professional intake through local sync without affecting math", { timeout: 60_000 }, async (t) => {
  const root = path.resolve(import.meta.dirname, "../..");
  assert.ok(fs.existsSync(path.join(root, "dist", "server", "index.js")), "build:selfhost must be run before this integration test");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "professional-selfhost-"));
  t.diagnostic(`测试产生的临时文件保留在 ${tempDir}`);
  const syncRoot = path.join(tempDir, "sync-target");
  fs.mkdirSync(syncRoot);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const token = "synthetic-professional-sync-token";
  const email = "integration@example.test";
  const child = spawn(process.execPath, ["scripts/start-selfhost.mjs"], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: tempDir,
      TMP: tempDir,
      HOST: "127.0.0.1",
      PORT: String(port),
      REVIEW_DB_PATH: path.join(tempDir, "review.db"),
      PROFESSIONAL_EXERCISE_DB_PATH: path.join(tempDir, "professional.db"),
      PROFESSIONAL_SYNC_TOKEN: token,
      PROFESSIONAL_SYNC_OWNER: email,
      SELFHOST_FORM_AUTH: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output = (output + chunk.toString()).slice(-5000); });
  child.stderr.on("data", (chunk) => { output = (output + chunk.toString()).slice(-5000); });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await Promise.race([exited, delay(3000)]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await Promise.race([exited, delay(3000)]);
    }
  });

  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`selfhost exited: ${output}`);
    try { const r = await fetch(`${base}/`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch { /* retry until startup deadline */ }
    await delay(250);
  }
  assert.ok(ready, `selfhost did not start: ${output}`);

  const userHeaders = { "oai-authenticated-user-email": email };
  const otherHeaders = { "oai-authenticated-user-email": "other@example.test" };
  const api = `${base}/api/professional-exercises`;
  const sync = `${api}/sync`;
  const before = await fetch(`${base}/api/review-progress`, { headers: userHeaders });
  assert.equal(before.status, 200);
  const mathBefore = await before.json();
  const draft = { requestId: "b78247a2-608e-4d5f-804c-123456789012", course: "燃烧学", chapter: "第一章", title: "计算题", question: "求 $x^2$", solution: "计算 $2x$", answer: "$4$", pitfalls: "符号" };
  const post = (origin) => fetch(api, { method: "POST", headers: { ...userHeaders, origin, "content-type": "application/json" }, body: JSON.stringify(draft) });
  assert.equal((await fetch(api)).status, 401);
  assert.equal((await post("https://cross-site.example")).status, 403);
  assert.equal((await post(base)).status, 201);
  assert.equal((await post(base)).status, 200);
  let view = await (await fetch(api, { headers: userHeaders })).json();
  assert.equal(view.items.length, 0);
  assert.equal(view.pending.length, 1);
  assert.deepEqual(await (await fetch(api, { headers: otherHeaders })).json(), { items: [], pending: [] });
  assert.equal((await fetch(sync, { headers: userHeaders })).status, 401);
  assert.equal((await fetch(sync, { headers: { authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await fetch(sync, { headers: { authorization: `Bearer ${token}` } })).status, 200);
  const outcome = await syncProfessionalExercises({ baseUrl: base, token, root: syncRoot });
  assert.deepEqual(outcome.failed, []);
  assert.deepEqual(outcome.synced, [draft.requestId]);
  const fileNames = fs.readdirSync(syncRoot);
  assert.equal(fileNames.length, 1);
  assert.match(fs.readFileSync(path.join(syncRoot, fileNames[0]), "utf8"), /求 \$x\^2\$/);
  view = await (await fetch(api, { headers: userHeaders })).json();
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].question, draft.question);
  assert.equal(view.pending.length, 0);
  assert.equal((await post(base)).status, 200);
  assert.deepEqual(await syncProfessionalExercises({ baseUrl: base, token, root: syncRoot }), { synced: [], failed: [] });
  assert.equal(fs.readdirSync(syncRoot).length, 1);
  const after = await fetch(`${base}/api/review-progress`, { headers: userHeaders });
  assert.equal(after.status, 200);
  assert.deepEqual(await after.json(), mathBefore);
});
