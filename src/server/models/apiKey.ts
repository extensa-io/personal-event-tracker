import { ObjectId } from 'mongodb';

export interface IApiKey {
  _id?: ObjectId;
  name: string;
  keyHash: string;
  createdAt: Date;
  lastUsedAt?: Date;
  isActive: boolean;
}
