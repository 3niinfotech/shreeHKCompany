const path = require("path");
try {
  require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
} catch (_) {
  /* optional */
}

const rawSecret = process.env.JWT_SECRET;
if (!rawSecret || !String(rawSecret).trim()) {
  throw new Error("FATAL: JWT_SECRET environment variable is required.");
}

module.exports = {
  JWT_SECRET: String(rawSecret).trim(),
};
