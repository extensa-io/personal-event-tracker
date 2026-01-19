import { describe, it, expect, beforeEach } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { GET, POST } from '@/app/api/events/route';
import {
  GET as GET_BY_ID,
  PUT,
  DELETE,
} from '@/app/api/events/[id]/route';

describe('Events API', () => {
  let apiKey: string;

  beforeEach(async () => {
    apiKey = await createTestApiKey();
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
          date: '2024-06-10',
          location: { city: 'NYC', country: 'USA' },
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
    it('should create a new event', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {
          name: 'MongoDB World 2024',
          date: '2024-06-10',
          location: { city: 'New York', country: 'USA' },
          language: 'English',
        },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.name).toBe('MongoDB World 2024');
      expect(body._id).toBeDefined();
    });

    it('should reject event without name', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { date: '2024-06-10' },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Name and date are required');
    });

    it('should reject event without date', async () => {
      const request = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event' },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Name and date are required');
    });
  });

  describe('GET /api/events/:id', () => {
    it('should return event by ID', async () => {
      const createRequest = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Event', date: '2024-06-10' },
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
        body: { name: 'Original Name', date: '2024-06-10' },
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
      expect(body.date).toBe('2024-06-10');
    });
  });

  describe('DELETE /api/events/:id', () => {
    it('should delete an event', async () => {
      const createRequest = createMockRequest('/api/events', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'To Delete', date: '2024-06-10' },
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
