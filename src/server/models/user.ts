import { ObjectId } from 'mongodb';

export interface IUser {
  _id?: ObjectId;
  email: string;
  name: string;
  createdAt: Date;
  lastLoginAt: Date;
}
