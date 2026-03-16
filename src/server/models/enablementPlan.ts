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

export interface IEnablementPlan {
  _id?: ObjectId;
  name: string;
  eventIds: ObjectId[];
  planAttendees?: IPlanAttendee[];
  reportToken?: string;
  createdAt: Date;
}
