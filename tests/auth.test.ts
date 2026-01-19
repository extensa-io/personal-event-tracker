import { describe, it, expect } from 'vitest';
import { createTestApiKey, createMockRequest, authHeader } from './helpers';
import { GET } from '@/app/api/events/route';

describe('Authentication', () => {
  it('should reject requests without Authorization header', async () => {
    const request = createMockRequest('/api/events');
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe('Missing or invalid Authorization header');
  });

  it('should reject requests with invalid Authorization format', async () => {
    const request = createMockRequest('/api/events', {
      headers: { Authorization: 'InvalidFormat' },
    });
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe('Missing or invalid Authorization header');
  });

  it('should reject requests with invalid API key', async () => {
    const request = createMockRequest('/api/events', {
      headers: { Authorization: 'Bearer invalid-key-12345' },
    });
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe('Invalid API key');
  });

  it('should accept requests with valid API key', async () => {
    const apiKey = await createTestApiKey();
    const request = createMockRequest('/api/events', {
      headers: authHeader(apiKey),
    });
    const response = await GET(request);

    expect(response.status).toBe(200);
  });
});
