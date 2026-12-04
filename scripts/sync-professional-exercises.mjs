import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hashPattern = /^[0-9a-f]{64}$/;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function digest(content) {
  return createHash('sha256').update(content).digest('hex');
}

function conflict(message) {
  const error = new Error(message);
  error.code = 'target_conflict';
  return error;
}

function validateItem(item) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !uuidPattern.test(item.id) ||
      !validDate(item.date) || typeof item.markdown !== 'string' ||
      typeof item.contentHash !== 'string' || !hashPattern.test(item.contentHash)) {
    throw new Error('同步条目格式无效');
  }
  if (digest(Buffer.from(item.markdown, 'utf8')) !== item.contentHash) throw new Error('同步内容哈希不匹配');
}

/** Persist an item in the explicitly configured directory without overwriting. */
export async function writeProfessionalItem(root, item) {
  validateItem(item);
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('同步目录必须是绝对路径');
  const rootStat = await fs.lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('同步目录必须是实际目录');
  const realRoot = await fs.realpath(root);
  const target = path.join(realRoot, `${item.date}-${item.id}.md`);
  const staging = path.join(realRoot, `.professional-sync-${randomUUID()}.tmp`);
  const bytes = Buffer.from(item.markdown, 'utf8');
  let file;
  let created = false;
  let ownsStaging = false;
  try {
    file = await fs.open(staging, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW || 0), 0o600);
    ownsStaging = true;
    await file.writeFile(bytes);
    await file.sync();
    await file.close();
    file = null;
    if (digest(await fs.readFile(staging)) !== item.contentHash) throw new Error('临时文件写入校验失败');
    try {
      // Hard-link creation is atomic and fails if target already exists.
      await fs.link(staging, target);
      created = true;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    const stat = await fs.lstat(target);
    if (!stat.isFile() || stat.isSymbolicLink()) throw conflict('目标不是普通文件');
    const persisted = await fs.readFile(target);
    if (digest(persisted) !== item.contentHash) throw conflict('目标文件内容冲突或写入校验失败');
    return { id: item.id, contentHash: item.contentHash, created };
  } finally {
    if (file) await file.close();
    if (ownsStaging) await fs.unlink(staging);
  }
}

function syncEndpoint(baseUrl) {
  let url;
  try { url = new URL(baseUrl); } catch { throw new Error('同步地址无效'); }
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('同步地址必须使用 HTTPS 或本机 HTTP');
  }
  return new URL('/api/professional-exercises/sync', url).toString();
}

/** Fetch once; acknowledge each item only after local readback succeeds. */
export async function syncProfessionalExercises({ baseUrl, token, root, signal, fetcher = fetch }) {
  const endpoint = syncEndpoint(baseUrl);
  if (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token)) throw new Error('同步凭据无效');
  const headers = { authorization: `Bearer ${token}` };
  let response;
  try { response = await fetcher(endpoint, { headers, redirect: 'error', signal }); }
  catch { throw new Error('获取待同步题目失败'); }
  if (!response.ok) throw new Error(`获取待同步题目失败（HTTP ${response.status}）`);
  let body;
  try { body = await response.json(); } catch { throw new Error('待同步响应无效'); }
  if (!body || !Array.isArray(body.items)) throw new Error('待同步响应格式无效');
  const result = { synced: [], failed: [] };
  for (const item of body.items) {
    try { validateItem(item); }
    catch (error) {
      result.failed.push({ id: null, error: error instanceof Error ? error.message : '同步失败' });
      continue;
    }
    let written;
    try {
      written = await writeProfessionalItem(root, item);
    } catch (error) {
      const errorCode = error?.code === 'target_conflict' ? 'target_conflict' : 'write_failed';
      try {
        await fetcher(endpoint, {
          method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ id: item.id, contentHash: item.contentHash, errorCode }), redirect: 'error', signal,
        });
      } catch { /* The pending item remains on the server and is retried later. */ }
      result.failed.push({ id: item.id, error: errorCode });
      continue;
    }
    try {
      let acknowledgement;
      try {
        acknowledgement = await fetcher(endpoint, {
          method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ id: written.id, contentHash: written.contentHash }), redirect: 'error', signal,
        });
      } catch { throw new Error('同步确认请求失败'); }
      if (!acknowledgement.ok) throw new Error(`同步确认失败（HTTP ${acknowledgement.status}）`);
      result.synced.push(written.id);
    } catch (error) {
      result.failed.push({ id: item.id,
        error: error instanceof Error ? error.message : '同步失败' });
    }
  }
  return result;
}

/** Run one sync at a time until stopped; failures are retried on the next interval. */
export async function watchProfessionalExercises({ signal, intervalMs = 60_000,
  sync = syncProfessionalExercises, wait = delay, onResult = () => {}, ...options }) {
  if (!Number.isFinite(intervalMs) || intervalMs < 1) throw new Error('同步间隔无效');
  while (!signal?.aborted) {
    try { onResult(await sync({ ...options, signal })); }
    catch { onResult({ synced: [], failed: [{ id: null, error: '同步失败，请检查配置与网络' }] }); }
    if (signal?.aborted) break;
    try { await wait(intervalMs, undefined, { signal }); }
    catch (error) { if (signal?.aborted) break; throw error; }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = { baseUrl: process.env.PROFESSIONAL_SYNC_URL, token: process.env.PROFESSIONAL_SYNC_TOKEN,
    root: process.env.PROFESSIONAL_SYNC_ROOT };
  const report = (result) => { console.log(`同步完成 ${result.synced.length} 条，失败 ${result.failed.length} 条`); };
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  const work = process.argv.includes('--watch')
    ? watchProfessionalExercises({ ...options, signal: controller.signal, onResult: report })
    : syncProfessionalExercises(options).then((result) => { report(result); if (result.failed.length) process.exitCode = 1; });
  work
    .catch(() => { console.error('同步失败，请检查配置与网络'); process.exitCode = 1; });
}
