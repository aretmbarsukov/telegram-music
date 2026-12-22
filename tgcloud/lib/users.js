import { db, eq } from 'sdk/db';
import { users } from '../schema.js';

/** Creates or updates the user from a Telegram `User` object and returns the row. */
export async function ensureUser(from) {
  const profile = {
    firstName: String(from.first_name || 'Telegram').slice(0, 128),
    lastName: from.last_name?.slice(0, 128) ?? null,
    username: from.username?.slice(0, 64) ?? null,
    languageCode: from.language_code?.slice(0, 8) ?? null,
  };
  const [row] = await db.insert(users)
    .values({ id: from.id, ...profile, createdAt: Date.now() })
    .onConflictDoUpdate({ target: users.id, set: profile })
    .returning();
  return row;
}

export const getUser = id => db.select().from(users).where(eq(users.id, id)).get();

export async function updateUser(id, changes) {
  await db.update(users).set(changes).where(eq(users.id, id)).run();
}
