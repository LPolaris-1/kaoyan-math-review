import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { prepareExercise } from "../lib/professional-exercises.mjs";
import { openProfessionalStore } from "../lib/professional-store.mjs";

const fields = {course:"燃烧学",chapter:"热力学",title:"计算",question:"$a$",solution:"$b$",answer:"$c$",pitfalls:""};
const item = prepareExercise(fields,{id:"aabbccdd-1234-4567-8123-123456789abc",date:"2026-12-03"});

test("pending, owner isolation, idempotent acknowledgement and persistence", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"professional-test-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,"private.db");
  let store = openProfessionalStore(file);
  assert.equal(store.create("one@example.test",item).status,"pending");
  assert.equal(store.create("one@example.test",item).status,"pending");
  assert.equal(store.listPending("one@example.test").length,1);
  assert.equal(store.listConfirmed("one@example.test").length,0);
  assert.equal(store.get("two@example.test",item.id),null);
  assert.throws(() => store.confirm("two@example.test",item.id,item.contentHash),/not found/);
  assert.throws(() => store.confirm("one@example.test",item.id,"0".repeat(64)),/mismatch/);
  assert.throws(() => store.reportFailure("two@example.test",item.id,item.contentHash,"write_failed"),/not found/);
  assert.throws(() => store.reportFailure("one@example.test",item.id,"0".repeat(64),"write_failed"),/mismatch/);
  assert.throws(() => store.reportFailure("one@example.test",item.id,item.contentHash,"/secret/path"),/invalid/);
  const failed = store.reportFailure("one@example.test",item.id,item.contentHash,"target_conflict");
  assert.equal(failed.lastErrorCode,"target_conflict");
  assert.ok(failed.lastAttemptAt);
  assert.equal(store.listPending("one@example.test").length,1);
  assert.equal(store.confirm("one@example.test",item.id,item.contentHash).status,"confirmed");
  assert.equal(store.get("one@example.test",item.id).lastErrorCode,null);
  assert.equal(store.get("one@example.test",item.id).lastAttemptAt,null);
  assert.throws(() => store.reportFailure("one@example.test",item.id,item.contentHash,"write_failed"),/already confirmed/);
  assert.equal(store.confirm("one@example.test",item.id,item.contentHash).status,"confirmed");
  assert.equal(store.listPending("one@example.test").length,0);
  assert.equal(store.listConfirmed("one@example.test").length,1);
  assert.throws(() => store.create("one@example.test",prepareExercise({...fields,title:"不同"},{id:item.id,date:item.date})),/conflict/);
  store.close();
  store = openProfessionalStore(file);
  assert.equal(store.listConfirmed("one@example.test")[0].content,item.content);
  store.close();
});

test("refuses unrelated databases and relative paths without modification", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"professional-test-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,"other.db");
  const db = new DatabaseSync(file); db.exec("CREATE TABLE important (value TEXT); INSERT INTO important VALUES ('keep')"); db.close();
  assert.throws(() => openProfessionalStore(file),/refusing unrelated database/);
  const check = new DatabaseSync(file,{readOnly:true});
  assert.equal(check.prepare("SELECT value FROM important").get().value,"keep"); check.close();
  assert.throws(() => openProfessionalStore("relative.db"),/absolute/);
});

test("older professional test databases require explicit upgrade and remain unchanged", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"professional-old-"));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,"old.db");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA application_id=1347568984; CREATE TABLE professional_exercises (id TEXT); INSERT INTO professional_exercises VALUES ('keep')");
  db.close();
  assert.throws(() => openProfessionalStore(file),/schema upgrade required/);
  const check = new DatabaseSync(file,{readOnly:true});
  assert.equal(check.prepare("SELECT id FROM professional_exercises").get().id,"keep");
  check.close();
});
