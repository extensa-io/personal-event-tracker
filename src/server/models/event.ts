import { ObjectId } from 'mongodb';
import {ISession} from "./session";
import {EventStatus, EventType, Region} from "@/server/models/enums";

export interface IZoomStats {
  effectiveWindow: { start: string; end: string };
  totalParticipants: number;
  meaningfulEngagement: number;
  premiumEngagement: number;
  attendanceRate: number;
  importedAt: string;
}

export interface IEventAttendee {
  attendeeId: ObjectId;
  engagement: 'premium' | 'meaningful' | 'low' | 'registered';
}

export interface IEvent{
  _id?: ObjectId;
  name: string;
  type: EventType;
  status: EventStatus;
  duration?: {
    hours: number;
    minutes: number;
  };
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
      badgesFromAttendees?: number;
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
  zoomStats?: IZoomStats;
}
