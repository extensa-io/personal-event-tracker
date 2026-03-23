import { ObjectId } from 'mongodb';

export interface IPlanAttendee {
  attendeeId: ObjectId;
  name: string;
  email: string;
  eventIds: ObjectId[];
  badges: string[];
  score: number;
  hybrid: boolean;
}

export interface IPlanStats {
  /** Average NPS across events that have an NPS score entered (>0). */
  nps: number | null;
  /** Average CSAT across events that have a CSAT score entered (>0). */
  csat: number | null;
  /** Average betterEquipped across events that have the score entered (>0). */
  betterEquipped: number | null;
  /** Event counts used for each average. */
  npsEventCount: number;
  csatEventCount: number;
  betterEquippedEventCount: number;
}

export interface IEnablementPlan {
  _id?: ObjectId;
  name: string;
  eventIds: ObjectId[];
  planAttendees?: IPlanAttendee[];
  stats?: IPlanStats;
  reportToken?: string;
  createdAt: Date;
}
