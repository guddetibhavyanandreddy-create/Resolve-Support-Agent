import { connectDb } from "./connect.js";
import { runMigrations } from "./migrate.js";

const db = connectDb();
const applied = await runMigrations(db);
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
await db.close();
