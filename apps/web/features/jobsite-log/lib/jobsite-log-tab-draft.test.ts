import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsiteDraftScope, readJobsiteDraft, writeJobsiteDraft } from "./jobsite-log-tab-draft";

function tabStorage(): Storage {
  const items = new Map<string, string>();
  return { get length() { return items.size; }, key: index => [...items.keys()][index] ?? null,
    clear: () => items.clear(), getItem: key => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value); }, removeItem: key => { items.delete(key); } };
}
test("the tab copy belongs to one session identity, company, project and document", () => {
  const tab = tabStorage();
  const ids = ["tenant", "capataz", "empresa", "obra", "parte"];
  const scopeFor = (parts: string[]) => jobsiteDraftScope(parts[0]!, parts[1]!, parts[2]!, parts[3]!, parts[4]!);
  const scope = scopeFor(ids);
  const draft = { stage: "narrative" as const, text: "Trabajo del día." };
  writeJobsiteDraft(tab, scope, draft);
  for (let index = 0; index < ids.length; index++) {
    const other = scopeFor(ids.map((id, i) => i === index ? "otro" : id));
    assert.equal(readJobsiteDraft(tab, other), null);
    tab.setItem(other, tab.getItem(scope)!);
    assert.equal(readJobsiteDraft(tab, other), null);
  }
  assert.deepEqual(readJobsiteDraft(tab, scope), draft);
  assert.equal(readJobsiteDraft(tabStorage(), scope), null);
  tab.setItem(scope, "{");
  assert.equal(readJobsiteDraft(tab, scope), null);
  assert.equal(tab.length, 0);
});
