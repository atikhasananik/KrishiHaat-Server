import { MongoClient } from "mongodb";
import "dotenv/config";

const user = encodeURIComponent(process.env.MONGODB_URER_NAME ?? "");
const password = encodeURIComponent(process.env.MONGODB_URER_PASSWORD ?? "");
const uri = `mongodb://${user}:${password}@ac-4esqixk-shard-00-00.sdwcigb.mongodb.net:27017,ac-4esqixk-shard-00-01.sdwcigb.mongodb.net:27017,ac-4esqixk-shard-00-02.sdwcigb.mongodb.net:27017/?ssl=true&replicaSet=atlas-5kklc8-shard-0&authSource=admin`;

interface MongoCache {
  client?: MongoClient;
  promise?: Promise<MongoClient>;
}

// Cached on globalThis so warm serverless invocations (and module reloads
// in dev) reuse one client + one connection attempt instead of connecting
// per request / per cold start. A failed attempt clears itself so the
// next request retries instead of replaying the cached rejection forever.
const mongoCache: MongoCache = (
  globalThis as { __khMongo?: MongoCache }
).__khMongo ??= {};

export const client: MongoClient = (mongoCache.client ??= new MongoClient(uri, {
  // Small pool: many short-lived instances must not exhaust Atlas.
  maxPoolSize: 5,
  serverSelectionTimeoutMS: 10_000,
}));

export function connectToMongoDB(): Promise<MongoClient> {
  mongoCache.promise ??= client
    .connect()
    .then(() => {
      console.log("MongoDB connected.");
      return client;
    })
    .catch((err: unknown) => {
      mongoCache.promise = undefined;
      throw err;
    });
  return mongoCache.promise;
}

export const db = client.db("KrishiHaat");
