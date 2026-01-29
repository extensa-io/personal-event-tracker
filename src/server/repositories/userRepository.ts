import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IUser, UserRole } from '@/server/models/user';

const COLLECTION = 'users';

export async function findUserByEmail(email: string): Promise<WithId<IUser> | null> {
  const db = await getDb();
  return db.collection<IUser>(COLLECTION).findOne({ email: email.toLowerCase() });
}

export async function updateLastLogin(email: string): Promise<void> {
  const db = await getDb();
  await db.collection<IUser>(COLLECTION).updateOne(
    { email: email.toLowerCase() },
    { $set: { lastLoginAt: new Date() } }
  );
}

export async function createUser(data: Omit<IUser, '_id'>): Promise<WithId<IUser>> {
  const db = await getDb();
  const result = await db.collection<IUser>(COLLECTION).insertOne(data as IUser);
  return { ...data, _id: result.insertedId } as WithId<IUser>;
}

export async function getAllUsers(): Promise<WithId<IUser>[]> {
  const db = await getDb();
  return db.collection<IUser>(COLLECTION).find().sort({ createdAt: -1 }).toArray();
}

export async function updateUserRole(userId: string, role: UserRole): Promise<WithId<IUser> | null> {
  const db = await getDb();
  const result = await db.collection<IUser>(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(userId) },
    { $set: { role } },
    { returnDocument: 'after' }
  );
  return result;
}
