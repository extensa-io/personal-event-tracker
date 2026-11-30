import { ObjectId, WithId } from 'mongodb';
import { getDb } from '@/lib/db';
import { IReport } from '@/server/models/report';
import { captureReportSnapshot } from '@/lib/reportSnapshot';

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
  const record = { ...data, dataSnapshot: data.status === 'published' ? await captureReportSnapshot(data) : null };
  const result = await db.collection<IReport>(COLLECTION).insertOne(record as IReport);
  return { ...record, _id: result.insertedId } as WithId<IReport>;
}

export async function updateReport(id: string, data: UpdateReportInput): Promise<WithId<IReport> | null> {
  const db = await getDb();
  const current = await findReportById(id);
  if (!current) return null;
  const { dataSnapshot: _untrustedSnapshot, ...patch } = data;
  void _untrustedSnapshot;
  // Explicit unpublish/edit/republish is the only way to replace a published appendix.
  const scopeChanged = patch.scope !== undefined && JSON.stringify(patch.scope) !== JSON.stringify(current.scope);
  const presenterChanged = patch.presenter !== undefined && patch.presenter !== current.presenter;
  if (current.status === 'published' && (scopeChanged || presenterChanged) && patch.status !== 'draft') {
    throw new Error('Unpublish the report before changing its metric scope');
  }
  const snapshot = current.status !== 'published' && patch.status === 'published'
    ? await captureReportSnapshot({ ...current, ...patch }) : current.dataSnapshot ?? null;
  return db.collection<IReport>(COLLECTION).findOneAndUpdate(
    { _id: new ObjectId(id), updatedAt: current.updatedAt, status: current.status },
    { $set: { ...patch, dataSnapshot: snapshot, updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
}

export async function deleteReport(id: string): Promise<boolean> {
  const db = await getDb();
  const result = await db.collection<IReport>(COLLECTION).deleteOne({ _id: new ObjectId(id) });
  return result.deletedCount === 1;
}
