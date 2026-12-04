import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syncProfessionalExercises, watchProfessionalExercises, writeProfessionalItem } from '../scripts/sync-professional-exercises.mjs';

const id = '1e21c104-56b3-4dd3-a415-6577b8e86f05';
const makeItem = (markdown = '# 题目\n\n公式 $x^2$\n') => ({
  id, date: '2026-12-03', markdown,
  contentHash: createHash('sha256').update(markdown).digest('hex'),
});
const makeRoot = () => mkdtemp(path.join(os.tmpdir(), 'professional-sync-'));

test('writes verified UTF-8 content and treats repeated delivery as idempotent', async () => {
  const root = await makeRoot();
  const item = makeItem();
  assert.equal((await writeProfessionalItem(root, item)).created, true);
  assert.equal(await readFile(path.join(root, `${item.date}-${id}.md`), 'utf8'), item.markdown);
  assert.equal((await writeProfessionalItem(root, item)).created, false);
});

test('rejects traversal, invalid dates and mismatched hashes', async () => {
  const root = await makeRoot();
  for (const item of [
    { ...makeItem(), id: '../escape' },
    { ...makeItem(), date: '2026-02-30' },
    { ...makeItem(), contentHash: '0'.repeat(64) },
  ]) await assert.rejects(writeProfessionalItem(root, item));
});

test('existing conflicting file is never overwritten', async () => {
  const root = await makeRoot();
  const item = makeItem();
  const target = path.join(root, `${item.date}-${id}.md`);
  await writeFile(target, '原有文件', 'utf8');
  await assert.rejects(writeProfessionalItem(root, item), /冲突/);
  assert.equal(await readFile(target, 'utf8'), '原有文件');
});

test('interrupted staging leaves no final file and retry succeeds', async (t) => {
  const root = await makeRoot();
  const item = makeItem();
  const originalOpen = fs.open.bind(fs);
  const mocked = t.mock.method(fs, 'open', async (...args) => {
    const handle = await originalOpen(...args);
    const originalWrite = handle.writeFile.bind(handle);
    handle.writeFile = async () => { await originalWrite('partial'); throw new Error('interrupted write'); };
    return handle;
  });
  await assert.rejects(writeProfessionalItem(root, item), /interrupted write/);
  mocked.mock.restore();
  assert.deepEqual(await readdir(root), []);
  assert.equal((await writeProfessionalItem(root, item)).created, true);
  assert.equal(await readFile(path.join(root, `${item.date}-${id}.md`), 'utf8'), item.markdown);
});

test('concurrent identical and conflicting writes never overwrite', async () => {
  const root = await makeRoot();
  const item = makeItem();
  const identical = await Promise.all([writeProfessionalItem(root, item), writeProfessionalItem(root, item)]);
  assert.equal(identical.filter((result) => result.created).length, 1);
  assert.equal(identical.filter((result) => !result.created).length, 1);
  const otherRoot = await makeRoot();
  const alternate = makeItem('different content');
  const competing = await Promise.allSettled([writeProfessionalItem(otherRoot, item), writeProfessionalItem(otherRoot, alternate)]);
  assert.equal(competing.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(competing.filter((result) => result.status === 'rejected').length, 1);
  const persisted = await readFile(path.join(otherRoot, `${item.date}-${id}.md`), 'utf8');
  assert.ok([item.markdown, alternate.markdown].includes(persisted));
  assert.deepEqual((await readdir(otherRoot)).filter((name) => name.endsWith('.tmp')), []);
});

test('existing symlink is not followed', async (t) => {
  const root = await makeRoot();
  const item = makeItem();
  const outside = path.join(await makeRoot(), 'outside.md');
  await writeFile(outside, item.markdown);
  try { await symlink(outside, path.join(root, `${item.date}-${id}.md`)); }
  catch (error) { if (error.code === 'EPERM') return t.skip('symlink permission unavailable'); throw error; }
  await assert.rejects(writeProfessionalItem(root, item), /普通文件/);
});

test('acknowledges only after readback and retries safely after lost acknowledgement', async () => {
  const root = await makeRoot();
  const item = makeItem();
  let fail = true;
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push({ url, options });
    if (!options.method) return { ok: true, json: async () => ({ items: [item] }) };
    assert.equal(await readFile(path.join(root, `${item.date}-${id}.md`), 'utf8'), item.markdown);
    if (fail) { fail = false; throw new Error('network'); }
    return { ok: true };
  };
  const options = { baseUrl: 'https://example.test', token: 'test-token', root, fetcher };
  const first = await syncProfessionalExercises(options);
  assert.equal(first.failed.length, 1);
  const second = await syncProfessionalExercises(options);
  assert.deepEqual(second.synced, [id]);
  assert.deepEqual(JSON.parse(requests.at(-1).options.body), { id, contentHash: item.contentHash });
  assert.equal(requests.at(-1).options.redirect, 'error');
});

