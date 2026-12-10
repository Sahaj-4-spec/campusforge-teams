export const EMPTY_BOARD_TASKS = Object.freeze([]);

/**
 * Group once by list instead of scanning the complete task array for every
 * column. Each group is a new array, so sorting never mutates workspace data.
 *
 * Average grouping cost: O(tasks); sorting cost: sum O(k log k) per column.
 */
export function groupTasksByList(tasks) {
  const groups = new Map();

  for (const task of tasks) {
    if (!task?.list_id) continue;
    let group = groups.get(task.list_id);
    if (!group) {
      group = [];
      groups.set(task.list_id, group);
    }
    group.push(task);
  }

  for (const group of groups.values()) {
    group.sort((left, right) => (left.position ?? 0) - (right.position ?? 0));
  }

  return groups;
}
