import { MongoClient } from 'mongodb';
import "dotenv/config"

export const client = new MongoClient(`mongodb://${process.env.MONGODB_URER_NAME}:${process.env.MONGODB_URER_PASSWORD}@ac-4esqixk-shard-00-00.sdwcigb.mongodb.net:27017,ac-4esqixk-shard-00-01.sdwcigb.mongodb.net:27017,ac-4esqixk-shard-00-02.sdwcigb.mongodb.net:27017/?ssl=true&replicaSet=atlas-5kklc8-shard-0&authSource=admin`);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

export const db = client.db('KrishiHaat')

