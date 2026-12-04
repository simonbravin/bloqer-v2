import assert from "node:assert/strict";
import { test } from "node:test";
import { narrativeToNotes, jobsiteLogNotesFit } from "./jobsite-log-proposal";

test("dictation preserves literal markup and paragraph boundaries", () => {
  assert.equal(narrativeToNotes("Excavación <3 m & lluvia.\nOtra tarea."), "<p>Excavación &lt;3 m &amp; lluvia.</p><p>Otra tarea.</p>");
  assert.equal(narrativeToNotes(null), "");
});

test("the length limit includes serialized markup", () => {
  assert.equal(jobsiteLogNotesFit("x".repeat(7993)), true);
  assert.equal(jobsiteLogNotesFit("x".repeat(7994)), false);
});
