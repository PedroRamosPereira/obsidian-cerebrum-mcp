import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOL_ANNOTATIONS } from "../src/annotations.ts";

test("ferramentas de leitura são marcadas com readOnlyHint: true e destructiveHint: false", () => {
  for (const name of ["search_notes", "get_note", "list_notes"] as const) {
    assert.equal(TOOL_ANNOTATIONS[name].readOnlyHint, true);
    assert.equal(TOOL_ANNOTATIONS[name].destructiveHint, false);
  }
});

test("create_note e append_note são marcadas como escrita não destrutiva", () => {
  for (const name of ["create_note", "append_note"] as const) {
    assert.equal(TOOL_ANNOTATIONS[name].readOnlyHint, false);
    assert.equal(TOOL_ANNOTATIONS[name].destructiveHint, false);
  }
});

test("edit_note é marcada como escrita destrutiva (substitui trecho existente)", () => {
  assert.equal(TOOL_ANNOTATIONS.edit_note.readOnlyHint, false);
  assert.equal(TOOL_ANNOTATIONS.edit_note.destructiveHint, true);
});
