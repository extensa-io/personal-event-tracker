import { describe, it, expect, beforeEach } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader, seedTestPresentations, seedTestPresenters } from './helpers';
import { GET, POST } from '@/app/api/events/route';
import { POST as CREATE_PRESENTER } from '@/app/api/presenters/route';
import {
  GET as GET_BY_ID,
  PUT,
  DELETE,
} from '@/app/api/events/[id]/route';
import { EventType, EventStatus, PresenterName, PresenterRole, Region } from '@/server/models/enums';
import { getCurrentFiscalYear, getCurrentQuarter } from '@/lib/fiscal-year';

const VALID_PRESENTATION = 'MongoDB Overview';
const VALID_PRESENTER = {
  name: PresenterName.NestorDaza,
  role: PresenterRole.DeveloperAdvocate,
};

const VALID_SESSION = {
  presentationName: VALID_PRESENTATION,
  presenter: VALID_PRESENTER,
  link: 'https://example.com/session',
  badges: [{ name: 'Test Badge', link: 'https://example.com/badge', totalEarned: 10 }],
};

describe('Events API', () => {
  let apiKey: string;

  beforeEach(async () => {
    apiKey = await createTestApiKey();
    await seedTestPresentations();
    await seedTestPresenters();
  });

  describe('GET /api/events', () => {
    it('should return empty array when no events exist', async () => {
      const request = createMockRequest('/api/events', {
        headers: authHeader(apiKey),
      });
      const response = await GET(request);
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toEqual([]);
    });

    it('should return all events', async () => {
      const createRequest = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [VALID_SESSION],
        },
      });
      await POST(createRequest);

      const request = createMockRequest('/api/events', {
        headers: authHeader(apiKey),
      });
      const response = await GET(request);
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toHaveLength(1);
      expect(body[0].name).toBe('Test Event');
    });
  });

  describe('POST /api/events', () => {
    it('should create a new event with sessions', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'MongoDB World 2024',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.IndustryEvent,
          status: EventStatus.Scheduled,
          location: { city: 'New York', country: 'USA', region: Region.AMER },
          language: 'English',
          sessions: [VALID_SESSION],
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.name).toBe('MongoDB World 2024');
      expect(body.type).toBe(EventType.IndustryEvent);
      expect(body.status).toBe(EventStatus.Scheduled);
      expect(body._id).toBeDefined();
      expect(body.sessions).toHaveLength(1);
      expect(body.sessions[0].presentation.name).toBe(VALID_PRESENTATION);
      expect(body.sessions[0].presenter.name).toBe(VALID_PRESENTER.name);
    });

    it('should reject event without name', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { period: { date: '2024-06-10', fiscalYear: 'FY25' }, type: EventType.Webinar, sessions: [VALID_SESSION] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Name and period.date are required');
    });

    it('should reject event without period', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', type: EventType.Webinar, sessions: [VALID_SESSION] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Name and period.date are required');
    });

    it('should default fiscalYear and quarter to the current period', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10' },
          type: EventType.Webinar,
          status: EventStatus.Completed,
          location: { region: Region.AMER },
          sessions: [VALID_SESSION],
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.period.fiscalYear).toBe(getCurrentFiscalYear());
      expect(body.period.quarter).toBe(getCurrentQuarter());
    });

    it('should reject event without type', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', period: { date: '2024-06-10', fiscalYear: 'FY25' }, sessions: [VALID_SESSION] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Event type is required');
    });

    it('should reject event with invalid type', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', period: { date: '2024-06-10', fiscalYear: 'FY25' }, type: 'Invalid Type', sessions: [VALID_SESSION] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Invalid event type');
    });

    it('should reject event without status', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', period: { date: '2024-06-10', fiscalYear: 'FY25' }, type: EventType.Webinar, location: { city: 'NYC', country: 'USA', region: Region.AMER }, sessions: [VALID_SESSION] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Event status is required');
    });

    it('should reject event with invalid status', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', period: { date: '2024-06-10', fiscalYear: 'FY25' }, type: EventType.Webinar, status: 'Invalid Status', location: { city: 'NYC', country: 'USA', region: Region.AMER }, sessions: [VALID_SESSION] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Invalid event status');
    });

    it('should reject event without sessions', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', period: { date: '2024-06-10', fiscalYear: 'FY25' }, type: EventType.Webinar, status: EventStatus.Scheduled, location: { city: 'NYC', country: 'USA', region: Region.AMER } },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('At least one session is required');
    });

    it('should reject event with empty sessions array', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', period: { date: '2024-06-10', fiscalYear: 'FY25' }, type: EventType.Webinar, status: EventStatus.Scheduled, location: { city: 'NYC', country: 'USA', region: Region.AMER }, sessions: [] },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('At least one session is required');
    });

    it('should reject event with session missing presentation name', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [{ presenter: VALID_PRESENTER }],
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Session 1: Presentation name is required');
    });

    it('should reject event with session missing presenter', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [{ presentationName: VALID_PRESENTATION }],
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Session 1: Presenter name and role are required');
    });

    it('should reject event with session having invalid presenter name', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [{
            presentationName: VALID_PRESENTATION,
            presenter: { name: 'Invalid Name', role: VALID_PRESENTER.role },
          }],
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Session 1: Invalid presenter name');
    });

    it('accepts a presenter created on the fly via /api/presenters', async () => {
      const newName = 'Brand New Presenter';

      // Not in the catalog yet, so the event is rejected.
      const before = await POST(createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [{
            presentationName: VALID_PRESENTATION,
            presenter: { name: newName, role: PresenterRole.SolutionArchitect },
          }],
        },
      }));
      expect(before.status).toBe(400);

      await CREATE_PRESENTER(createMockRequest('/api/presenters', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: newName, role: PresenterRole.SolutionArchitect },
      }));

      const after = await POST(createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [{
            presentationName: VALID_PRESENTATION,
            presenter: { name: newName, role: PresenterRole.SolutionArchitect },
          }],
        },
      }));
      const body = await after.json();

      expect(after.status).toBe(201);
      expect(body.sessions[0].presenter.name).toBe(newName);
    });

    it('should reject event with session having invalid presentation', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [{
            presentationName: 'Invalid Presentation',
            presenter: VALID_PRESENTER,
          }],
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Session 1: Invalid presentation name');
    });
  });

  describe('GET /api/events/:id', () => {
    it('should return event by ID', async () => {
      const createRequest = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Test Event',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [VALID_SESSION],
        },
      });
      const createResponse = await POST(createRequest);
      const created = await createResponse.json();

      const request = createMockRequest(`/api/events/${created._id}`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_BY_ID(request, {
        params: Promise.resolve({ id: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.name).toBe('Test Event');
    });

    it('should return 404 for non-existent event', async () => {
      const request = createMockRequest('/api/events/507f1f77bcf86cd799439011', {
        headers: authHeader(apiKey),
      });
      const response = await GET_BY_ID(request, {
        params: Promise.resolve({ id: '507f1f77bcf86cd799439011' }),
      });
      const body = await response.json();

      expect(response.status).toBe(404);
      expect(body.error).toBe('Event not found');
    });
  });

  describe('PUT /api/events/:id', () => {
    it('should update an event', async () => {
      const createRequest = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'Original Name',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [VALID_SESSION],
        },
      });
      const createResponse = await POST(createRequest);
      const created = await createResponse.json();

      const request = createMockRequest(`/api/events/${created._id}`, {
        method: 'PUT',
        headers: authHeader(apiKey),
        body: { name: 'Updated Name' },
      });
      const response = await PUT(request, {
        params: Promise.resolve({ id: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.name).toBe('Updated Name');
      expect(body.period.date).toBe('2024-06-10');
    });
  });

  describe('DELETE /api/events/:id', () => {
    it('should delete an event', async () => {
      const createRequest = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'To Delete',
          period: { date: '2024-06-10', fiscalYear: 'FY25' },
          type: EventType.Webinar,
          status: EventStatus.Scheduled,
          location: { city: 'NYC', country: 'USA', region: Region.AMER },
          sessions: [VALID_SESSION],
        },
      });
      const createResponse = await POST(createRequest);
      const created = await createResponse.json();

      const request = createMockRequest(`/api/events/${created._id}`, {
        method: 'DELETE',
        headers: authHeader(apiKey),
      });
      const response = await DELETE(request, {
        params: Promise.resolve({ id: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);

      const getRequest = createMockRequest(`/api/events/${created._id}`, {
        headers: authHeader(apiKey),
      });
      const getResponse = await GET_BY_ID(getRequest, {
        params: Promise.resolve({ id: created._id }),
      });
      expect(getResponse.status).toBe(404);
    });
  });
});
