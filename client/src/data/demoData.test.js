import assert from "node:assert/strict";
import test from "node:test";

import { createDemoData, STORAGE_KEY } from "./demoData.js";

function expectedLocalDate(days) {
  const value = new Date();
  value.setHours(12, 0, 0, 0);
  value.setDate(value.getDate() + days);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

test("presentation demo is versioned and browser-local sample content", () => {
  const data = createDemoData();

  assert.equal(STORAGE_KEY, "campusforge-teams-demo-v2");
  assert.equal(data.workspaces.length, 1);
  assert.equal(data.boards.length, 2);
  assert.ok(data.tasks.length >= 9);
  assert.ok(data.comments.length >= 2);
  assert.ok(data.activity_events.length >= 5);
  assert.ok(data.task_assignees.length >= 8);

  for (const user of data.users) {
    assert.match(user.email, /^[a-z]+@example\.local$/);
  }
});

test("demo tasks reference valid boards and lists and include rolling deadlines", () => {
  const data = createDemoData();
  const boards = new Map(data.boards.map((board) => [board.id, board]));
  const lists = new Map(data.lists.map((list) => [list.id, list]));
  const users = new Set(data.users.map((user) => user.id));
  const tasks = new Map(data.tasks.map((task) => [task.id, task]));

  assert.equal(tasks.size, data.tasks.length, "demo task IDs must be unique");

  for (const task of data.tasks) {
    const board = boards.get(task.board_id);
    const list = lists.get(task.list_id);
    assert.ok(board, `task ${task.id} must reference a known board`);
    assert.ok(list, `task ${task.id} must reference a known list`);
    assert.equal(list.board_id, board.id, "task list must belong to its board");
    assert.match(task.due_date, /^\d{4}-\d{2}-\d{2}$/);
  }

  for (const assignee of data.task_assignees) {
    assert.ok(tasks.has(assignee.task_id));
    assert.ok(users.has(assignee.user_id));
  }

  for (const comment of data.comments) {
    assert.ok(tasks.has(comment.task_id));
    assert.ok(users.has(comment.author_id));
  }

  assert.ok(
    data.tasks.some((task) => task.due_date === expectedLocalDate(1)),
    "the dashboard demo must show at least one task due tomorrow"
  );
});
