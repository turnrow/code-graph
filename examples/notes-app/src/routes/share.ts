// SPDX-License-Identifier: MIT

/**
 * @file The public page behind a share link: shows one note to anyone holding its link.
 *
 * @boundary public
 * @control EX-LNK-01 enforces
 */
import { noteForSlug } from "@/features/sharing/links.js";

export function handleShare(slug: string) {
  const note = noteForSlug(slug);
  if (!note) return { status: 404, body: "This link doesn't work any more." };
  return { status: 200, body: `${note.title}\n\n${note.body}` };
}
