import { describe, it, expect } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { GET } from '@/app/api/events/route';

describe('Authentication with RBAC', () => {
  it('should reject requests without Authorization header or session', async () => {
    const request = createMockRequest('/api/events');
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe('Authentication required');
  });

  it('should reject requests with invalid API key and no session', async () => {
    const request = createMockRequest('/api/events', {
      headers: { Authorization: 'Bearer invalid-key-12345' },
    });
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe('Authentication required');
  });

  it('should accept requests with valid API key (Editor permissions)', async () => {
    const apiKey = await createTestApiKey();
    const request = createMockRequest('/api/events', {
      headers: authHeader(apiKey),
    });
    const response = await GET(request);

    expect(response.status).toBe(200);
  });
});
