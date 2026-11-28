import { describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { getDb } from '@/lib/db';
import { captureMigrationBackup, restoreMigrationRehearsal } from '@/lib/attendees/migration';
import { buildCohortRecoveryReceipt, saveCohortRecoveryReceipt, recoverCohort } from '@/lib/attendees/cohortRecovery';
async function fixture() {
 const db=await getDb();const id=new ObjectId();
 await db.collection('events').insertOne({_id:id,name:'Synthetic',sessions:[{link:'fixture'}],report:{attendees:{total:777}}});
 const target=db.client.db(`attendee_rehearsal_${new ObjectId()}`);
 await restoreMigrationRehearsal(await captureMigrationBackup(db),target);
 const before=await captureMigrationBackup(target);
 await target.collection('events').updateOne({_id:id},{$set:{'sessions.0._id':new ObjectId()},$inc:{attendeeIdentityRevision:1}});
 await target.collection('badgeDeliveries').insertOne({sourceKey:'fixture'});
 const after=await captureMigrationBackup(target);
 return {db,target,id,before,after,receipt:buildCohortRecoveryReceipt(before,after,[id.toHexString()],'operator','Reviewed fixture')};
}
describe('Narrow audited cohort recovery',()=>{
 it('restores only listed documents, retains audit/indexes and is idempotent',async()=>{
  const f=await fixture();try{
   expect(f.receipt.changes).toHaveLength(2);await saveCohortRecoveryReceipt(f.receipt,f.target);
   await recoverCohort(f.receipt._id,f.target,'operator','Restore');await recoverCohort(f.receipt._id,f.target,'operator','Retry');
   expect(await f.target.collection('badgeDeliveries').countDocuments()).toBe(0);
   expect((await f.target.collection('events').findOne({_id:f.id}))!.report.attendees.total).toBe(777);
   expect((await f.target.collection('attendeeMigrationRecoveryReceipts').findOne({}))!.recoveredAt).toBeInstanceOf(Date);
  }finally{await f.target.dropDatabase();}
 });
 it('refuses newer external references before modifying any document',async()=>{
  const f=await fixture();try{
   await saveCohortRecoveryReceipt(f.receipt,f.target);await f.target.collection('events').insertOne({name:'Newer event'});
   await expect(recoverCohort(f.receipt._id,f.target,'operator','Restore')).rejects.toThrow('Newer writes');
   expect(await f.target.collection('badgeDeliveries').countDocuments()).toBe(1);
  }finally{await f.target.dropDatabase();}
 });
 it('refuses metrics/identity/unrelated writes in receipt window',async()=>{
  const f=await fixture();try{
   await f.target.collection('events').updateOne({_id:f.id},{$set:{'report.attendees.total':12}});
   const after=await captureMigrationBackup(f.target);
   expect(()=>buildCohortRecoveryReceipt(f.before,after,[f.id.toHexString()],'operator','reason')).toThrow('metrics/content');
  }finally{await f.target.dropDatabase();}
 });
 it('rejects forged receipts and production execution without explicit flag',async()=>{
  const f=await fixture();try{
   await expect(saveCohortRecoveryReceipt({...f.receipt,digest:'forged'},f.target)).rejects.toThrow('Invalid');
   vi.stubEnv('ATTENDEE_COHORT_RECOVERY_APPROVED','');
   await expect(recoverCohort(f.receipt._id,f.db,'operator','reason')).rejects.toThrow('approval');
  }finally{await f.target.dropDatabase();}
 });
});
