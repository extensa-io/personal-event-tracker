'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { recalculatePlanAttendees } from '@/lib/plans';
import { auth } from '@/auth';
import { hasPermission, Permissions, type Permission } from '@/lib/permissions';
import type { IEnablementPlan } from '@/server/models/enablementPlan';

async function requirePlanWrite(permission: Permission) {
  const session = await auth();
  if (!session?.user?.role || !hasPermission(session.user.role, permission)) throw new Error('Forbidden');
}

export async function createPlan(name: string, eventIds: string[]) {
  await requirePlanWrite(Permissions.CREATE);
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
  await requirePlanWrite(Permissions.DELETE);
  const db = await getDb();
  await db.collection('enablementPlans').deleteOne({ _id: new ObjectId(id) });
  revalidatePath('/plans');
  return { success: true };
}

export async function addEventToPlan(planId: string, eventId: string) {
  await requirePlanWrite(Permissions.UPDATE);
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
  await requirePlanWrite(Permissions.UPDATE);
  const db = await getDb();
  const result = await db.collection<IEnablementPlan>('enablementPlans').updateOne(
    { _id: new ObjectId(planId) },
    { $pull: { eventIds: new ObjectId(eventId) } }
  );
  if (result.matchedCount === 0) throw new Error('Plan not found');
  await recalculatePlanAttendees(planId);
  revalidatePath('/plans');
  revalidatePath(`/plans/${planId}`);
  return { success: true };
}
