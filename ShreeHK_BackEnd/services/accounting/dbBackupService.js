const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const connection = require("../../connection.js");

const MAX_BACKUPS = 7;

function getBackupDir() {
  const dir = process.env.DB_BACKUP_DIR || path.join(__dirname, "../../backups");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function pruneOldBackups(dir, keep = MAX_BACKUPS) {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => {
      const full = path.join(dir, f);
      return { name: f, full, mtime: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);

  const deleted = [];
  for (let i = keep; i < files.length; i += 1) {
    fs.unlinkSync(files[i].full);
    deleted.push(files[i].name);
  }
  return deleted;
}

function listBackups() {
  const dir = getBackupDir();
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { filename: f, size_bytes: st.size, created_at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

async function runMysqldump(outFile) {
  const host = process.env.DB_HOST || "127.0.0.1";
  const user = process.env.DB_USER || "root";
  const pass = process.env.DB_PASSWORD || process.env.DB_PASS || "";
  const db = process.env.DB_NAME || process.env.META_DB || "shreehkweb_snj2024_test";
  const os = require("os");
  const cnfPath = path.join(os.tmpdir(), `shreehk_my_${Date.now()}_${Math.random().toString(36).slice(2)}.cnf`);
  const cnfBody = `[client]\nhost=${host}\nuser=${user}\n${pass ? `password=${pass}\n` : ""}`;
  fs.writeFileSync(cnfPath, cnfBody, { encoding: "utf8", mode: 0o600 });
  try {
    return await new Promise((resolve, reject) => {
      execFile("mysqldump", [`--defaults-extra-file=${cnfPath}`, db], { maxBuffer: 50 * 1024 * 1024 }, (err, stdout) => {
        if (err) return reject(err);
        fs.writeFileSync(outFile, stdout, "utf8");
        resolve(true);
      });
    });
  } finally {
    try {
      if (fs.existsSync(cnfPath)) fs.unlinkSync(cnfPath);
    } catch (_) {
      /* ignore */
    }
  }
}

async function fallbackSchemaSnapshot(outFile) {
  const q = (s) => new Promise((res, rej) => connection.query(s, (e, r) => (e ? rej(e) : res(r))));
  const tables = await q("SHOW TABLES");
  const lines = [`-- ShreeHK DB Backup Fallback Snapshot (${new Date().toISOString()})`];
  for (const row of tables) {
    const t = Object.values(row)[0];
    const ddl = await q(`SHOW CREATE TABLE \`${t}\``);
    lines.push(`${ddl[0]["Create Table"]};`);
  }
  fs.writeFileSync(outFile, lines.join("\n\n"), "utf8");
}

async function runBackupNow(keep = MAX_BACKUPS) {
  const dir = getBackupDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `shreehk_backup_${stamp}.sql`;
  const outFile = path.join(dir, filename);

  try {
    try {
      await runMysqldump(outFile);
    } catch (dumpErr) {
      if (dumpErr.code === "ENOENT") {
        await fallbackSchemaSnapshot(outFile);
      } else {
        throw dumpErr;
      }
    }
    const pruned = pruneOldBackups(dir, keep);
    return { ok: true, filename, size_bytes: fs.statSync(outFile).size, pruned };
  } catch (err) {
    const logLine = `[${new Date().toISOString()}] BACKUP FAILED: ${err.message}\n`;
    fs.appendFileSync(path.join(dir, "backup_errors.log"), logLine, "utf8");
    throw err;
  }
}

let dailyTimer = null;
function startDailyBackupSchedule() {
  if (dailyTimer) return;
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  dailyTimer = setInterval(() => {
    runBackupNow().catch(() => {});
  }, ONE_DAY_MS);
  if (typeof dailyTimer.unref === "function") dailyTimer.unref();
}

module.exports = {
  getBackupDir,
  pruneOldBackups,
  listBackups,
  runBackupNow,
  startDailyBackupSchedule,
};
