'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';

export async function createPlan(name: string, eventIds: string[]) {
  const db = await getDb();

  if (!name.trim()) {
    throw new Error('Plan name is required');
  }

  if (eventIds.length === 0) {
    throw new Error('At least one event must be selected');
  }

  await db.collection('enablementPlans').insertOne({
    name: name.trim(),
    eventIds: eventIds.map(id => new ObjectId(id)),
    createdAt: new Date(),
  });

  revalidatePath('/plans');
  redirect('/plans');
}

export async function deletePlan(id: string) {
  const db = await getDb();
  await db.collection('enablementPlans').deleteOne({ _id: new ObjectId(id) });
  revalidatePath('/plans');
  return { success: true };
}
