import { describe, it, expect, beforeEach } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { GET, POST } from '@/app/api/presentations/route';
import {
  GET as GET_BY_ID,
  PUT,
  DELETE,
} from '@/app/api/presentations/[id]/route';
import { DEFAULT_PRESENTATIONS } from '@/server/models/presentation';

describe('Presentations API', () => {
  let apiKey: string;

  beforeEach(async () => {
    apiKey = await createTestApiKey();
  });

  describe('GET /api/presentations', () => {
    it('should return empty array when no presentations exist', async () => {
      const request = createMockRequest('/api/presentations', {
        headers: authHeader(apiKey),
      });
      const response = await GET(request);
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toEqual([]);
    });

    it('should return all presentations', async () => {
      const createRequest = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Presentation' },
      });
      await POST(createRequest);

      const request = createMockRequest('/api/presentations', {
        headers: authHeader(apiKey),
      });
      const response = await GET(request);
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toHaveLength(1);
      expect(body[0].name).toBe('Test Presentation');
    });
  });

  describe('POST /api/presentations', () => {
    it('should create a new presentation', async () => {
      const request = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'MongoDB Overview' },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.name).toBe('MongoDB Overview');
      expect(body._id).toBeDefined();
      expect(body.isActive).toBe(true);
    });

    it('should reject duplicate presentation names', async () => {
      const request1 = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Duplicate Presentation' },
      });
      await POST(request1);

      const request2 = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Duplicate Presentation' },
      });
      const response = await POST(request2);
      const body = await response.json();

      expect(response.status).toBe(409);
      expect(body.error).toBe('Presentation already exists');
    });

    it('should reject presentation without name', async () => {
      const request = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: {},
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Presentation name is required');
    });

    it('should seed default presentations', async () => {
      const request = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { seed: true },
      });
      const response = await POST(request);
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.seeded).toBe(DEFAULT_PRESENTATIONS.length);

      const getRequest = createMockRequest('/api/presentations', {
        headers: authHeader(apiKey),
      });
      const getResponse = await GET(getRequest);
      const presentations = await getResponse.json();

      expect(presentations).toHaveLength(DEFAULT_PRESENTATIONS.length);
    });
  });

  describe('GET /api/presentations/:id', () => {
    it('should return presentation by ID', async () => {
      const createRequest = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Test Presentation' },
      });
      const createResponse = await POST(createRequest);
      const created = await createResponse.json();

      const request = createMockRequest(`/api/presentations/${created._id}`, {
        headers: authHeader(apiKey),
      });
      const response = await GET_BY_ID(request, {
        params: Promise.resolve({ id: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.name).toBe('Test Presentation');
    });

    it('should return 404 for non-existent presentation', async () => {
      const request = createMockRequest('/api/presentations/507f1f77bcf86cd799439011', {
        headers: authHeader(apiKey),
      });
      const response = await GET_BY_ID(request, {
        params: Promise.resolve({ id: '507f1f77bcf86cd799439011' }),
      });
      const body = await response.json();

      expect(response.status).toBe(404);
      expect(body.error).toBe('Presentation not found');
    });
  });

  describe('PUT /api/presentations/:id', () => {
    it('should update a presentation', async () => {
      const createRequest = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'Original Name' },
      });
      const createResponse = await POST(createRequest);
      const created = await createResponse.json();

      const request = createMockRequest(`/api/presentations/${created._id}`, {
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
    });
  });

  describe('DELETE /api/presentations/:id', () => {
    it('should soft delete a presentation', async () => {
      const createRequest = createMockRequest('/api/presentations', {
        method: 'POST',
        headers: authHeader(apiKey),
        body: { name: 'To Delete' },
      });
      const createResponse = await POST(createRequest);
      const created = await createResponse.json();

      const request = createMockRequest(`/api/presentations/${created._id}`, {
        method: 'DELETE',
        headers: authHeader(apiKey),
      });
      const response = await DELETE(request, {
        params: Promise.resolve({ id: created._id }),
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);

      const getRequest = createMockRequest('/api/presentations', {
        headers: authHeader(apiKey),
      });
      const getResponse = await GET(getRequest);
      const presentations = await getResponse.json();
      expect(presentations).toHaveLength(0);
    });
  });
});
