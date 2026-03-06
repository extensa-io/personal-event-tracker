import { ObjectId } from 'mongodb';
import {ISession} from "./session";
import {EventStatus, EventType, Region} from "@/server/models/enums";

export interface IEventAttendee {
  attendeeId: ObjectId;
  status: 'checked_in' | 'registered';
}

export interface IEvent{
  _id?: ObjectId;
  name: string;
  type: EventType;
  status: EventStatus;
  location: {
    virtual: boolean;
    city: string;
    country: string;
    region: Region;
  };
  language: string;
  period: {
    date: string;
    fiscalYear: string;
    quarter: string;
  };
  landingPage: string;
  report: {
    nps: number;
    csat: number;
    betterEquipped: number;
    attendees: {
      total: number;
      badged: number;
      badges: number;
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
    ];
    insights: [
      {
        name: string;
        email: string;
        text: string;
      }
    ]
  };
  files: [{
    name: string;
    link: string;
  }];
  sessions: [ISession];
  eventAttendees?: IEventAttendee[];
  badgedUsers?: [{
    name: string;
    email: string;
    badges: string[];
  }];
}
