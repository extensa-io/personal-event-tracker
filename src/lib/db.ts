import { MongoClient, Db } from 'mongodb';
import { mongoClientOptions } from './mongoOptions';

// The database name. Hyphenated form is canonical as of the move to the
// ndaz-m10-prod cluster; MONGODB_DB overrides it so an environment still
// pointing at the old cluster can keep reading personal_event_tracker.
export const DB_NAME = process.env.MONGODB_DB || 'personal-event-tracker';

let client: MongoClient | null = null;
let clientPromise: Promise<MongoClient> | null = null;

declare global {
  var _mongoClientPromise: Promise<MongoClient> | undefined;
}

// Memoising the connect() promise is what keeps a warm instance from
// reconnecting per request — but a REJECTED promise must not stay memoised, or
// one transient Atlas timeout poisons the instance for its whole lifetime and
// every later request replays the original error long after the cluster is
// healthy again. Clearing the slot on failure lets the next request retry.
function connect(uri: string, clear: () => void): Promise<MongoClient> {
  client = new MongoClient(uri, mongoClientOptions);
  return client.connect().catch(err => {
    clear();
    throw err;
  });
}

function getClientPromise(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not defined');
  }

  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
    if (!global._mongoClientPromise) {
      global._mongoClientPromise = connect(uri, () => { global._mongoClientPromise = undefined; });
    }
    return global._mongoClientPromise;
  }

  if (!clientPromise) {
    clientPromise = connect(uri, () => { clientPromise = null; });
  }

  return clientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getClientPromise();
  return client.db(DB_NAME);
}

export default getClientPromise;
