// Run any SQL query or .sql file against database/laverno.db
// Usage:
//   node database/query.js "SELECT * FROM CUSTOMER;"
//   node database/query.js my_queries.sql
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const arg = process.argv.slice(2).join(" ").trim();
if (!arg) {
  console.log('Usage:\n  node database/query.js "SELECT * FROM PRODUCT LIMIT 5;"\n  node database/query.js path/to/file.sql');
  process.exit(1);
}

const dbPath = path.join(__dirname, "laverno.db");
const db = new DatabaseSync(dbPath);
db.exec("PRAGMA foreign_keys = ON;");
db.function("REGEXP_LIKE", { varargs: true }, (str, pattern, matchType) => {
  if (str === null || str === undefined) return null;
  const flags = matchType === "c" ? "" : "i";
  return new RegExp(pattern, flags).test(String(str)) ? 1 : 0;
});
db.function("NOW", () => new Date().toISOString().slice(0, 19).replace("T", " "));
db.function("CURDATE", () => new Date().toISOString().slice(0, 10));
db.function("CHAR_LENGTH", (s) => (s == null ? null : String(s).length));

const sql = fs.existsSync(arg) ? fs.readFileSync(arg, "utf8") : arg;

for (const stmtText of sql.split(";").map((s) => s.trim()).filter(Boolean)) {
  const isSelect = /^(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(stmtText);
  if (isSelect) {
    const rows = db.prepare(stmtText).all().map((r) => ({ ...r }));
    console.log(`\n-- ${stmtText}`);
    if (rows.length) console.table(rows);
    else console.log("(0 rows)");
  } else {
    const info = db.prepare(stmtText).run();
    console.log(`\n-- ${stmtText}`);
    console.log(`OK (changes: ${info.changes}, lastInsertRowid: ${info.lastInsertRowid})`);
  }
}

db.close();
