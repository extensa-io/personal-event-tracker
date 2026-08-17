import { describe, it, expect, beforeEach } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { GET, POST } from '@/app/api/presenters/route';
import {
  GET as GET_BY_ID,
  PUT,
  DELETE,
} from '@/app/api/presenters/[id]/route';

const DA = 'Developer Advocate';
const SA = 'Solutions Architect';

describe('Presenters API', () => {
  let apiKey: string;

  const create = (body: object) =>
    POST(
      createMockRequest('/api/presenters', {
        method: 'POST',
        headers: authHeader(apiKey),
        body,
      })
    );

  const list = () =>
    GET(createMockRequest('/api/presenters', { headers: authHeader(apiKey) }));

  beforeEach(async () => {
    apiKey = await createTestApiKey();
  });

  describe('GET /api/presenters', () => {
    it('should return empty array when no presenters exist', async () => {
      const response = await list();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual([]);
    });

    it('should return presenters sorted by name', async () => {
      await create({ name: 'Zoe Zhang', role: DA });
      await create({ name: 'Ana Alvarez', role: SA });

      const response = await list();
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.map((p: { name: string }) => p.name)).toEqual([
        'Ana Alvarez',
        'Zoe Zhang',
      ]);
    });
  });

  describe('POST /api/presenters', () => {
    it('should create a new presenter with a role', async () => {
      const response = await create({ name: 'Néstor Daza', role: DA });
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.name).toBe('Néstor Daza');
      expect(body.role).toBe(DA);
      expect(body._id).toBeDefined();
      expect(body.isActive).toBe(true);
    });

    it('should trim the presenter name', async () => {
      const response = await create({ name: '  Padded Name  ', role: DA });
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.name).toBe('Padded Name');
    });

    it('should reject duplicate presenter names', async () => {
      await create({ name: 'Duplicate Presenter', role: DA });
      const response = await create({ name: 'Duplicate Presenter', role: SA });
      const body = await response.json();

      expect(response.status).toBe(409);
      expect(body.error).toBe('Presenter already exists');
    });

    it('should reject presenter without name', async () => {
      const response = await create({ role: DA });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Presenter name is required');
    });

    it('should reject presenter without role', async () => {
      const response = await create({ name: 'No Role' });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toBe('Presenter role is required');
    });

    it('should reject an invalid role', async () => {
      const response = await create({ name: 'Bad Role', role: 'Chief Vibes Officer' });
      const body = await response.json();

      expect(response.status).toBe(400);
      expect(body.error).toContain('Invalid presenter role');
    });
  });

  describe('GET /api/presenters/:id', () => {
    it('should return presenter by ID', async () => {
      const created = await (await create({ name: 'Findable', role: SA })).json();

      const response = await GET_BY_ID(
        createMockRequest(`/api/presenters/${created._id}`, { headers: authHeader(apiKey) }),
        { params: Promise.resolve({ id: created._id }) }
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.name).toBe('Findable');
      expect(body.role).toBe(SA);
    });

    it('should return 404 for non-existent presenter', async () => {
      const id = '507f1f77bcf86cd799439011';
      const response = await GET_BY_ID(
        createMockRequest(`/api/presenters/${id}`, { headers: authHeader(apiKey) }),
        { params: Promise.resolve({ id }) }
      );
      const body = await response.json();

      expect(response.status).toBe(404);
      expect(body.error).toBe('Presenter not found');
    });
  });

  describe('PUT /api/presenters/:id', () => {
    it('should update name and role', async () => {
      const created = await (await create({ name: 'Original Name', role: DA })).json();

      const response = await PUT(
        createMockRequest(`/api/presenters/${created._id}`, {
          method: 'PUT',
          headers: authHeader(apiKey),
          body: { name: 'Updated Name', role: SA },
        }),
        { params: Promise.resolve({ id: created._id }) }
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.name).toBe('Updated Name');
      expect(body.role).toBe(SA);
    });

    it('should reject an invalid role on update', async () => {
      const created = await (await create({ name: 'Role Check', role: DA })).json();

      const response = await PUT(
        createMockRequest(`/api/presenters/${created._id}`, {
          method: 'PUT',
          headers: authHeader(apiKey),
          body: { name: 'Role Check', role: 'Wizard' },
        }),
        { params: Promise.resolve({ id: created._id }) }
      );

      expect(response.status).toBe(400);
    });
  });

  describe('DELETE /api/presenters/:id', () => {
    it('should soft delete a presenter', async () => {
      const created = await (await create({ name: 'To Delete', role: DA })).json();

      const response = await DELETE(
        createMockRequest(`/api/presenters/${created._id}`, {
          method: 'DELETE',
          headers: authHeader(apiKey),
        }),
        { params: Promise.resolve({ id: created._id }) }
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);

      expect(await (await list()).json()).toHaveLength(0);
    });

    it('should reactivate a soft-deleted presenter on re-create', async () => {
      const created = await (await create({ name: 'Comeback', role: DA })).json();
      await DELETE(
        createMockRequest(`/api/presenters/${created._id}`, {
          method: 'DELETE',
          headers: authHeader(apiKey),
        }),
        { params: Promise.resolve({ id: created._id }) }
      );

      const response = await create({ name: 'Comeback', role: SA });
      const body = await response.json();

      expect(response.status).toBe(201);
      expect(body.isActive).toBe(true);
      expect(body.role).toBe(SA);
      expect(await (await list()).json()).toHaveLength(1);
    });
  });
});
