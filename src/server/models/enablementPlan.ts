import { ObjectId } from 'mongodb';

export interface IEnablementPlan {
  _id?: ObjectId;
  name: string;
  eventIds: ObjectId[];
  createdAt: Date;
}
