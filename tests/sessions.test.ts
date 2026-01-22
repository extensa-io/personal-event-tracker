import { describe, it, expect, beforeEach } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader, seedTestPresentations } from './helpers';
import { POST as CREATE_EVENT } from '@/app/api/events/route';
import {
  GET as GET_SESSIONS,
  POST as CREATE_SESSION,
} from '@/app/api/events/[id]/sessions/route';
import {
  GET as GET_SESSION,
  PUT as UPDATE_SESSION,
  DELETE as DELETE_SESSION,
} from '@/app/api/events/[id]/sessions/[sessionId]/route';
import { PresenterName, PresenterRole } from '@/server/models/enums';

const VALID_PRESENTATION = 'MongoDB Overview';
const VALID_PRESENTER = {
  name: PresenterName.NestorDaza,
  role: PresenterRole.DeveloperAdvocate,
};

describe('Sessions API', () => {
  let apiKey: string;
  let eventId: string;

  beforeEach(async () => {
    apiKey = await createTestApiKey();
    await seedTestPresentations();

    const createEventRequest = createMockRequest('/api/events', {
      method: 'POST',
      headers: authHeader(apiKey),
      body: {
        name: 'Test Event',
        date: '2024-06-10',
        sessions: [],
      },
    });
    const eventResponse = await CREATE_EVENT(createEventRequest);
    const event = await eventResponse.json();
    eventId = event._id;
  });

  describe('GET /api/events/:id/sessions', () => {
    it('should return empty array when no sessions exist', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_SESSIONS(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toEqual([]);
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

  describe('POST /api/events/:id/sessions', () => {
    it('should create a new session with valid presentation and presenter', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          presentationName: VALID_PRESENTATION,
          presenter: VALID_PRESENTER,
          link: 'https://example.com/session1',
          badges: [
            { name: 'Atlas Fundamentals', link: 'https://learn.mongodb.com/badge1', totalEarned: 45 },
          ],
        },
      });
      const response = await CREATE_SESSION(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.presentation.name).toBe(VALID_PRESENTATION);
      expect(body.presentation._id).toBeDefined();
      expect(body.presenter.name).toBe(VALID_PRESENTER.name);
      expect(body.presenter.role).toBe(VALID_PRESENTER.role);
      expect(body._id).toBeDefined();
      expect(body.badges).toHaveLength(1);
    });

    it('should reject session without presentation name', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { presenter: VALID_PRESENTER, link: 'https://example.com' },
      });
      const response = await CREATE_SESSION(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Presentation name is required');
    });

    it('should reject session without presenter', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { presentationName: VALID_PRESENTATION, link: 'https://example.com' },
      });
      const response = await CREATE_SESSION(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Presenter name and role are required');
    });

    it('should reject session with invalid presentation name', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          presentationName: 'Invalid Presentation Name',
          presenter: VALID_PRESENTER,
          link: 'https://example.com',
        },
      });
      const response = await CREATE_SESSION(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Invalid presentation name');
    });

    it('should reject session with invalid presenter name', async () => {
      const request = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          presentationName: VALID_PRESENTATION,
          presenter: { name: 'Invalid Name', role: VALID_PRESENTER.role },
          link: 'https://example.com',
        },
      });
      const response = await CREATE_SESSION(request, {
        params: Promise.resolve({ id: eventId }),
      });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Invalid presenter name');
    });
  });

  describe('GET /api/events/:id/sessions/:sessionId', () => {
    it('should return session by ID', async () => {
      const createRequest = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          presentationName: VALID_PRESENTATION,
          presenter: VALID_PRESENTER,
          link: 'https://example.com',
        },
      });
      const createResponse = await CREATE_SESSION(createRequest, {
        params: Promise.resolve({ id: eventId }),
      });
      const created = await createResponse.json();

      const request = createMockRequest(`/api/events/${eventId}/sessions/${created._id}`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId: created._id }),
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
      const createRequest = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          presentationName: VALID_PRESENTATION,
          presenter: VALID_PRESENTER,
          link: 'https://example.com',
        },
      });
      const createResponse = await CREATE_SESSION(createRequest, {
        params: Promise.resolve({ id: eventId }),
      });
      const created = await createResponse.json();

      const request = createMockRequest(`/api/events/${eventId}/sessions/${created._id}`, {
        method: 'PUT',
        headers: authHeader(apiKey),
        body: { link: 'https://updated-link.com' },
      });
      const response = await UPDATE_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.link).toBe('https://updated-link.com');
    });
  });

  describe('DELETE /api/events/:id/sessions/:sessionId', () => {
    it('should delete a session', async () => {
      const createRequest = createMockRequest(`/api/events/${eventId}/sessions`, {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          presentationName: VALID_PRESENTATION,
          presenter: VALID_PRESENTER,
          link: 'https://example.com',
        },
      });
      const createResponse = await CREATE_SESSION(createRequest, {
        params: Promise.resolve({ id: eventId }),
      });
      const created = await createResponse.json();

      const request = createMockRequest(`/api/events/${eventId}/sessions/${created._id}`, {
        method: 'DELETE',
        headers: authHeader(apiKey),
      });
      const response = await DELETE_SESSION(request, {
        params: Promise.resolve({ id: eventId, sessionId: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);

      const getRequest = createMockRequest(`/api/events/${eventId}/sessions/${created._id}`, {
        headers: authHeader(apiKey),
      });
      const getResponse = await GET_SESSION(getRequest, {
        params: Promise.resolve({ id: eventId, sessionId: created._id }),
      });
      expect(getResponse.status).toBe(404);
    });
  });
});
