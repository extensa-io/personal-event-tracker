import { MongoClient, Db } from 'mongodb';
import { mongoClientOptions } from './mongoOptions';

let skillsClient: MongoClient | null = null;
let skillsClientPromise: Promise<MongoClient> | null = null;

declare global {
  var _mongoSkillsClientPromise: Promise<MongoClient> | undefined;
}

// See the note in db.ts: a rejected connect() promise is cleared so a transient
// failure doesn't poison the instance for the rest of its lifetime.
function connect(uri: string, clear: () => void): Promise<MongoClient> {
  skillsClient = new MongoClient(uri, mongoClientOptions);
  return skillsClient.connect().catch(err => {
    clear();
    throw err;
  });
}

function getSkillsClientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_SKILLS_URI;

  if (!uri) {
    throw new Error('MONGODB_SKILLS_URI environment variable is not defined');
  }

  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
    if (!global._mongoSkillsClientPromise) {
      global._mongoSkillsClientPromise = connect(uri, () => { global._mongoSkillsClientPromise = undefined; });
    }
    return global._mongoSkillsClientPromise;
  }

  if (!skillsClientPromise) {
    skillsClientPromise = connect(uri, () => { skillsClientPromise = null; });
  }

  return skillsClientPromise;
}

export async function getSkillsDb(): Promise<Db> {
  const client = await getSkillsClientPromise();
  return client.db('skills_registry');
}
