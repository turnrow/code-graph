// SPDX-License-Identifier: MIT

/**
 * @file Creates, edits and deletes notes for the signed-in person's workspace.
 */
import { deleteNote, getNote, saveNote, type Note } from "@/lib/db.js";
import { log } from "@/lib/log.js";
import type { Session } from "@/lib/session.js";

export function createNote(session: Session, title: string, body: string): Note {
  const note: Note = { id: crypto.randomUUID(), workspaceId: session.workspaceId, title, body, updatedAt: new Date() };
  saveNote(note);
  log("note.created", { workspaceId: session.workspaceId, noteId: note.id });
  return note;
}

export function editNote(session: Session, id: string, body: string): Note | undefined {
  const note = getNote(session.workspaceId, id);
  if (!note) return undefined;
  saveNote({ ...note, body });
  return getNote(session.workspaceId, id);
}

export function removeNote(session: Session, id: string): boolean {
  const removed = deleteNote(session.workspaceId, id);
  if (removed) log("note.deleted", { workspaceId: session.workspaceId, noteId: id });
  return removed;
}
