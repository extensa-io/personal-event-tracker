import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IPresenter } from '@/server/models/presenter';

const COLLECTION = 'presenters';

export async function findAllPresenters(): Promise<WithId<IPresenter>[]> {
  const db = await getDb();
  return db
    .collection<IPresenter>(COLLECTION)
    .find({ isActive: true })
    .sort({ name: 1 })
    .toArray();
}

export async function findPresenterById(
  id: string
): Promise<WithId<IPresenter> | null> {
  const db = await getDb();
  return db.collection<IPresenter>(COLLECTION).findOne({
    _id: new ObjectId(id),
  });
}

export async function findPresenterByName(
  name: string
): Promise<WithId<IPresenter> | null> {
  const db = await getDb();
  return db.collection<IPresenter>(COLLECTION).findOne({ name, isActive: true });
}

export async function createPresenter(
  name: string,
  role: string
): Promise<WithId<IPresenter>> {
  const db = await getDb();

  const existing = await db.collection<IPresenter>(COLLECTION).findOne({ name });
  if (existing) {
    if (!existing.isActive) {
      await db.collection<IPresenter>(COLLECTION).updateOne(
        { _id: existing._id },
        { $set: { isActive: true, role } }
      );
      return { ...existing, isActive: true, role };
    }
    throw new Error('Presenter already exists');
  }

  const presenter: IPresenter = {
    name,
    role,
    isActive: true,
    createdAt: new Date(),
  };

  const result = await db.collection<IPresenter>(COLLECTION).insertOne(presenter);
  return { ...presenter, _id: result.insertedId } as WithId<IPresenter>;
}

export async function updatePresenter(
  id: string,
  name: string,
  role: string
): Promise<WithId<IPresenter> | null> {
  const db = await getDb();
  const result = await db.collection<IPresenter>(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { name, role } },
    { returnDocument: 'after' }
  );
  return result;
}

export async function deletePresenter(id: string): Promise<boolean> {
  const db = await getDb();
  const result = await db.collection<IPresenter>(COLLECTION).updateOne(
    { _id: new ObjectId(id) },
    { $set: { isActive: false } }
  );
  return result.modifiedCount === 1;
}

export async function isValidPresenter(name: string): Promise<boolean> {
  const presenter = await findPresenterByName(name);
  return presenter !== null;
}

/** Active presenter names, for validating a presenter filter or a session. */
export async function findPresenterNames(): Promise<Set<string>> {
  const presenters = await findAllPresenters();
  return new Set(presenters.map(p => p.name));
}
