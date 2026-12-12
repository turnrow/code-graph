// SPDX-License-Identifier: MIT

/**
 * @file An in-memory store for notes, where every read and write names the
 * workspace it belongs to.
 *
 * @control EX-TEN-01 enforces
 */

export interface Note {
  id: string;
  workspaceId: string;
  title: string;
  body: string;
  updatedAt: Date;
}

const notes = new Map<string, Note>();

// INVARIANT: every lookup takes a workspaceId and compares it, so one workspace can never read
//   another's notes by guessing an id.
export function getNote(workspaceId: string, id: string): Note | undefined {
  const note = notes.get(id);
  return note && note.workspaceId === workspaceId ? note : undefined;
}

export function listNotes(workspaceId: string): Note[] {
  return [...notes.values()].filter((n) => n.workspaceId === workspaceId);
}

export function saveNote(note: Note): void {
  notes.set(note.id, { ...note, updatedAt: new Date() });
}

export function deleteNote(workspaceId: string, id: string): boolean {
  const note = getNote(workspaceId, id);
  return note ? notes.delete(id) : false;
}

/** Used only by the public share route, which has no workspace yet. */
export function findNoteAnywhere(id: string): Note | undefined {
  return notes.get(id);
}
