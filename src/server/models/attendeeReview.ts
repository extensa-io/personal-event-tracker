import type { ObjectId } from 'mongodb';
import type { IAttendeeMergePreview } from './attendee';

export type ReviewAction = 'same-person' | 'event-attribution' | 'different-people' | 'off-roster' | 'defer' | 'not-duplicate';
export type ReviewKind = 'ownership-conflict' | 'duplicate-profile' | 'uncertain-identity';
export interface ReviewCandidate {
  id: string;
  name: string;
  emails: string[];
  company: string;
  onRoster: boolean;
  evidence: string[];
}
export interface ReviewCase {
  key: string;
  kind: ReviewKind;
  eventId?: string;
  eventName?: string;
  name: string;
  emails: string[];
  badges: string[];
  candidates: ReviewCandidate[];
  candidateLimitReached: boolean;
  fingerprint: string;
  priority: number;
  warnings: string[];
}
export interface IAttendeeReview {
  _id?: ObjectId;
  key: string;
  revision: number;
  status: 'pending' | 'decided';
  case: ReviewCase;
  action: ReviewAction;
  selectedAttendeeIds: string[];
  mergePreview?: IAttendeeMergePreview;
  inputDigest: string;
  actorId: string;
  reason?: string;
  createdAt: Date;
  decidedAt?: Date;
  idempotencyKey?: string;
  canonicalId?: ObjectId;
  /** Immutable repair scope captured with the decision, retained for idempotent retries. */
  projectionEventIds?: string[];
  pendingProjectionEventIds?: string[];
  projectionPlanIds?: string[];
  pendingProjectionPlanIds?: string[];
  /** Scope is explicit: a global identity denial never asserts event attendance. */
  scope: 'global' | 'event' | 'review';
}
export interface IGlobalIdentityDenial {
  _id?: ObjectId;
  attendeeIds: ObjectId[];
  emails: string[];
  reviewId: ObjectId;
  actorId: string;
  reason: string;
  createdAt: Date;
}
export interface ReviewPreviewDTO {
  id: string;
  revision: number;
  action: ReviewAction;
  inputDigest: string;
  selectedAttendeeIds: string[];
  case: ReviewCase;
  impact: { aliases: string[]; events: number; plans: number; histories: number; blockers: string[] };
  explanation: string;
}
