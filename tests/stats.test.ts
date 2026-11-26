import { describe, it, expect, beforeEach } from 'vitest';
import { getDb } from '@/lib/db';
import { getEventStats } from '@/lib/stats';
import { seedTestPresentations, seedTestPresenters } from './helpers';
import { EventType, EventStatus, PresenterName, PresenterRole, Region } from '@/server/models/enums';

describe('Stats', () => {
  beforeEach(async () => {
    await seedTestPresentations();
    await seedTestPresenters();
  });

  describe('getEventStats', () => {
    it('should return zero stats when no events exist', async () => {
      const stats = await getEventStats('FY25');

      expect(stats.nps).toBe(0);
      expect(stats.csat).toBe(0);
      expect(stats.betterEquipped).toBe(0);
      expect(stats.attendees.total).toBe(0);
      expect(stats.attendees.badgedAttendees).toBe(0);
      expect(stats.attendees.totalBadges).toBe(0);
      expect(stats.eventCount).toBe(0);
      expect(stats.presenterStats).toEqual([]);
    });

    it('should calculate stats for a single event', async () => {
      const db = await getDb();
      await db.collection('events').insertOne({
        name: 'Test Event',
        period: { date: '2024-06-10', fiscalYear: 'FY25', quarter: 'Q4' },
        type: EventType.Webinar,
        status: EventStatus.Completed,
        location: { city: 'NYC', country: 'USA', region: Region.AMER },
        report: {
          nps: 80,
          csat: 90,
          betterEquipped: 85,
          attendees: {
            total: 100,
            badgedAttendees: 75,
            totalBadges: 150,
          },
        },
        sessions: [
          {
            presentation: {
              _id: '507f1f77bcf86cd799439011',
              name: 'MongoDB Overview',
            },
            presenter: {
              name: PresenterName.NestorDaza,
              role: PresenterRole.DeveloperAdvocate,
            },
            link: 'https://example.com/session1',
            badges: [
              { name: 'Badge 1', link: 'https://example.com/badge1', totalEarned: 50 },
              { name: 'Badge 2', link: 'https://example.com/badge2', totalEarned: 30 },
            ],
          },
        ],
      });

      const stats = await getEventStats('FY25');

      expect(stats.nps).toBe(80);
      expect(stats.csat).toBe(90);
      expect(stats.betterEquipped).toBe(85);
      expect(stats.attendees.total).toBe(100);
      expect(stats.attendees.badgedAttendees).toBe(75);
      expect(stats.attendees.totalBadges).toBe(150);
      expect(stats.eventCount).toBe(1);
      expect(stats.presenterStats).toHaveLength(1);
      expect(stats.presenterStats[0]).toEqual({
        name: PresenterName.NestorDaza,
        role: PresenterRole.DeveloperAdvocate,
        sessionCount: 1,
        presented: { timesPresented: 1, inPerson: 1, virtual: 0 },
        totalBadges: 80,
        avgBadgesPerSession: 80,
        totalAttendees: 100,
        badgedAttendees: 75,
      });
    });

    it('should calculate averages across multiple events', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'Event 1',
          period: { date: '2024-06-10', fiscalYear: 'FY25', quarter: 'Q4' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          report: {
            nps: 80,
            csat: 90,
            betterEquipped: 85,
            attendees: { total: 100, badgedAttendees: 75, totalBadges: 150 },
          },
          sessions: [],
        },
        {
          name: 'Event 2',
          period: { date: '2024-07-15', fiscalYear: 'FY25', quarter: 'Q4' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          report: {
            nps: 60,
            csat: 70,
            betterEquipped: 75,
            attendees: { total: 50, badgedAttendees: 25, totalBadges: 50 },
          },
          sessions: [],
        },
      ]);

      const stats = await getEventStats('FY25');

      expect(stats.nps).toBe(70); // (80 + 60) / 2 = 70
      expect(stats.csat).toBe(80); // (90 + 70) / 2 = 80
      expect(stats.betterEquipped).toBe(80); // (85 + 75) / 2 = 80
      expect(stats.attendees.total).toBe(150); // 100 + 50
      expect(stats.attendees.badgedAttendees).toBe(100); // 75 + 25
      expect(stats.attendees.totalBadges).toBe(200); // 150 + 50
      expect(stats.eventCount).toBe(2);
    });

    it('should only average events with values (not zeros)', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'Event 1',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          report: {
            nps: 80,
            csat: 90,
            betterEquipped: 0,
            attendees: { total: 100, badgedAttendees: 75, totalBadges: 150 },
          },
          sessions: [],
        },
        {
          name: 'Event 2',
          period: { date: '2024-07-15', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          report: {
            nps: 0,
            csat: 70,
            betterEquipped: 75,
            attendees: { total: 50, badgedAttendees: 25, totalBadges: 50 },
          },
          sessions: [],
        },
      ]);

      const stats = await getEventStats('FY25');

      expect(stats.nps).toBe(80); // Only Event 1 has NPS > 0
      expect(stats.csat).toBe(80); // (90 + 70) / 2
      expect(stats.betterEquipped).toBe(75); // Only Event 2 has betterEquipped > 0
    });

    it('should filter by fiscal year', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'FY25 Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          report: { nps: 80, attendees: { total: 100 } },
          sessions: [],
        },
        {
          name: 'FY24 Event',
          period: { date: '2023-06-10', fiscalYear: 'FY24' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          report: { nps: 60, attendees: { total: 50 } },
          sessions: [],
        },
      ]);

      const stats = await getEventStats('FY25');

      expect(stats.eventCount).toBe(1);
      expect(stats.nps).toBe(80);
      expect(stats.attendees.total).toBe(100);
    });

    it('should filter by quarter', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'Q4 Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25', quarter: 'Q4' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          report: { nps: 80, attendees: { total: 100 } },
          sessions: [],
        },
        {
          name: 'Q1 Event',
          period: { date: '2024-01-10', fiscalYear: 'FY25', quarter: 'Q1' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          report: { nps: 60, attendees: { total: 50 } },
          sessions: [],
        },
      ]);

      const stats = await getEventStats('FY25', 'Q4');

      expect(stats.eventCount).toBe(1);
      expect(stats.nps).toBe(80);
      expect(stats.attendees.total).toBe(100);
    });

    it('should include all quarters when quarter is "All"', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'Q4 Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25', quarter: 'Q4' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          report: { nps: 80, attendees: { total: 100 } },
          sessions: [],
        },
        {
          name: 'Q1 Event',
          period: { date: '2024-01-10', fiscalYear: 'FY25', quarter: 'Q1' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          report: { nps: 60, attendees: { total: 50 } },
          sessions: [],
        },
      ]);

      const stats = await getEventStats('FY25', 'All');

      expect(stats.eventCount).toBe(2);
      expect(stats.attendees.total).toBe(150);
    });

    it('should handle events without report data', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'Event with report',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          report: { nps: 80, attendees: { total: 100 } },
          sessions: [],
        },
        {
          name: 'Event without report',
          period: { date: '2024-07-15', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          sessions: [],
        },
      ]);

      const stats = await getEventStats('FY25');

      expect(stats.eventCount).toBe(2);
      expect(stats.nps).toBe(80);
      expect(stats.attendees.total).toBe(100);
    });

    it('should aggregate presenter stats across multiple sessions', async () => {
      const db = await getDb();
      await db.collection('events').insertOne({
        name: 'Multi-Session Event',
        period: { date: '2024-06-10', fiscalYear: 'FY25' },
        type: EventType.IndustryEvent,
        status: EventStatus.Completed,
        location: { city: 'NYC', country: 'USA', region: Region.AMER },
        sessions: [
          {
            presentation: {
              _id: '507f1f77bcf86cd799439011',
              name: 'MongoDB Overview',
            },
            presenter: {
              name: PresenterName.NestorDaza,
              role: PresenterRole.DeveloperAdvocate,
            },
            badges: [
              { name: 'Badge 1', totalEarned: 50 },
              { name: 'Badge 2', totalEarned: 30 },
            ],
          },
          {
            presentation: {
              _id: '507f1f77bcf86cd799439012',
              name: 'Data Modeling and Schema Design Patterns for MongoDB',
            },
            presenter: {
              name: PresenterName.NestorDaza,
              role: PresenterRole.DeveloperAdvocate,
            },
            badges: [
              { name: 'Badge 3', totalEarned: 40 },
            ],
          },
          {
            presentation: {
              _id: '507f1f77bcf86cd799439013',
              name: 'Vector Search: Beginner to Pro',
            },
            presenter: {
              name: PresenterName.HubertNguyen,
              role: PresenterRole.SolutionArchitect,
            },
            badges: [
              { name: 'Badge 4', totalEarned: 60 },
            ],
          },
        ],
      });

      const stats = await getEventStats('FY25');

      expect(stats.presenterStats).toHaveLength(2);

      // Néstor should have 2 sessions, 120 total badges (50+30+40), avg 60
      const nestor = stats.presenterStats.find(p => p.name === PresenterName.NestorDaza);
      expect(nestor).toEqual({
        name: PresenterName.NestorDaza,
        role: PresenterRole.DeveloperAdvocate,
        sessionCount: 2,
        presented: { timesPresented: 2, inPerson: 2, virtual: 0 },
        totalBadges: 120,
        avgBadgesPerSession: 60,
        totalAttendees: 0,
        badgedAttendees: 0,
      });

      // Hubert should have 1 session, 60 total badges, avg 60
      const hubert = stats.presenterStats.find(p => p.name === PresenterName.HubertNguyen);
      expect(hubert).toEqual({
        name: PresenterName.HubertNguyen,
        role: PresenterRole.SolutionArchitect,
        sessionCount: 1,
        presented: { timesPresented: 1, inPerson: 1, virtual: 0 },
        totalBadges: 60,
        avgBadgesPerSession: 60,
        totalAttendees: 0,
        badgedAttendees: 0,
      });
    });

    it('should sort presenter stats by total badges descending', async () => {
      const db = await getDb();
      await db.collection('events').insertOne({
        name: 'Test Event',
        period: { date: '2024-06-10', fiscalYear: 'FY25' },
        type: EventType.Webinar,
        status: EventStatus.Completed,
        location: { city: 'NYC', country: 'USA', region: Region.AMER },
        sessions: [
          {
            presentation: { _id: '507f1f77bcf86cd799439011', name: 'MongoDB Overview' },
            presenter: { name: PresenterName.NestorDaza, role: PresenterRole.DeveloperAdvocate },
            badges: [{ name: 'Badge 1', totalEarned: 100 }],
          },
          {
            presentation: { _id: '507f1f77bcf86cd799439012', name: 'Data Modeling and Schema Design Patterns for MongoDB' },
            presenter: { name: PresenterName.HubertNguyen, role: PresenterRole.SolutionArchitect },
            badges: [{ name: 'Badge 2', totalEarned: 150 }],
          },
          {
            presentation: { _id: '507f1f77bcf86cd799439013', name: 'Vector Search: Beginner to Pro' },
            presenter: { name: PresenterName.DianaEsteves, role: PresenterRole.DeveloperAdvocate },
            badges: [{ name: 'Badge 3', totalEarned: 75 }],
          },
        ],
      });

      const stats = await getEventStats('FY25');

      expect(stats.presenterStats).toHaveLength(3);
      expect(stats.presenterStats[0].name).toBe(PresenterName.HubertNguyen);
      expect(stats.presenterStats[0].totalBadges).toBe(150);
      expect(stats.presenterStats[1].name).toBe(PresenterName.NestorDaza);
      expect(stats.presenterStats[1].totalBadges).toBe(100);
      expect(stats.presenterStats[2].name).toBe(PresenterName.DianaEsteves);
      expect(stats.presenterStats[2].totalBadges).toBe(75);
    });

    it('should handle sessions without badges', async () => {
      const db = await getDb();
      await db.collection('events').insertOne({
        name: 'Test Event',
        period: { date: '2024-06-10', fiscalYear: 'FY25' },
        type: EventType.Webinar,
        status: EventStatus.Completed,
        location: { city: 'NYC', country: 'USA', region: Region.AMER },
        sessions: [
          {
            presentation: { _id: '507f1f77bcf86cd799439011', name: 'MongoDB Overview' },
            presenter: { name: PresenterName.NestorDaza, role: PresenterRole.DeveloperAdvocate },
            badges: [],
          },
        ],
      });

      const stats = await getEventStats('FY25');

      expect(stats.presenterStats).toHaveLength(1);
      expect(stats.presenterStats[0]).toEqual({
        name: PresenterName.NestorDaza,
        role: PresenterRole.DeveloperAdvocate,
        sessionCount: 1,
        presented: { timesPresented: 1, inPerson: 1, virtual: 0 },
        totalBadges: 0,
        avgBadgesPerSession: 0,
        totalAttendees: 0,
        badgedAttendees: 0,
      });
    });

    it('should aggregate presenter stats across multiple events', async () => {
      const db = await getDb();
      await db.collection('events').insertMany([
        {
          name: 'Event 1',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [
            {
              presentation: { _id: '507f1f77bcf86cd799439011', name: 'MongoDB Overview' },
              presenter: { name: PresenterName.NestorDaza, role: PresenterRole.DeveloperAdvocate },
              badges: [{ name: 'Badge 1', totalEarned: 50 }],
            },
          ],
        },
        {
          name: 'Event 2',
          period: { date: '2024-07-15', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { city: 'SF', country: 'USA', region: Region.AMER },
          sessions: [
            {
              presentation: { _id: '507f1f77bcf86cd799439012', name: 'Data Modeling and Schema Design Patterns for MongoDB' },
              presenter: { name: PresenterName.NestorDaza, role: PresenterRole.DeveloperAdvocate },
              badges: [{ name: 'Badge 2', totalEarned: 70 }],
            },
          ],
        },
      ]);

      const stats = await getEventStats('FY25');

      expect(stats.presenterStats).toHaveLength(1);
      expect(stats.presenterStats[0]).toEqual({
        name: PresenterName.NestorDaza,
        role: PresenterRole.DeveloperAdvocate,
        sessionCount: 2,
        presented: { timesPresented: 2, inPerson: 2, virtual: 0 },
        totalBadges: 120,
        avgBadgesPerSession: 60,
        totalAttendees: 0,
        badgedAttendees: 0,
      });
    });
  });
});
