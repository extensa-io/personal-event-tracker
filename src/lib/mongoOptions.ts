import { MongoClientOptions } from 'mongodb';

// Connection options shared by every Mongo client in the app.
//
// The driver's defaults assume a long-lived server. On Vercel's Fluid Compute
// each instance is short-lived and many run concurrently, so we (a) fail fast
// instead of letting a request hang on an unreachable node — the 30s default
// server-selection timeout outlives the useful life of a page render — and
// (b) keep pools small, because an Atlas cluster's connection cap is shared
// across every warm instance at once.
export const mongoClientOptions: MongoClientOptions = {
  serverSelectionTimeoutMS: 8_000,
  connectTimeoutMS: 8_000,
  socketTimeoutMS: 45_000,
  maxPoolSize: 10,
  minPoolSize: 0,
  maxIdleTimeMS: 60_000,
  retryReads: true,
  retryWrites: true,
};