test('reports only a safe conflict code without acknowledging or leaking paths and content', async () => {
  const root = await makeRoot();
  const item = makeItem();
  await writeFile(path.join(root, `${item.date}-${id}.md`), 'already here');
  const posts = [];
  const result = await syncProfessionalExercises({ baseUrl: 'https://example.test', token: 'test', root,
    fetcher: async (_, options) => { if (options.method) posts.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ items: [item] }) }; } });
  assert.equal(result.failed.length, 1);
  assert.deepEqual(posts, [{ id, contentHash: item.contentHash, errorCode: 'target_conflict' }]);
});

test('reports local write failure and retries after report network failure', async () => {
  const root = path.join(await makeRoot(), 'missing-directory');
  const item = makeItem();
  const posts = [];
  const options = { baseUrl: 'https://example.test', token: 'test', root,
    fetcher: async (_, request) => {
      if (request.method) { posts.push(JSON.parse(request.body)); throw new Error('network'); }
      return { ok: true, json: async () => ({ items: [item] }) };
    },
  };
  for (let i = 0; i < 2; i++) {
    const result = await syncProfessionalExercises(options);
    assert.deepEqual(result.failed, [{ id, error: 'write_failed' }]);
  }
  assert.deepEqual(posts, [
    { id, contentHash: item.contentHash, errorCode: 'write_failed' },
    { id, contentHash: item.contentHash, errorCode: 'write_failed' },
  ]);
});

test('invalid item or hash is never reported or acknowledged', async () => {
  const root = await makeRoot();
  let posts = 0;
  const invalid = [{ ...makeItem(), id: '../bad' }, { ...makeItem(), contentHash: '0'.repeat(64) }];
  const result = await syncProfessionalExercises({ baseUrl: 'https://example.test', token: 'test', root,
    fetcher: async (_, request) => {
      if (request.method) posts++;
      return { ok: true, json: async () => ({ items: invalid }) };
    },
  });
  assert.equal(result.failed.length, 2);
  assert.equal(posts, 0);
});

test('requires HTTPS except loopback and prevents redirecting credentials', async () => {
  const root = await makeRoot();
  for (const baseUrl of ['http://example.test', 'https://user:password@example.test', 'https://example.test/?secret=x']) {
    await assert.rejects(syncProfessionalExercises({ baseUrl, token: 'test', root }));
  }
  const result = await syncProfessionalExercises({ baseUrl: 'http://127.0.0.1:3100', token: 'test', root,
    fetcher: async (_, options) => { assert.equal(options.redirect, 'error'); return { ok: true, json: async () => ({ items: [] }) }; } });
  assert.deepEqual(result, { synced: [], failed: [] });
});

test('watch retries after an offline failure without overlapping and stops on abort', async () => {
  const controller = new AbortController();
  let attempts = 0;
  let active = 0;
  const reports = [];
  await watchProfessionalExercises({ signal: controller.signal, intervalMs: 1, onResult: (result) => reports.push(result),
    sync: async () => {
      active++;
      assert.equal(active, 1);
      attempts++;
      await Promise.resolve();
      active--;
      if (attempts === 1) throw new Error('offline');
      controller.abort();
      return { synced: [id], failed: [] };
    },
    wait: async () => {},
  });
  assert.equal(attempts, 2);
  assert.equal(reports[0].failed.length, 1);
  assert.deepEqual(reports[1].synced, [id]);
});
