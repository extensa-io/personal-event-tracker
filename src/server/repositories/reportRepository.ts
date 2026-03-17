import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IReport } from '@/server/models/report';

const COLLECTION = 'reports';

export type CreateReportInput = Omit<IReport, '_id'>;
export type UpdateReportInput = Partial<Omit<IReport, '_id' | 'createdAt'>>;

export async function findAllReports(): Promise<WithId<IReport>[]> {
  const db = await getDb();
  return db.collection<IReport>(COLLECTION).find().sort({ createdAt: -1 }).toArray();
}

export async function findPublishedReports(): Promise<WithId<IReport>[]> {
  const db = await getDb();
  return db.collection<IReport>(COLLECTION).find({ status: 'published' }).sort({ createdAt: -1 }).toArray();
}

export async function findReportById(id: string): Promise<WithId<IReport> | null> {
  const db = await getDb();
  return db.collection<IReport>(COLLECTION).findOne({ _id: new ObjectId(id) });
}

export async function findReportBySlug(slug: string): Promise<WithId<IReport> | null> {
  const db = await getDb();
  return db.collection<IReport>(COLLECTION).findOne({ slug });
}

export async function createReport(data: CreateReportInput): Promise<WithId<IReport>> {
  const db = await getDb();
  const result = await db.collection<IReport>(COLLECTION).insertOne(data as IReport);
  return { ...data, _id: result.insertedId } as WithId<IReport>;
}

export async function updateReport(id: string, data: UpdateReportInput): Promise<WithId<IReport> | null> {
  const db = await getDb();
  return db.collection<IReport>(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $set: { ...data, updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
}

export async function deleteReport(id: string): Promise<boolean> {
  const db = await getDb();
  const result = await db.collection<IReport>(COLLECTION).deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}
