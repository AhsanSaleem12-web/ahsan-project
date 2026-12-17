const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const DB_CLIENT = (process.env.DB_CLIENT || "mysql").toLowerCase();

if (DB_CLIENT === "sqlite") {
  const { DatabaseSync } = require("node:sqlite");
  const dbFile = process.env.SQLITE_PATH
    ? path.resolve(path.join(__dirname, ".."), process.env.SQLITE_PATH)
    : path.join(__dirname, "..", "..", "database", "laverno.db");

  const sqlite = new DatabaseSync(dbFile);
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");

  sqlite.function("REGEXP_LIKE", { varargs: true }, (str, pattern, matchType) => {
    if (str === null || str === undefined) return null;
    const flags = matchType === "c" ? "" : "i";
    return new RegExp(pattern, flags).test(String(str)) ? 1 : 0;
  });
  sqlite.function("NOW", () => new Date().toISOString().slice(0, 19).replace("T", " "));
  sqlite.function("CURDATE", () => new Date().toISOString().slice(0, 10));
  sqlite.function("CHAR_LENGTH", (s) => (s == null ? null : String(s).length));

  function expandMysqlSyntax(rawSql, rawParams = []) {
    let sql = rawSql.replace(/\s+FOR\s+UPDATE\b/gi, "");
    const params = Array.isArray(rawParams) ? [...rawParams] : [rawParams];

    // Handle: INSERT INTO PRODUCT_SUPPLIER SET ? ON DUPLICATE KEY UPDATE ?
    const upsertSetMatch = sql.match(
      /^(\s*INSERT\s+INTO\s+[A-Z0-9_`]+\s+)SET\s+\?\s+ON\s+DUPLICATE\s+KEY\s+UPDATE\s+\?\s*$/i
    );
    if (upsertSetMatch && params.length === 2 && typeof params[0] === "object" && typeof params[1] === "object") {
      const insertObj = params[0];
      const updateObj = params[1];
      const cols = Object.keys(insertObj);
      const vals = cols.map((k) => insertObj[k]);
      const upCols = Object.keys(updateObj);
      const upVals = upCols.map((k) => updateObj[k]);
      sql = `${upsertSetMatch[1]}(${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) ON CONFLICT DO UPDATE SET ${upCols.map((k) => `${k} = ?`).join(", ")}`;
      return { sql, params: [...vals, ...upVals] };
    }

    // Handle: INSERT INTO TABLE SET ?
    const insertSetMatch = sql.match(/^(\s*INSERT\s+INTO\s+[A-Z0-9_`]+\s+)SET\s+\?\s*$/i);
    if (insertSetMatch && params.length === 1 && typeof params[0] === "object" && params[0] !== null) {
      const obj = params[0];
      const cols = Object.keys(obj);
      sql = `${insertSetMatch[1]}(${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
      return { sql, params: cols.map((k) => obj[k]) };
    }

    // Handle: UPDATE TABLE SET ? WHERE ...
    const updateSetMatch = sql.match(/^(\s*UPDATE\s+[A-Z0-9_`]+\s+SET\s+)\?(\s+WHERE\b[\s\S]*)$/i);
    if (updateSetMatch && params.length >= 1 && typeof params[0] === "object" && params[0] !== null) {
      const obj = params[0];
      const cols = Object.keys(obj);
      sql = `${updateSetMatch[1]}${cols.map((k) => `${k} = ?`).join(", ")}${updateSetMatch[2]}`;
      return { sql, params: [...cols.map((k) => obj[k]), ...params.slice(1)] };
    }

    // Handle: CART_ITEM ON DUPLICATE KEY UPDATE ...
    if (/ON\s+DUPLICATE\s+KEY\s+UPDATE/i.test(sql)) {
      const [head, tail] = sql.split(/ON\s+DUPLICATE\s+KEY\s+UPDATE/i);
      const sqliteTail = tail
        .replace(/\bLEAST\(/gi, "MIN(")
        .replace(/\bVALUES\(([A-Z0-9_]+)\)/gi, "excluded.$1")
        .replace(/\bCI_QTY\s*\+/gi, "CART_ITEM.CI_QTY +")
        .replace(/,\s*CI_NOTES\)/gi, ", CART_ITEM.CI_NOTES)");
      sql = `${head}ON CONFLICT(CART_ID, PRODUCT_ID) DO UPDATE SET${sqliteTail}`;
    }

    return { sql, params };
  }

  function normalizeSqliteError(err) {
    const msg = String(err && err.message ? err.message : "");
    if (msg.includes("UNIQUE constraint failed")) {
      err.code = "ER_DUP_ENTRY";
    } else if (msg.includes("FOREIGN KEY constraint failed")) {
      err.code = "ER_NO_REFERENCED_ROW_2";
    } else if (msg.includes("CHECK constraint failed")) {
      err.code = "ER_CHECK_CONSTRAINT_VIOLATED";
      err.sqlMessage = msg.replace("CHECK constraint failed:", "").trim();
    }
    throw err;
  }

  function runSqlite(rawSql, rawParams = []) {
    const { sql, params } = expandMysqlSyntax(rawSql, rawParams);
    const bound = params.map((p) =>
      p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : p instanceof Date ? p.toISOString().slice(0, 19).replace("T", " ") : p
    );
    const trimmed = sql.trim();
    const isSelect = /^(SELECT|PRAGMA|WITH)\b/i.test(trimmed);
    try {
      const stmt = sqlite.prepare(trimmed);
      if (isSelect) {
        const rows = stmt.all(...bound).map((r) => ({ ...r }));
        return [rows];
      }
      const info = stmt.run(...bound);
      return [{ insertId: Number(info.lastInsertRowid || 0), affectedRows: Number(info.changes || 0) }];
    } catch (err) {
      normalizeSqliteError(err);
    }
  }

  const pool = {
    async query(sql, params = []) {
      return runSqlite(sql, params);
    },
    async end() {
      sqlite.close();
    },
  };

  async function query(sql, params = []) {
    const [rows] = await pool.query(sql, params);
    return rows;
  }

  async function transaction(fn) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const result = await fn({ query: async (sql, params = []) => runSqlite(sql, params) });
      sqlite.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        sqlite.exec("ROLLBACK");
      } catch {
        // ignore rollback error if transaction already closed
      }
      throw err;
    }
  }

  module.exports = { pool, query, transaction, client: "sqlite", sqlite };
} else {
  const mysql = require("mysql2/promise");
  const host = process.env.DB_HOST || "localhost";
  const isLocal = ["localhost", "127.0.0.1", "::1"].includes(host);

  const pool = mysql.createPool({
    host,
    allowPublicKeyRetrieval: isLocal,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "laverno",
    waitForConnections: true,
    connectionLimit: 10,
    decimalNumbers: true,
    dateStrings: true,
  });

  async function query(sql, params = []) {
    const [rows] = await pool.query(sql, params);
    return rows;
  }

  async function transaction(fn) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  module.exports = { pool, query, transaction, client: "mysql" };
}
