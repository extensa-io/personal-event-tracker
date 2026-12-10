import { ObjectId } from 'mongodb';
import {ISession} from "./session";
import {EventStatus, EventType, Region} from "@/server/models/enums";

export interface IZoomStats {
  effectiveWindow: { start: string; end: string } | null;
  durationMinutes?: number;
  reportedParticipants?: number;
  /** Raw CSV connection rows, including staff and reconnects. */
  totalParticipants: number;
  /** Unique non-staff identities used for the Zoom premium rate. */
  analyzedParticipants?: number;
  windowSource?: 'participant-arrival-wave' | 'duration-only';
  warnings?: string[];
  meaningfulEngagement: number;
  premiumEngagement: number;
  /** Zoom-only premium percentage, before badge promotions (legacy field name). */
  attendanceRate: number;
  importedAt: string;
}

export interface IEventAttendee {
  attendeeId: ObjectId;
  engagement: 'premium' | 'meaningful' | 'low' | 'registered';
}

// Badge earner whose email fuzzy-matched an attendee (60–84% confidence).
// Stored on the event for manual review.
export interface IPossibleMatch {
  badgedUserName: string;
  badgedUserEmails: string[];
  badges: string[];
  attendeeId: string;
  attendeeName: string;
  attendeeEmail: string;
  confidence: number; // 0–100
}

// Strong fuzzy match blocked because one or more emails are owned by another profile.
export interface IBadgeEmailConflict {
  name: string;
  emails: string[];
  badges: string[];
  attendeeId: string;
  attendeeName: string;
  attendeeEmail: string;
  confidence: number;
  conflicts: { email: string; ownedBy: string }[];
}

// Badge earner with no attendee match (<60% confidence or no name match).
export interface IUnlinkedEarner {
  name: string;
  emails: string[];
  badges: string[];
}

// A possible match the user explicitly rejected ("not the same person"). Kept on
// the event so badge sync never re-suggests that (earner email → attendee) pair.
export interface IRejectedMatch {
  attendeeId: string;
  earnerEmail: string;
}

// Event-scoped human attribution for a badge earner identity. `null` means the
// person is confirmed not to be on this event's attendee roster.
export interface IBadgeEarnerAssignment {
  emails: string[];
  attendeeId: string | null;
}

export interface IBadgeDuplicateReviewGroup {
  attendeeId: string;
  attendeeName: string;
  earners: { name: string; emails: string[]; badges: string[]; assignedAttendeeId?: string | null; hasAssignment?: boolean }[];
}

export interface IEvent{
  _id?: ObjectId;
  name: string;
  type: EventType;
  status: EventStatus;
  startTime?: string; // Legacy field; ignored by Zoom analysis.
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
      /**
       * Marks `total` as hand-entered. When set, no write path recomputes it —
       * see resolveAttendeeTotal. Used for legacy events whose attendance was
       * recorded before any roster, Zoom or badge data existed, and as a manual
       * override for any event where the derived figure is wrong.
       */
      totalIsManual?: boolean;
      /** Attendees (checked-in or Zoom) who earned ≥1 badge. Primary metric. */
      badgedAttendees: number;
      /** Total badges earned from the skills-platform link (includes post-event earners). */
      totalBadges: number;
      /** Badges earned specifically by confirmed attendees (intersection). */
      badgesByAttendees?: number;
    }
    reviews: [
      {
        attendee: {
          name: string;
          email: string;
          company: string;
        };
        text: string;
        sourceText?: string;
        sessionTitle?: string;
      }
    ];
    insights: [
      {
        name: string;
        email: string;
        text: string;
        evidenceCount?: number;
        category?: 'strength' | 'improvement';
      }
    ]
  };
  files: [{
    name: string;
    link: string;
  }];
  sessions: [ISession];
  eventAttendees?: IEventAttendee[];
  /** Provenance of eventAttendees. Missing on legacy events whose source cannot be proven. */
  attendeeListSource?: 'imported' | 'badge-derived' | 'no-roster' | 'unknown';
  /** Legacy compatibility flag; new writes should use attendeeListSource. */
  attendeeListImported?: boolean;
  badgedUsers?: { name: string; emails: string[]; badges: string[] }[];
  zoomStats?: IZoomStats;
  /** Badge earners whose name fuzzy-matched an attendee (60–84%). Awaiting manual review. */
  possibleMatches?: IPossibleMatch[];
  /** Strong matches blocked because their email is owned by a different profile. */
  badgeEmailConflicts?: IBadgeEmailConflict[];
  /** Different earner identities sharing attendee emails; human review required. */
  badgeDuplicateReviewGroups?: IBadgeDuplicateReviewGroup[];
  /** Badge earners with no attendee match. Earned via shared link, not confirmed attendees. */
  unlinkedEarners?: IUnlinkedEarner[];
  /** (earner email → attendee) pairs the user rejected; never re-suggested as possible matches. */
  rejectedMatches?: IRejectedMatch[];
  /** Human-reviewed per-event attribution for earners whose emails collide on one attendee. */
  badgeEarnerAssignments?: IBadgeEarnerAssignment[];
  /** Optimistic revision used by audited attendee reconciliation. */
  attendeeIdentityRevision?: number;
}
