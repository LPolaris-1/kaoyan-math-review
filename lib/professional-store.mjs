import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareExercise, validateIdentity } from "./professional-exercises.mjs";

const APPLICATION_ID = 0x50524558;

function owner(email) {
  if (typeof email !== "string" || !email.trim() || email.length > 320) throw new Error("invalid user email");
  return email.trim();
}

function asRecord(row) {
  if (!row) return null;
  return { ...JSON.parse(row.data), userEmail: row.user_email, status: row.status, createdAt: row.created_at, syncedAt: row.synced_at, lastErrorCode: row.last_error_code, lastAttemptAt: row.last_attempt_at };
}

export function openProfessionalStore(dbPath) {
  if (typeof dbPath !== "string" || !path.isAbsolute(dbPath)) throw new Error("absolute database path required");
  let created = false;
  try {
    const fd = fs.openSync(dbPath, "wx", 0o600);
    fs.closeSync(fd);
    created = true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (!created) {
    const check = new DatabaseSync(dbPath, { readOnly: true });
    try {
      if (Number(check.prepare("PRAGMA application_id").get().application_id) !== APPLICATION_ID) throw new Error("refusing unrelated database");
      const table = check.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='professional_exercises'").get();
      if (!table) throw new Error("professional database schema missing");
      const columns = check.prepare("PRAGMA table_info(professional_exercises)").all().map((column) => column.name);
      if (!["last_error_code", "last_attempt_at"].every((column) => columns.includes(column))) throw new Error("professional database schema upgrade required");
    } finally { check.close(); }
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
    if (created) db.exec(`BEGIN IMMEDIATE;
      PRAGMA application_id=${APPLICATION_ID};
      CREATE TABLE professional_exercises (
        user_email TEXT NOT NULL, id TEXT NOT NULL, date TEXT NOT NULL,
        content_hash TEXT NOT NULL, data TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','confirmed')),
        created_at TEXT NOT NULL, synced_at TEXT,
        last_error_code TEXT, last_attempt_at TEXT,
        PRIMARY KEY(user_email,id)
      ); COMMIT;`);
  } catch (error) { db.close(); throw error; }

  const getRow = db.prepare("SELECT * FROM professional_exercises WHERE user_email=? AND id=?");
  const list = db.prepare("SELECT * FROM professional_exercises WHERE user_email=? AND status=? ORDER BY date DESC, created_at DESC, id ASC");
  return {
    create(userEmail, prepared) {
      const email = owner(userEmail);
      const item = prepareExercise(prepared, { id: prepared?.id, date: prepared?.date });
      if (item.contentHash !== prepared?.contentHash || item.content !== prepared?.content || item.filename !== prepared?.filename) throw new Error("exercise content mismatch");
      const data = JSON.stringify(item);
      db.exec("BEGIN IMMEDIATE");
      try {
        const existing = getRow.get(email, item.id);
        if (existing) {
          if (existing.data !== data) throw new Error("exercise ID conflict");
          db.exec("COMMIT");
          return asRecord(existing);
        }
        db.prepare("INSERT INTO professional_exercises (user_email,id,date,content_hash,data,status,created_at) VALUES (?,?,?,?,?,'pending',?)").run(email,item.id,item.date,item.contentHash,data,new Date().toISOString());
        const row = getRow.get(email,item.id);
        db.exec("COMMIT");
        return asRecord(row);
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
    get(userEmail, id) {
      if (typeof id !== "string") throw new Error("invalid exercise ID");
      return asRecord(getRow.get(owner(userEmail), id.toLowerCase()));
    },
    listPending(userEmail) { return list.all(owner(userEmail), "pending").map(asRecord); },
    listConfirmed(userEmail) { return list.all(owner(userEmail), "confirmed").map(asRecord); },
    confirm(userEmail, id, contentHash) {
      const email = owner(userEmail);
      if (typeof id !== "string" || typeof contentHash !== "string" || !/^[0-9a-f]{64}$/.test(contentHash)) throw new Error("invalid confirmation");
      db.exec("BEGIN IMMEDIATE");
      try {
        const row = getRow.get(email,id.toLowerCase());
        if (!row) throw new Error("exercise not found");
        validateIdentity(row.id, row.date);
        if (row.content_hash !== contentHash) throw new Error("content hash mismatch");
        if (row.status === "pending") db.prepare("UPDATE professional_exercises SET status='confirmed',synced_at=?,last_error_code=NULL,last_attempt_at=NULL WHERE user_email=? AND id=?").run(new Date().toISOString(),email,row.id);
        const result = getRow.get(email,row.id);
        db.exec("COMMIT");
        return asRecord(result);
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
    reportFailure(userEmail, id, contentHash, errorCode) {
      const email = owner(userEmail);
      if (typeof id !== "string" || typeof contentHash !== "string" || !/^[0-9a-f]{64}$/.test(contentHash) || !["target_conflict", "write_failed"].includes(errorCode)) throw new Error("invalid failure report");
      db.exec("BEGIN IMMEDIATE");
      try {
        const row = getRow.get(email,id.toLowerCase());
        if (!row) throw new Error("exercise not found");
        validateIdentity(row.id, row.date);
        if (row.content_hash !== contentHash) throw new Error("content hash mismatch");
        if (row.status !== "pending") throw new Error("exercise already confirmed");
        db.prepare("UPDATE professional_exercises SET last_error_code=?,last_attempt_at=? WHERE user_email=? AND id=?").run(errorCode,new Date().toISOString(),email,row.id);
        const result = getRow.get(email,row.id);
        db.exec("COMMIT");
        return asRecord(result);
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
    close() { db.close(); },
  };
}
