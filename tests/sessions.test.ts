import { describe, it, expect, beforeEach } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader, seedTestPresentations, seedTestPresenters } from './helpers';
import { POST as CREATE_EVENT } from '@/app/api/events/route';
import { GET as GET_SESSIONS } from '@/app/api/events/[id]/sessions/route';
import {
  GET as GET_SESSION,
  PUT as UPDATE_SESSION,
  DELETE as DELETE_SESSION,
} from '@/app/api/events/[id]/sessions/[sessionId]/route';
import { EventType, EventStatus, PresenterName, PresenterRole, Region } from '@/server/models/enums';

const VALID_PRESENTATION = 'MongoDB Overview';
const VALID_PRESENTER = {
  name: PresenterName.NestorDaza,
  role: PresenterRole.DeveloperAdvocate,
};

const VALID_SESSION = {
  presentationName: VALID_PRESENTATION,
  presenter: VALID_PRESENTER,
  link: 'https://example.com/session1',
  badges: [
    { name: 'Atlas Fundamentals', link: 'https://learn.mongodb.com/badge1', totalEarned: 45 },
  ],
};

describe('Sessions API', () => {
  let apiKey: string;
  let eventId: string;
  let sessionId: string;

  beforeEach(async () => {
    apiKey = await createTestApiKey();
    await seedTestPresentations();
    await seedTestPresenters();

    const createEventRequest = createMockRequest('/api/events', {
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
    const eventResponse = await CREATE_EVENT(createEventRequest);
    const event = await eventResponse.json();
    eventId = event._id;
    sessionId = event.sessions[0]._id;
  });

  describe('GET /api/events/:id/sessions', () => {
    it('should return sessions for an event', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_SESSIONS(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toHaveLength(1);
      expect(body[0].presentation.name).toBe(VALID_PRESENTATION);
    });

    it('should return 404 for non-existent event', async () => {
      const request = createMockRequest('/api/events/507f1f77bcf86cd799439011/sessions', {
        headers: authHeader(apiKey),
      });
      const response = await GET_SESSIONS(request, {
        params: Promise.resolve({ id: '507f1f77bcf86cd799439011' }),
      });
      const body = await response.json();

      expect(response.status).toBe(404);
      expect(body.error).toBe('Event not found');
    });
  });

  describe('GET /api/events/:id/sessions/:sessionId', () => {
    it('should return session by ID', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions/${sessionId}`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.presentation.name).toBe(VALID_PRESENTATION);
      expect(body.presenter.name).toBe(VALID_PRESENTER.name);
    });

    it('should return 404 for non-existent session', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions/507f1f77bcf86cd799439011`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId: '507f1f77bcf86cd799439011' }),
      });
      const body = await response.json();

      expect(response.status).toBe(404);
      expect(body.error).toBe('Session not found');
    });
  });

  describe('PUT /api/events/:id/sessions/:sessionId', () => {
    it('should update a session link', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions/${sessionId}`, {
        method: 'PUT',
        headers: authHeader(apiKey),
        body: { link: 'https://updated-link.com' },
      });
      const response = await UPDATE_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.link).toBe('https://updated-link.com');
    });
  });

  describe('DELETE /api/events/:id/sessions/:sessionId', () => {
    it('should delete a session', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions/${sessionId}`, {
        method: 'DELETE',
        headers: authHeader(apiKey),
      });
      const response = await DELETE_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);

      const getRequest = createMockRequest(`/api/events/${eventId}/sessions/${sessionId}`, {
        headers: authHeader(apiKey),
      });
      const getResponse = await GET_SESSION(getRequest, {
        params: Promise.resolve({ id: eventId, sessionId }),
      });
      expect(getResponse.status).toBe(404);
    });
  });
});
