// SPDX-License-Identifier: MIT

/**
 * @file Works out who is asking and which workspace they are in.
 *
 * @control EX-TEN-01 implements
 */

export interface Session {
  userId: string;
  workspaceId: string;
}

const sessions = new Map<string, Session>();

export function sessionFromToken(token: string | undefined): Session | undefined {
  return token ? sessions.get(token) : undefined;
}

export function requireSession(token: string | undefined): Session {
  const session = sessionFromToken(token);
  if (!session) throw new Error("Sign in first");
  return session;
}
