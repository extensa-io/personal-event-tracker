import { NextRequest } from 'next/server';
import { processingJobGet, processingJobPost } from '@/lib/attendees/processingJobApi';
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return processingJobGet(request, (await context.params).id);
}
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return processingJobPost(request, (await context.params).id);
}
