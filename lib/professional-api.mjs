import { createHash, timingSafeEqual } from "node:crypto";
import { prepareExercise, validateExercise, validateIdentity } from "./professional-exercises.mjs";
import { shanghaiToday } from "./review-schedule.mjs";

const MAX_BODY_BYTES = 160_000;
const allowedFields = new Set(["course", "chapter", "title", "question", "solution", "answer", "pitfalls", "requestId"]);
const fields = ["course", "chapter", "title", "question", "solution", "answer", "pitfalls"];
const response = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("invalid body");
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) throw new Error("body too large");
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
}

function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("sec-fetch-site") === "cross-site") return false;
  try { return origin === new URL(request.url).origin; } catch { return false; }
}

function bearerValid(header, expected) {
  if (typeof expected !== "string" || !expected || typeof header !== "string") return false;
  const match = /^Bearer ([^\s]+)$/i.exec(header);
  if (!match) return false;
  const digest = (s) => createHash("sha256").update(s, "utf8").digest();
  return timingSafeEqual(digest(match[1]), digest(expected));
}

async function storeAt(path, openStore) {
  const open = openStore ?? (await import("./professional-store.mjs")).openProfessionalStore;
  return open(path);
}

/**
 * @param {Request} request
 * @param {{user?: {email: string} | null, dbPath?: string, openStore?: typeof import('./professional-store.mjs').openProfessionalStore, date?: string}} options
 */
export async function handleProfessionalUser(request, { user, dbPath, openStore, date = shanghaiToday() } = {}) {
  if (!user?.email || typeof user.email !== "string") return response({ error: "请先登录。" }, 401);
  if (!dbPath) return response({ error: "专业课题库暂不可用。" }, 503);
  if (request.method !== "GET" && request.method !== "POST") return response({ error: "不支持的请求。" }, 405);
  let exercise, normalized;
  if (request.method === "POST") {
    if (!sameOrigin(request)) return response({ error: "请求来源无效。" }, 403);
    try {
      const body = await readBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !allowedFields.has(key))) throw new Error("invalid fields");
      validateIdentity(body.requestId, date);
      normalized = validateExercise(body);
      exercise = prepareExercise(normalized, { id: body.requestId, date });
    } catch { return response({ error: "题目内容无效或过长。" }, 400); }
  }
  let store;
  try {
    store = await storeAt(dbPath, openStore);
    if (exercise) {
      const existing = store.get(user.email, exercise.id);
      if (existing) {
        if (fields.some((field) => existing[field] !== normalized[field])) return response({ error: "录入请求标识冲突。" }, 409);
        return response({ id: existing.id, title: existing.title, status: existing.status });
      }
      try {
        const item = store.create(user.email, exercise);
        return response({ id: item.id, title: item.title, status: item.status }, 201);
      } catch (error) {
        if (error?.message !== "exercise ID conflict") throw error;
        const concurrent = store.get(user.email, exercise.id);
        if (!concurrent || fields.some((field) => concurrent[field] !== normalized[field])) return response({ error: "录入请求标识冲突。" }, 409);
        return response({ id: concurrent.id, title: concurrent.title, status: concurrent.status });
      }
    }
    const items = store.listConfirmed(user.email).map((item) => ({
      id: item.id,
      date: item.date,
      course: item.course,
      chapter: item.chapter,
      title: item.title,
      question: item.question,
      solution: item.solution,
      answer: item.answer,
      pitfalls: item.pitfalls,
    }));
    const pending = store.listPending(user.email).map(({ id, title, lastErrorCode }) => {
      if (lastErrorCode === "target_conflict") return { id, title, status: "failed", error: "本地目标文件内容冲突，请检查后重试。" };
      if (lastErrorCode === "write_failed") return { id, title, status: "failed", error: "本地写入或校验失败，请检查同步程序。" };
      return { id, title, status: "pending" };
    });
    return response({ items, pending });
  } catch { return response({ error: "专业课题库暂不可用。" }, 503); }
  finally { store?.close(); }
}

/**
 * @param {Request} request
 * @param {{dbPath?: string, token?: string, owner?: string, openStore?: typeof import('./professional-store.mjs').openProfessionalStore}} options
 */
export async function handleProfessionalSync(request, { dbPath, token, owner, openStore } = {}) {
  if (!dbPath || typeof token !== "string" || !token || typeof owner !== "string" || !owner.trim()) return response({ error: "同步服务未配置。" }, 503);
  if (!bearerValid(request.headers.get("authorization"), token)) return response({ error: "未授权。" }, 401);
  if (request.method !== "GET" && request.method !== "POST") return response({ error: "不支持的请求。" }, 405);
  let acknowledgement;
  if (request.method === "POST") {
    try {
      acknowledgement = await readBody(request);
      if (!acknowledgement || typeof acknowledgement !== "object" || Array.isArray(acknowledgement) || typeof acknowledgement.id !== "string" || typeof acknowledgement.contentHash !== "string" || !/^[0-9a-f]{64}$/.test(acknowledgement.contentHash)) throw new Error("invalid confirmation");
      const keys = Object.keys(acknowledgement);
      if (keys.some((key) => !["id", "contentHash", "errorCode"].includes(key)) || (keys.length !== 2 && keys.length !== 3)) throw new Error("invalid confirmation");
      if (keys.length === 3 && !["target_conflict", "write_failed"].includes(acknowledgement.errorCode)) throw new Error("invalid failure report");
    } catch { return response({ error: "同步确认无效。" }, 400); }
  }
  let store;
  try {
    store = await storeAt(dbPath, openStore);
    if (acknowledgement) {
      try {
        if (acknowledgement.errorCode) store.reportFailure(owner, acknowledgement.id, acknowledgement.contentHash, acknowledgement.errorCode);
        else store.confirm(owner, acknowledgement.id, acknowledgement.contentHash);
      }
      catch { return response({ error: "同步确认失败。" }, 409); }
      return response({ ok: true });
    }
    const items = store.listPending(owner).map(({ id, date, content, contentHash }) => ({ id, date, markdown: content, contentHash }));
    return response({ items });
  } catch { return response({ error: "同步服务暂不可用。" }, 503); }
  finally { store?.close(); }
}
