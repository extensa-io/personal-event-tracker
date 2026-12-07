import { ObjectId } from 'mongodb';
import type { EngagementTier } from '@/lib/attendeeTotals';

/** Private, minimal source evidence. No failed/in-progress assessment records. */
export interface IEarnedBadgeSource {
  sourceId: string;
  provider: 'skills';
  accountId: string | null;
  templateId: string | null;
  name: string;
  email: string;
  badgeName: string;
  coursePath: string;
  earnedAt: Date | null;
  passed: true;
}

export interface IAttendeeIdentity {
  _id?: ObjectId;
  provider: 'skills';
  sourceKey: string;
  accountId: string | null;
  observedName: string;
  observedEmail: string;
  attendeeId: ObjectId | null;
  state: 'exact-email' | 'reviewed' | 'unresolved' | 'conflict';
}

export interface IBadgeDelivery {
  _id?: ObjectId;
  sourceKey: string;
  source: IEarnedBadgeSource;
  identityId: ObjectId;
}

export interface IParticipationEvidence {
  sourceKey: string;
  source: 'imported' | 'zoom' | 'badge-derived' | 'unknown';
  sourceAttendeeId: ObjectId;
  engagement: EngagementTier;
}

export interface IAttendeeParticipation {
  _id?: ObjectId;
  eventId: ObjectId;
  attendeeId: ObjectId;
  confirmed: boolean;
  /** Removed roster rows retain evidence but are not active participation. */
  active: boolean;
  engagement: EngagementTier;
  evidence: IParticipationEvidence[];
  revision: number;
}

export interface IAchievementObservation {
  deliveryId: ObjectId;
  eventId: ObjectId;
  sessionIds: ObjectId[];
  sourceAttendeeId: ObjectId;
  /** Event-only attribution is not a global identity confirmation. */
  attribution: 'exact-email' | 'event-assignment';
  earnedAt: Date | null;
}

export interface IAttendeeAchievement {
  _id?: ObjectId;
  attendeeId: ObjectId;
  definitionKey: string;
  badgeName: string;
  observations: IAchievementObservation[];
  revision: number;
}

export interface IEventEarnedObservation {
  deliveryId: ObjectId;
  definitionKey: string;
  badgeName: string;
  sessionIds: ObjectId[];
  /** Global identity owner, distinct from an event-local assignment. */
  ownerId: ObjectId | null;
  attributedAttendeeId: ObjectId | null;
  notOnRoster: boolean;
  sourceIdentityKey: string;
  staff: boolean;
}

export interface IAttendeeProjectionState {
  _id?: ObjectId; // event ID
  version: number;
  inputDigest: string;
  identityDigest: string;
  /** Version 1 scopes identity freshness to referenced IDs and observed alias owners. */
  identityDependencies?: { version: 1; attendeeIds: ObjectId[]; emails: string[]; sourceIdentityIds: ObjectId[] };
  /** Fingerprint of reviewed source policy at ingestion; absent before any decisions. */
  sourceDecisionDigest?: string;
  revision: number;
  generatedAt: Date;
  mode: 'shadow';
  earned: IEventEarnedObservation[];
  issues: { sourceId: string; code: string }[];
}
