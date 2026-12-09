import { randomBytes } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { getEventStats, type EventStats } from '@/lib/stats';
import { findAllPresenters } from '@/server/repositories/presenterRepository';

export interface StatsShare {
  _id?: ObjectId; token: string; ownerId: string;
  fy: string; quarter: string; presenter: string;
  createdAt: Date; revokedAt?: Date;
}
const collection = 'statsShares';
export async function validateStatsScope(body: Record<string, unknown>) {
  const { fy, quarter = 'All', presenter = 'All' } = body;
  if (typeof fy !== 'string' || !/^FY\d{2}$/.test(fy) || typeof quarter !== 'string' || !['All', 'Q1', 'Q2', 'Q3', 'Q4'].includes(quarter) || typeof presenter !== 'string' || presenter.length > 150) throw new Error('Invalid stats filters');
  if (presenter !== 'All' && !(await findAllPresenters()).some(p => p.name === presenter)) throw new Error('Unknown presenter');
  return { fy, quarter, presenter };
}
export async function createStatsShare(scope: Pick<StatsShare, 'fy' | 'quarter' | 'presenter'>, ownerId: string) {
  const db = await getDb();
  const existing = await db.collection<StatsShare>(collection).findOne({ ...scope, ownerId, revokedAt: { $exists: false } });
  if (existing) return existing;
  const record: StatsShare = { ...scope, token: randomBytes(32).toString('hex'), ownerId, createdAt: new Date() };
  await db.collection<StatsShare>(collection).insertOne(record);
  return record;
}
export async function findStatsShare(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return (await getDb()).collection<StatsShare>(collection).findOne({ token, revokedAt: { $exists: false } });
}
export async function revokeStatsShare(token: string, ownerId: string) {
  return (await getDb()).collection<StatsShare>(collection).updateOne({ token, ownerId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
}
export async function listStatsShares(ownerId: string) {
  return (await getDb()).collection<StatsShare>(collection).find({ ownerId, revokedAt: { $exists: false } }, { projection: { ownerId: 0 } }).sort({ createdAt: -1 }).limit(100).toArray();
}
export function statsCsv(stats: EventStats, scope: Pick<StatsShare, 'fy' | 'quarter' | 'presenter'>, generatedAt = new Date()) {
  const rows: (string | number)[][] = [
    ['Section', 'Metric', 'Value'], ['Filters', 'Fiscal year', scope.fy], ['Filters', 'Quarter', scope.quarter], ['Filters', 'Presenter', scope.presenter], ['Report', 'Generated at', generatedAt.toISOString()],
    ['Summary', 'Events', stats.eventCount], ['Summary', 'Enablement plans', stats.enablementPlanCount], ['Summary', 'Total Attendees', stats.attendees.total], ['Summary', 'Unique Attendees', stats.attendees.unique], ['Summary', 'Hands-on attendees', stats.attendees.handsOn], ['Summary', 'Badged attendees', stats.attendees.badgedAttendees], ['Summary', 'Total badges', stats.attendees.totalBadges],
    ['Scores', 'NPS', stats.nps], ['Scores', 'CSAT', stats.csat], ['Scores', 'Better equipped', stats.betterEquipped],
    ...stats.eventsByRegion.flatMap(r => [['Region', `${r.region}: events`, r.total], ['Region', `${r.region}: in person`, r.inPerson], ['Region', `${r.region}: virtual`, r.virtual]]),
    ...stats.presenterStats.flatMap(p => [['Presenter', `${p.name}: sessions`, p.sessionCount], ['Presenter', `${p.name}: attendance`, p.totalAttendees], ['Presenter', `${p.name}: badges`, p.totalBadges]]),
    ...(stats.sessionDetails ?? []).map(s => ['Presentation', s.presentationName, s.timesPresented]),
  ];
  return '\uFEFF' + rows.map(row => row.map(value => {
    let text = String(value);
    if (typeof value === 'string' && /^[\s]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
}
export async function sharedStatsCsv(share: StatsShare) {
  return statsCsv(await getEventStats(share.fy, share.quarter, share.presenter), share);
}
