import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_BOARD_TASKS, groupTasksByList } from "./boardCollections.js";

test("groups tasks by list and sorts each group by position", () => {
  const tasks = [
    { id: "b", list_id: "todo", position: 2 },
    { id: "a", list_id: "todo", position: 1 },
    { id: "c", list_id: "doing", position: 3 },
    { id: "d", list_id: "doing", position: 1 }
  ];

  const grouped = groupTasksByList(tasks);

  assert.deepEqual(grouped.get("todo").map((task) => task.id), ["a", "b"]);
  assert.deepEqual(grouped.get("doing").map((task) => task.id), ["d", "c"]);
  assert.equal(grouped.get("todo")[0], tasks[1]);
});

test("does not mutate the source task array", () => {
  const tasks = [
    { id: "late", list_id: "todo", position: 5 },
    { id: "early", list_id: "todo", position: 1 }
  ];
  const originalOrder = tasks.map((task) => task.id);

  groupTasksByList(tasks);

  assert.deepEqual(tasks.map((task) => task.id), originalOrder);
});

test("skips malformed tasks and exposes a frozen empty fallback", () => {
  const grouped = groupTasksByList([null, {}, { id: "x", position: 1 }]);
  assert.equal(grouped.size, 0);
  assert.deepEqual(EMPTY_BOARD_TASKS, []);
  assert.equal(Object.isFrozen(EMPTY_BOARD_TASKS), true);
});
