const SCALE = 100n;

/**
 * Parse a numeric/string money value into integer cents/paise (BigInt) without float drift.
 */
function toCents(value) {
  if (value === null || value === undefined || value === "") return 0n;
  const str = String(value).trim();
  if (!str || str === "NaN") return 0n;
  const negative = str.startsWith("-");
  const unsigned = negative || str.startsWith("+") ? str.slice(1) : str;
  const match = unsigned.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) {
    const num = Number(str);
    if (!Number.isFinite(num)) return 0n;
    return BigInt(Math.round(num * 100));
  }
  const whole = BigInt(match[1]);
  const fracRaw = (match[2] || "").padEnd(3, "0");
  let cents = whole * SCALE + BigInt(fracRaw.slice(0, 2));
  if (Number(fracRaw[2]) >= 5) cents += 1n;
  return negative ? -cents : cents;
}

function addCents(a, b) {
  return a + b;
}

function subCents(a, b) {
  return a - b;
}

function centsToNumber(cents) {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(2, "0");
  return Number(`${negative ? "-" : ""}${whole}.${frac}`);
}

module.exports = {
  toCents,
  addCents,
  subCents,
  centsToNumber,
};
