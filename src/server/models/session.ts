import { ObjectId } from 'mongodb';
import { IPresentation } from '@/server/models/presentation';

export interface ISession {
  _id?: ObjectId;
  presentation: IPresentation;
  link: string;
  badges: [{
    name: string;
    link: string;
    totalEarned: number;
  }]
}
