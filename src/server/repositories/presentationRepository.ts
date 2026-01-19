import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IPresentation, DEFAULT_PRESENTATIONS } from '@/server/models/presentation';

const COLLECTION = 'presentations';

export async function findAllPresentations(): Promise<WithId<IPresentation>[]> {
  const db = await getDb();
  return db
    .collection<IPresentation>(COLLECTION)
    .find({ isActive: true })
    .sort({ name: 1 })
    .toArray();
}

export async function findPresentationById(
  id: string
): Promise<WithId<IPresentation> | null> {
  const db = await getDb();
  return db.collection<IPresentation>(COLLECTION).findOne({
    _id: new ObjectId(id),
  });
}

export async function findPresentationByName(
  name: string
): Promise<WithId<IPresentation> | null> {
  const db = await getDb();
  return db.collection<IPresentation>(COLLECTION).findOne({ name, isActive: true });
}

export async function createPresentation(
  name: string
): Promise<WithId<IPresentation>> {
  const db = await getDb();

  const existing = await db.collection<IPresentation>(COLLECTION).findOne({ name });
  if (existing) {
    if (!existing.isActive) {
      await db.collection<IPresentation>(COLLECTION).updateOne(
        { _id: existing._id },
        { $set: { isActive: true } }
      );
      return { ...existing, isActive: true };
    }
    throw new Error('Presentation already exists');
  }

  const presentation: IPresentation = {
    name,
    isActive: true,
    createdAt: new Date(),
  };

  const result = await db.collection<IPresentation>(COLLECTION).insertOne(presentation);
  return { ...presentation, _id: result.insertedId } as WithId<IPresentation>;
}

export async function updatePresentation(
  id: string,
  name: string
): Promise<WithId<IPresentation> | null> {
  const db = await getDb();
  const result = await db.collection<IPresentation>(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { name } },
    { returnDocument: 'after' }
  );
  return result;
}

export async function deletePresentation(id: string): Promise<boolean> {
  const db = await getDb();
  const result = await db.collection<IPresentation>(COLLECTION).updateOne(
    { _id: new ObjectId(id) },
    { $set: { isActive: false } }
  );
  return result.modifiedCount === 1;
}

export async function seedPresentations(): Promise<number> {
  const db = await getDb();
  let created = 0;

  for (const name of DEFAULT_PRESENTATIONS) {
    const existing = await db.collection<IPresentation>(COLLECTION).findOne({ name });
    if (!existing) {
      await db.collection<IPresentation>(COLLECTION).insertOne({
        name,
        isActive: true,
        createdAt: new Date(),
      });
      created++;
    }
  }

  return created;
}

export async function isValidPresentation(name: string): Promise<boolean> {
  const presentation = await findPresentationByName(name);
  return presentation !== null;
}
