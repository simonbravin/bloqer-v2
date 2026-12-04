import assert from "node:assert/strict";
import { test } from "node:test";
import { readSidebarOpen, subscribeSidebarOpen, writeSidebarOpen } from "./sidebar-preference";

test("the rail can close and reopen with blocked storage and still syncs when storage becomes available", (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let stored: string | null = "true";
  let canRead = false;
  let canWrite = false;
  const tab = Object.assign(new EventTarget(), { localStorage: {
    getItem() {
      if (!canRead) throw new Error("Storage is unavailable");
      return stored;
    },
    setItem(_key: string, value: string) {
      if (!canWrite) throw new Error("Storage is read-only");
      stored = value;
    },
  } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: tab });
  const snapshots: boolean[] = [];
  const unsubscribe = subscribeSidebarOpen(() => snapshots.push(readSidebarOpen()));
  t.after(() => {
    unsubscribe();
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  assert.equal(readSidebarOpen(), true);
  writeSidebarOpen(false);
  assert.equal(readSidebarOpen(), false);
  canRead = true;
  assert.equal(readSidebarOpen(), false);
  writeSidebarOpen(true);
  assert.equal(readSidebarOpen(), true);

  canWrite = true;
  writeSidebarOpen(false);
  assert.equal(stored, "false");
  stored = null;
  tab.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
  assert.equal(readSidebarOpen(), true);
  assert.deepEqual(snapshots, [false, true, false, true]);
});
