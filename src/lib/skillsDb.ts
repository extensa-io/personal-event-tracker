import { MongoClient, Db } from 'mongodb';

let skillsClient: MongoClient | null = null;
let skillsClientPromise: Promise<MongoClient> | null = null;

declare global {
  var _mongoSkillsClientPromise: Promise<MongoClient> | undefined;
}

function getSkillsClientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_SKILLS_URI;

  if (!uri) {
    throw new Error('MONGODB_SKILLS_URI environment variable is not defined');
  }

  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
    if (!global._mongoSkillsClientPromise) {
      skillsClient = new MongoClient(uri);
      global._mongoSkillsClientPromise = skillsClient.connect();
    }
    return global._mongoSkillsClientPromise;
  }

  if (!skillsClientPromise) {
    skillsClient = new MongoClient(uri);
    skillsClientPromise = skillsClient.connect();
  }

  return skillsClientPromise;
}

export async function getSkillsDb(): Promise<Db> {
  const client = await getSkillsClientPromise();
  return client.db('skills_registry');
}
