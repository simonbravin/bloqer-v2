import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LIST_VIEW_CHANGE_EVENT,
  listViewStorageId,
  parseListViewParam,
  persistListView,
  readStoredListView,
  resolveListViewMode,
} from "./list-view-mode";

test("a rejected write still updates the current list and breakpoint until storage recovers", (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const saved = new Map([[listViewStorageId("/proyectos", true), "table"]]);
  let writable = false;
  const tab = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem(key: string, value: string) {
        if (!writable) throw new Error("Storage is read-only");
        saved.set(key, value);
      },
    },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: tab });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: tab.localStorage });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const observed: (string | null)[] = [];
  tab.addEventListener(LIST_VIEW_CHANGE_EVENT, () => observed.push(readStoredListView("/proyectos", true)));
  assert.equal(readStoredListView("/proyectos", true), "table");
  persistListView("/proyectos", true, "cards");
  assert.equal(readStoredListView("/proyectos", true), "cards");
  assert.equal(readStoredListView("/proyectos", false), null);
  assert.equal(readStoredListView("/directorio", true), null);
  assert.equal(saved.get(listViewStorageId("/proyectos", true)), "table");
  writable = true;
  persistListView("/proyectos", true, "table");
  assert.deepEqual(observed, ["cards", "table"]);
  saved.clear();
  assert.equal(readStoredListView("/proyectos", true), null);
});

test("URL param wins over storage and viewport", () => {
  assert.equal(
    resolveListViewMode({ urlView: "table", stored: "cards", isMdUp: false }),
    "table",
  );
  assert.equal(
    resolveListViewMode({ urlView: "cards", stored: "table", isMdUp: true }),
    "cards",
  );
});

test("stored preference wins when URL is empty", () => {
  assert.equal(
    resolveListViewMode({ urlView: null, stored: "table", isMdUp: false }),
    "table",
  );
  assert.equal(
    resolveListViewMode({ urlView: null, stored: "cards", isMdUp: true }),
    "cards",
  );
});

test("viewport default is cards below md and table from md up", () => {
  assert.equal(
    resolveListViewMode({ urlView: null, stored: null, isMdUp: false }),
    "cards",
  );
  assert.equal(
    resolveListViewMode({ urlView: null, stored: null, isMdUp: true }),
    "table",
  );
});

test("desktop defaultView cards is used when URL and storage are empty", () => {
  assert.equal(
    resolveListViewMode({
      urlView: null,
      stored: null,
      isMdUp: true,
      defaultView: "cards",
    }),
    "cards",
  );
  assert.equal(
    resolveListViewMode({
      urlView: null,
      stored: null,
      isMdUp: false,
      defaultView: "table",
    }),
    "cards",
  );
});

test("parseListViewParam ignores unknown values", () => {
  assert.equal(parseListViewParam("kanban"), null);
  assert.equal(parseListViewParam("cards"), "cards");
});
