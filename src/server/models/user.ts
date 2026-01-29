import { ObjectId } from 'mongodb';

export enum UserRole {
  Viewer = 'viewer',
  Editor = 'editor',
  Admin = 'admin'
}

export interface IUser {
  _id?: ObjectId;
  email: string;
  name: string;
  role: UserRole;
  createdAt: Date;
  lastLoginAt: Date;
}
