import { createHash, randomUUID } from "node:crypto";

const REQUIRED = ["course", "chapter", "title", "question", "solution", "answer"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateExercise(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("exercise must be an object");
  const result = {};
  for (const field of [...REQUIRED, "pitfalls"]) {
    const value = input[field] ?? (field === "pitfalls" ? "" : undefined);
    if (typeof value !== "string") throw new TypeError(`${field} must be a string`);
    const normalized = value.trim();
    if (REQUIRED.includes(field) && !normalized) throw new Error(`${field} is required`);
    if (normalized.length > (["course", "chapter", "title"].includes(field) ? 200 : 20000)) throw new Error(`${field} is too long`);
    result[field] = normalized;
  }
  return result;
}

export function validateIdentity(id, date) {
  if (typeof id !== "string" || !UUID.test(id)) throw new Error("invalid exercise ID");
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("invalid exercise date");
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error("invalid exercise date");
  return { id: id.toLowerCase(), date };
}

export function exerciseFilename(id, date) {
  const identity = validateIdentity(id, date);
  return `${identity.date}-${identity.id}.md`;
}

export function renderExerciseMarkdown(input) {
  const e = validateExercise(input);
  return `# ${e.title.replace(/[\r\n]+/g, " ")}\n\n**课程**：${e.course.replace(/[\r\n]+/g, " ")}\n\n**章节**：${e.chapter.replace(/[\r\n]+/g, " ")}\n\n## 题目\n\n${e.question}\n\n## 解题过程\n\n${e.solution}\n\n## 答案\n\n${e.answer}\n\n${e.pitfalls ? `## 易错点\n\n${e.pitfalls}\n\n` : ""}`;
}

export function prepareExercise(input, { id = randomUUID(), date } = {}) {
  const identity = validateIdentity(id, date);
  const fields = validateExercise(input);
  const content = renderExerciseMarkdown(fields);
  const contentHash = createHash("sha256").update(content, "utf8").digest("hex");
  return { ...identity, ...fields, filename: exerciseFilename(identity.id, date), content, contentHash };
}
