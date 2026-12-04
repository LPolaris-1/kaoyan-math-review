import test from "node:test";
import assert from "node:assert/strict";
import { validateExercise, exerciseFilename, prepareExercise } from "../lib/professional-exercises.mjs";

const item = { course:"燃烧学", chapter:"第一章", title:"计算题", question:"求 $x^2$\n第二行", solution:"先算 $x$", answer:"$2$", pitfalls:"符号" };
const id = "aabbccdd-1234-4567-8123-123456789abc";

test("normalize and render preserves Chinese, math and lines deterministically", () => {
  const a = prepareExercise(item,{id,date:"2026-12-03"});
  assert.match(a.content, /求 \$x\^2\$\n第二行/);
  assert.match(a.content, /燃烧学/);
  assert.equal(a.filename,`2026-12-03-${id}.md`);
  assert.deepEqual(a, prepareExercise(item,{id,date:"2026-12-03"}));
});

test("invalid fields, path injection and calendar dates fail", () => {
  assert.throws(() => validateExercise({...item,question:"  "}));
  assert.throws(() => validateExercise({...item,answer:3}));
  assert.throws(() => validateExercise({...item,title:"x".repeat(201)}));
  assert.throws(() => exerciseFilename("../outside", "2026-12-03"));
  assert.throws(() => exerciseFilename(id,"2026-02-30"));
  assert.throws(() => exerciseFilename(id,"2026-12-03/../../x"));
});
