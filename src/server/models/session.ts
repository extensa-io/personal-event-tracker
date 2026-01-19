import { ObjectId } from 'mongodb';

export interface ISession {
  _id?: ObjectId;
  /** Must match a valid Presentation name from the presentations collection */
  name: string;
  link: string;
  badges: [{
    name: string;
    link: string;
    totalEarned: number;
  }]
}