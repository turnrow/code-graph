// SPDX-License-Identifier: MIT

/**
 * @file The signed-in API: list, search, create and delete notes.
 *
 * @boundary authenticated
 */
import { listNotes } from "@/lib/db.js";
import { requireSession } from "@/lib/session.js";
import { createNote, removeNote } from "@/features/notes/service.js";
import { queryOf, searchNotes } from "@/features/notes/search.js";

export interface NotesRequest {
  token?: string;
  query?: Record<string, string>;
  body?: { title?: string; body?: string; id?: string };
}

export function handleList(req: NotesRequest) {
  const s = requireSession(req.token);
  const q = queryOf(req);
  return q ? searchNotes(s.workspaceId, q) : listNotes(s.workspaceId);
}

export function handleCreate(req: NotesRequest) {
  const s = requireSession(req.token);
  return createNote(s, req.body?.title ?? "Untitled", req.body?.body ?? "");
}

export function handleDelete(req: NotesRequest) {
  const s = requireSession(req.token);
  return removeNote(s, req.body?.id ?? "");
}
