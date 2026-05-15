'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { recalculatePlanAttendees } from '@/lib/plans';

export async function createPlan(name: string, eventIds: string[]) {
  const db = await getDb();

  if (!name.trim()) {
    throw new Error('Plan name is required');
  }

  if (eventIds.length === 0) {
    throw new Error('At least one event must be selected');
  }

  const result = await db.collection('enablementPlans').insertOne({
    name: name.trim(),
    eventIds: eventIds.map(id => new ObjectId(id)),
    createdAt: new Date(),
  });

  await recalculatePlanAttendees(result.insertedId.toString());

  revalidatePath('/plans');
  redirect('/plans');
}

export async function deletePlan(id: string) {
  const db = await getDb();
  await db.collection('enablementPlans').deleteOne({ _id: new ObjectId(id) });
  revalidatePath('/plans');
  return { success: true };
}

export async function addEventToPlan(planId: string, eventId: string) {
  const db = await getDb();
  const result = await db.collection('enablementPlans').updateOne(
    { _id: new ObjectId(planId) },
    { $addToSet: { eventIds: new ObjectId(eventId) } }
  );
  if (result.matchedCount === 0) throw new Error('Plan not found');
  await recalculatePlanAttendees(planId);
  revalidatePath('/plans');
  revalidatePath(`/plans/${planId}`);
  return { success: true };
}

export async function removeEventFromPlan(planId: string, eventId: string) {
  const db = await getDb();
  const result = await db.collection('enablementPlans').updateOne(
    { _id: new ObjectId(planId) },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { $pull: { eventIds: new ObjectId(eventId) } } as any
  );
  if (result.matchedCount === 0) throw new Error('Plan not found');
  await recalculatePlanAttendees(planId);
  revalidatePath('/plans');
  revalidatePath(`/plans/${planId}`);
  return { success: true };
}
