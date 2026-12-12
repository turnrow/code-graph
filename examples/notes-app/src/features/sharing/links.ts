// SPDX-License-Identifier: MIT

/**
 * @file Makes and checks the share links that let anyone with the link read one note.
 *
 * @control EX-LNK-01 implements
 */
import { findNoteAnywhere, type Note } from "@/lib/db.js";
import { log } from "@/lib/log.js";

interface Link {
  slug: string;
  noteId: string;
  expiresAt: Date | null;
}

const links = new Map<string, Link>();

export function createLink(noteId: string, days: number | null): Link {
  const slug = Math.random().toString(36).slice(2, 10);
  const link = { slug, noteId, expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null };
  links.set(slug, link);
  return link;
}

export function noteForSlug(slug: string): Note | undefined {
  const link = links.get(slug);
  if (!link || (link.expiresAt && link.expiresAt < new Date())) return undefined;
  // SECURITY-EXCEPTION: the one lookup not scoped to a workspace: a visitor has a slug, not a
  //   workspace. The slug itself is the permission (EX-LNK-01).
  const note = findNoteAnywhere(link.noteId);
  log("link.opened", { slug });
  return note;
}
