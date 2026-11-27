import { ObjectId } from 'mongodb';

export type AttendeeStatus = 'active' | 'merged';

export interface IAttendeeEmailAlias {
  email: string;
  method: 'import' | 'manual' | 'exact-email-overlap';
  evidenceId?: string;
  confirmedAt: Date;
  confirmedBy?: string;
}

export interface IAttendee {
  _id?: ObjectId;
  name: string;
  emails: string[];
  company: string;
  jobTitle: string;
  status?: AttendeeStatus;
  mergedInto?: ObjectId;
  emailAliases?: IAttendeeEmailAlias[];
  nameVariants?: string[];
  revision?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IAttendeeMergePreview {
  attendeeIds: ObjectId[];
  canonicalId: ObjectId;
  aliases: string[];
  affectedEvents: number;
  affectedPlans: number;
  /** Histories retain source IDs; canonical reads resolve redirects immediately. */
  affectedHistoryRecords?: number;
  blockers: string[];
  revisionById: Record<string, number>;
  /** Private digest of event/plan review impact, checked again at confirmation. */
  impactDigest?: string;
}
