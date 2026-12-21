// Resets the SQLite database and fills it with demo data.
// Run with: npm run seed   (from the repo root or apps/api)
import { config } from './config.js';
import { resetDatabase, transaction } from './db.js';
import { seedDatabase } from './seedData.js';

resetDatabase();
const result = transaction(seedDatabase);
console.log(`Seeded ${result.users} users and ${result.properties} properties into ${config.dbPath}`);
