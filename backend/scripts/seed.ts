import { loadConfig } from "../src/config.js";
import { openDatabase, seedVenues } from "../src/db/index.js";
const cfg = loadConfig();
const db = openDatabase(process.env.DB_PATH ?? cfg.dbPath);
console.log(`Seeded ${seedVenues(db)} new venues into ${process.env.DB_PATH ?? cfg.dbPath}`);
console.log(db.prepare("SELECT source, COUNT(*) n FROM venues GROUP BY source").all());
db.close();
