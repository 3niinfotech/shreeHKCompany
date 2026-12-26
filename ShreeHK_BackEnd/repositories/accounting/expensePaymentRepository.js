const connection = require("../../connection.js");

/**
 * Execute SQL query as a Promise
 * @param {string} sql
 * @param {any[]} params
 * @returns {Promise<any>}
 */
function queryAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, params, (err, results) => {
      if (err) return reject(err);
      resolve(results);
    });
  });
}

/**
 * Fetch expense payments for a tenant company
 * @param {number} companyId
 */
async function getExpensePaymentsByCompany(companyId) {
  const sql = `SELECT t.id, t.party, t.other_party, t.date, t.type, t.book, t.cheque, t.amount, t.description,
                      (
                        SELECT p.name
                        FROM dai_party p
                        WHERE (t.party = CAST(p.id AS CHAR) OR t.party = p.name)
                          AND (p.company = ? OR p.company IS NULL)
                        LIMIT 1
                      ) AS party_name,
                      (
                        SELECT bk.book
                        FROM dai_book bk
                        WHERE (t.book = CAST(bk.id AS CHAR) OR t.book = bk.book)
                          AND (bk.company = ? OR bk.company IS NULL)
                        LIMIT 1
                      ) AS book_name
               FROM acc_transaction t
               WHERE (t.is_deleted = 0 OR t.is_deleted IS NULL)
                 AND (t.deleted = 0 OR t.deleted IS NULL) AND t.company = ?
                 AND (t.sale_id IS NULL OR t.sale_id = '' OR t.sale_id = '0')
                 AND (t.purchase_id IS NULL OR t.purchase_id = '' OR t.purchase_id = '0')
               ORDER BY t.id DESC`;
  return queryAsync(sql, [companyId, companyId, companyId]);
}

/**
 * Fetch a single expense payment by ID and company
 * @param {number} id
 * @param {number} companyId
 */
async function getExpensePaymentByIdAndCompany(id, companyId, qFn = queryAsync) {
  const sql = `SELECT party, other_party, date, type, book, cheque, amount, description FROM acc_transaction WHERE id = ? AND company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL)`;
  const rows = await qFn(sql, [id, companyId]);
  return rows && rows.length > 0 ? rows[0] : null;
}

/**
 * Fetch full expense payment row by ID and company (used for delete audit pre-snapshot)
 * @param {number} id
 * @param {number} companyId
 */
async function getExpensePaymentFullByIdAndCompany(id, companyId, qFn = queryAsync) {
  const sql = `SELECT * FROM acc_transaction WHERE id = ? AND company = ? AND (is_deleted = 0 OR is_deleted IS NULL) AND (deleted = 0 OR deleted IS NULL) LIMIT 1`;
  const rows = await qFn(sql, [id, companyId]);
  return rows && rows.length > 0 ? rows[0] : null;
}

/**
 * Insert a new expense payment
 * @param {Object} data
 */
async function insertExpensePayment({ party, other_party, date, type, book, cheque, amount, description, companyId }, qFn = queryAsync) {
  const sql = `INSERT INTO acc_transaction
               (party, other_party, date, type, book, cheque, amount, description, company, deleted, is_deleted) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`;
  const params = [party, other_party, date, type, book, cheque, amount, description, companyId];
  const result = await qFn(sql, params);
  return result?.insertId;
}

/**
 * Update an existing expense payment
 * @param {Object} data
 */
async function updateExpensePayment({ id, party, other_party, date, type, book, cheque, amount, description, companyId }, qFn = queryAsync) {
  const sql = `UPDATE acc_transaction
               SET party = ?, other_party = ?, date = ?, type = ?, book = ?, cheque = ?, amount = ?, description = ?, company = ?
               WHERE id = ? AND company = ? AND (is_deleted = 0 OR is_deleted IS NULL)`;
  const params = [party, other_party, date, type, book, cheque, amount, description, companyId, id, companyId];
  return qFn(sql, params);
}

/**
 * Soft-delete an expense payment by ID and company
 * @param {number} id
 * @param {number} companyId
 */
async function deleteExpensePaymentByIdAndCompany(id, companyId, userId = null, qFn = queryAsync) {
  const sql = `UPDATE acc_transaction
               SET is_deleted = 1, deleted = 1, deleted_at = NOW(), deleted_by = ?
               WHERE id = ? AND company = ?
                 AND (is_deleted = 0 OR is_deleted IS NULL)
                 AND (sale_id IS NULL OR sale_id = '' OR sale_id = '0')
                 AND (purchase_id IS NULL OR purchase_id = '' OR purchase_id = '0')`;
  return qFn(sql, [userId || null, id, companyId]);
}

module.exports = {
  queryAsync,
  getExpensePaymentsByCompany,
  getExpensePaymentByIdAndCompany,
  getExpensePaymentFullByIdAndCompany,
  insertExpensePayment,
  updateExpensePayment,
  deleteExpensePaymentByIdAndCompany,
};
