// SPDX-License-Identifier: MIT
import { test } from "node:test";
import assert from "node:assert/strict";
import { getNote, saveNote } from "./db.js";

test("a note can't be read from another workspace", () => {
  saveNote({ id: "n1", workspaceId: "w1", title: "t", body: "b", updatedAt: new Date() });
  assert.ok(getNote("w1", "n1"));
  assert.equal(getNote("w2", "n1"), undefined);
});
