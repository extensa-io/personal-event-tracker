import { ObjectId } from 'mongodb';

export interface ISession {
  _id?: ObjectId;
  name: string;
  link: string;
  badges: [{
    name: string;
    link: string;
    totalEarned: number;
  }]
}