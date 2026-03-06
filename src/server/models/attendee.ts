import { ObjectId } from 'mongodb';

export interface IAttendee {
  _id?: ObjectId;
  name: string;
  emails: string[];
  company: string;
  jobTitle: string;
}
