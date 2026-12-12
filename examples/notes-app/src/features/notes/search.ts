// SPDX-License-Identifier: MIT

/**
 * @file Finds notes in a workspace by words in their title or body.
 */
import { listNotes, type Note } from "@/lib/db.js";
import type { NotesRequest } from "@/routes/notes.js";

export function searchNotes(workspaceId: string, query: string): Note[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return listNotes(workspaceId).filter((n) => {
    const text = `${n.title} ${n.body}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Reads the query from a request; this is why the file imports from routes. */
export function queryOf(request: NotesRequest): string {
  return request.query?.q ?? "";
}
