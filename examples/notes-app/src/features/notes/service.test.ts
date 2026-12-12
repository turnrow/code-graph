// SPDX-License-Identifier: MIT
import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote, removeNote } from "./service.js";

test("a note is created in the caller's workspace and can be removed", () => {
  const session = { userId: "u1", workspaceId: "w1" };
  const note = createNote(session, "Plan", "Ship it");
  assert.equal(note.workspaceId, "w1");
  assert.equal(removeNote(session, note.id), true);
});
