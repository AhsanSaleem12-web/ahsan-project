// Creates the database (if missing), then runs ../../database/schema.sql (or schema.sqlite.sql) and ../../database/seed.sql.
// WARNING: schema drops and recreates every table.
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const DB_CLIENT = (process.env.DB_CLIENT || "mysql").toLowerCase();
const databaseDir = path.join(__dirname, "..", "..", "database");

async function main() {
  if (DB_CLIENT === "sqlite") {
    const { DatabaseSync } = require("node:sqlite");
    const dbFile = process.env.SQLITE_PATH
      ? path.resolve(path.join(__dirname, ".."), process.env.SQLITE_PATH)
      : path.join(databaseDir, "laverno.db");

    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);

    const db = new DatabaseSync(dbFile);
    db.function("REGEXP_LIKE", { varargs: true }, (str, pattern, matchType) => {
      if (str === null || str === undefined) return null;
      const flags = matchType === "c" ? "" : "i";
      return new RegExp(pattern, flags).test(String(str)) ? 1 : 0;
    });
    db.function("NOW", () => new Date().toISOString().slice(0, 19).replace("T", " "));
    db.function("CURDATE", () => new Date().toISOString().slice(0, 10));
    db.function("CHAR_LENGTH", (s) => (s == null ? null : String(s).length));

    for (const file of ["schema.sqlite.sql", "seed.sql"]) {
      const sql = fs.readFileSync(path.join(databaseDir, file), "utf8");
      db.exec(sql);
      console.log(`✓ ran ${file}`);
    }

    db.close();
    console.log(`SQLite database "${dbFile}" is ready.`);
    return;
  }

  const mysql = require("mysql2/promise");
  const dbName = process.env.DB_NAME || "laverno";
  const host = process.env.DB_HOST || "localhost";
  const conn = await mysql.createConnection({
    host,
    // allowed only for a database on this machine (see src/db.js)
    allowPublicKeyRetrieval: ["localhost", "127.0.0.1", "::1"].includes(host),
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    multipleStatements: true,
  });

  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE \`${dbName}\``);

  for (const file of ["schema.sql", "seed.sql"]) {
    const sql = fs.readFileSync(path.join(databaseDir, file), "utf8");
    await conn.query(sql);
    console.log(`✓ ran ${file}`);
  }

  await conn.end();
  console.log(`Database "${dbName}" is ready.`);
}

main().catch((err) => {
  console.error("Database init failed:", err.message || err);
  process.exit(1);
});
