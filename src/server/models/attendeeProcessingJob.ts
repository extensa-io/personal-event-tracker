import type { ObjectId } from 'mongodb';
import type { BadgeSyncResult } from '@/lib/badgeSync';

export interface ProcessingItem {
  eventId: string;
  state: 'pending' | 'running' | 'complete' | 'skipped' | 'failed' | 'cancelled';
  attempts: number;
  error?: string;
  beforeBadges?: number;
  result?: BadgeSyncResult;
  finishedAt?: Date;
}
export interface IAttendeeProcessingJob {
  _id: ObjectId;
  actorId: string;
  requestDigest: string;
  kind: 'badge-refresh' | 'history-backfill';
  migrationApprovalId?: string;
  state: 'dispatching' | 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  items: ProcessingItem[];
  generation: number;
  cursor: number;
  cancelRequested: boolean;
  lease?: string;
  leaseUntil?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
  finishedAt?: Date;
}
