import { ObjectId } from 'mongodb';

export interface IPresentation {
  _id?: ObjectId;
  name: string;
  isActive?: boolean;
  createdAt?: Date;
}
