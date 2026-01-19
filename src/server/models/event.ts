import { ObjectId } from 'mongodb';
import {ISession} from "./session";

export interface IEvent{
  _id?: ObjectId;
  name: string;
  location: {
    city: string;
    country: string;
  }
  language: string;
  date: string;
  landingPage: string;
  report: {
    nps: number;
    csat: number;
    attendees: {
      total: number;
      badged: number;
    }
    reviews: [
      {
        attendee: {
          name: string;
          email: string;
          company: string;
        };
        text: string;
      }
    ]
  }
  files: [{
    name: string;
    link: string;
  }];
  sessions: [ISession]
}
