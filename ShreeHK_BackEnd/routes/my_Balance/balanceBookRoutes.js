// const express = require('express');
// const connection = require('../../connection.js');
// const authenticateToken = require('../../authMiddleware');
// const MyBalanceBook = express.Router();
// MyBalanceBook.use(express.json());


// // My Balance GET API
// // MyBalanceBook.get("/balance/get", (req, res) => {
// //     const query = `SELECT id ,cash, bank, currency, credit FROM dai_balance`;

// //     connection.query(query, (err, results) => {
// //         if (err) {
// //             console.log("Error >>>>", err);
// //             res.status(500).json({ error: err.message });
// //         }

// //         res.status(200).json({
// //             message: "Balance Data Get SuccessFully",
// //             Data: results,
// //         })
// //     })
// // })

// // Change this line in your Node.js file
// MyBalanceBook.get("/my-balance-get", (req, res) => {
//     const query = `SELECT id, cash, bank, currency, credit FROM dai_balance`;

//     connection.query(query, (err, results) => {
//         if (err) {
//             console.error("GET Error:", err);
//             return res.status(500).json({ error: err.message });
//         }
//         res.status(200).json({
//             message: "Data Fetched Successfully",
//             Data: results
//         });
//     });
// });

// // My Balance POST API

// // My Balance POST API
// // MyBalanceBook.post("/my-balance-book", authenticateToken, (req, res) => {
// //     const data = req.body;

// //     // Helper function to handle a single entry logic (Upsert)
// //     const handleUpsert = (entry) => {
// //         return new Promise((resolve, reject) => {
// //             const { cash, bank, currency, credit } = entry;

// //             if (!currency) return reject("Currency is required");

// //             const updateQuery = `UPDATE dai_balance SET cash = ?, bank = ?, credit = ? WHERE currency = ?`;
// //             connection.query(updateQuery, [cash, bank, credit, currency], (err, result) => {
// //                 if (err) return reject(err);

// //                 if (result.affectedRows === 0) {
// //                     const insertQuery = `INSERT INTO dai_balance (cash, bank, currency, credit) VALUES (?, ?, ?, ?)`;
// //                     connection.query(insertQuery, [cash, bank, currency, credit], (insErr, insRes) => {
// //                         if (insErr) return reject(insErr);
// //                         resolve({ status: 'inserted', id: insRes.insertId });
// //                     });
// //                 } else {
// //                     resolve({ status: 'updated' });
// //                 }
// //             });
// //         });
// //     };

// //     // Check if body is an array (Mass Save) or single object (Row Checkmark)
// //     if (Array.isArray(data)) {
// //         // Use Promise.all to handle multiple rows
// //         Promise.all(data.map(item => handleUpsert(item)))
// //             .then(results => {
// //                 res.status(200).json({ message: "All records processed successfully", results });
// //             })
// //             .catch(err => {
// //                 res.status(500).json({ message: err.message || "Internal Server Error" });
// //             });
// //     } else {
// //         // Single row logic
// //         handleUpsert(data)
// //             .then(result => {
// //                 res.status(200).json({ message: `Record Save successfully`, data: result });
// //             })
// //             .catch(err => {
// //                 res.status(400).json({ message: err });
// //             });
// //     }
// // });

// MyBalanceBook.post("/my-balance-book", authenticateToken, (req, res) => {
//     // If frontend sends an array, just take the first item
//     const entry = Array.isArray(req.body) ? req.body[0] : req.body;

//     const { cash, bank, currency, credit } = entry;

//     if (!currency) return res.status(400).json({ message: "Currency is required" });

//     // UPSERT Logic: Update if exists, otherwise Insert
//     const updateQuery = `UPDATE dai_balance SET cash = ?, bank = ?, credit = ? WHERE currency = ?`;

//     connection.query(updateQuery, [cash, bank, credit, currency], (err, result) => {
//         if (err) return res.status(500).json({ message: err.message });

//         if (result.affectedRows === 0) {
//             const insertQuery = `INSERT INTO dai_balance (cash, bank, currency, credit) VALUES (?, ?, ?, ?)`;
//             connection.query(insertQuery, [cash, bank, currency, credit], (insErr, insRes) => {
//                 if (insErr) return res.status(500).json({ message: insErr.message });
//                 return res.status(201).json({ message: "Record Update Successfully" });
//             });
//         } else {
//             return res.status(200).json({ message: "Record Saved Successfully" });
//         }
//     });
// });

// MyBalanceBook.delete("/my-balance-delete", (req, res) => {
//     let id = req.query.id;
//     console.log("For Delete Id Received", id);

//     if (!id || isNaN(id)) {
//         return res.status(400).json({ error: "Invalid or missing deleteId" });
//     }

//     let query = `DELETE FROM dai_balance WHERE id = ?`;

//     connection.query(query, [id], (error) => {
//         if (error) {
//             console.log("Error in delete query:", error);
//             return res.status(500).json({ error: error.message });
//         }
//         res.status(201).json({ message: "my-balance-data deleted successfully" });
//     });
// });

// module.exports = MyBalanceBook;


const express = require('express');
const connection = require('../../connection.js');
const helper = require('../../helper.js');
const { authenticateToken } = require('../../authMiddleware');
const { auditCrud } = require('../../services/auditMutationHelper.js');
const { buildUserContext } = require('../../tenantHelper.js');
const MyBalanceBook = express.Router();

MyBalanceBook.use(express.json());

// Balance Book uses `dai_book` (book, currency, balance, company).
// Response maps to UI fields: bank ← book, cash ← balance.

// 1. GET API
MyBalanceBook.get("/balance/get", authenticateToken, (req, res) => {
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) {
        return res.status(403).json({
            status: false,
            message: "Valid tenant company context is required",
        });
    }

    const query = `
        SELECT id,
               book AS bank,
               currency,
               balance AS cash,
               company,
               0 AS credit
        FROM dai_book
        WHERE company = ? AND (deleted = 0 OR deleted IS NULL)
        ORDER BY book ASC, currency ASC, id ASC
    `;
    connection.query(query, [companyId], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.status(200).json({
            message: "Balance Data Retrieved Successfully",
            Data: results,
        });
    });
});

// 2. POST API — id > 0 = update, id = 0 = insert (match book + currency)
MyBalanceBook.post("/my-balance-book", authenticateToken, async (req, res) => {
    const companyId = buildUserContext(req).companyId;
    if (!companyId || companyId <= 0) {
        return res.status(403).json({ status: false, message: "Valid tenant company context is required" });
    }
    const entry = Array.isArray(req.body) ? req.body[0] : req.body;
    const { id, cash, bank, currency, book, balance } = entry;

    const safeId = Number(id) || 0;
    const safeBalance = Number(balance ?? cash) || 0;
    const safeBook = String(book || bank || "").trim();
    const safeCurrency = String(currency || "").trim();

    if (!safeBook) {
        return res.status(400).json({ message: "Book name is required" });
    }
    if (!safeCurrency) {
        return res.status(400).json({ message: "Currency is required" });
    }

    const newValue = {
        book: safeBook,
        currency: safeCurrency,
        balance: safeBalance,
        company: companyId,
    };

    const logSave = async (actionType, recordId, oldValue) => {
        await auditCrud({
            actionType,
            moduleName: "My Balance",
            recordId,
            recordReference: `${safeBook} ${safeCurrency}`,
            oldValue,
            newValue: { ...newValue, id: recordId },
        });
    };

    try {
        const outcome = await helper.runInTransaction(async (q) => {
            if (safeId > 0) {
                const oldRows = await q(
                    "SELECT * FROM dai_book WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1",
                    [safeId, companyId]
                );
                const oldRow = oldRows?.[0] || null;
                if (!oldRow) {
                    const err = new Error("Balance record not found or access denied");
                    err.statusCode = 404;
                    throw err;
                }
                await q(
                    "UPDATE dai_book SET book = ?, currency = ?, balance = ?, company = ? WHERE id = ? AND company = ?",
                    [safeBook, safeCurrency, safeBalance, companyId, safeId, companyId]
                );
                return { status: 200, actionType: "UPDATE", recordId: safeId, oldRow, message: "Record Updated Successfully" };
            }

            const existingRows = await q(
                "SELECT * FROM dai_book WHERE book = ? AND currency = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1 FOR UPDATE",
                [safeBook, safeCurrency, companyId]
            );
            const existing = existingRows?.[0] || null;

            if (existing) {
                await q(
                    "UPDATE dai_book SET balance = ? WHERE id = ? AND company = ?",
                    [safeBalance, existing.id, companyId]
                );
                return { status: 200, actionType: "UPDATE", recordId: existing.id, oldRow: existing, message: "Record Updated Successfully" };
            }

            const insertResult = await q(
                "INSERT INTO dai_book (book, currency, balance, company) VALUES (?, ?, ?, ?)",
                [safeBook, safeCurrency, safeBalance, companyId]
            );
            return { status: 201, actionType: "CREATE", recordId: insertResult.insertId, oldRow: null, message: "New Record Created Successfully" };
        });

        await logSave(outcome.actionType, outcome.recordId, outcome.oldRow);
        return res.status(outcome.status).json({ message: outcome.message });
    } catch (err) {
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
});

// 3. DELETE API
MyBalanceBook.delete("/my-balance-delete", authenticateToken, async (req, res) => {
    const companyId = buildUserContext(req).companyId;
    const id = parseInt(req.query.deleteId, 10);

    if (!id || isNaN(id)) {
        return res.status(400).json({ error: "ID is required" });
    }
    if (!companyId || companyId <= 0) {
        return res.status(403).json({ error: "Valid tenant company context is required" });
    }

    try {
        const oldRow = await helper.runInTransaction(async (q) => {
            const rows = await q(
                `SELECT * FROM dai_book WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL) LIMIT 1`,
                [id, companyId]
            );
            const found = rows && rows.length > 0 ? rows[0] : null;
            if (!found) {
                const err = new Error("Balance record not found");
                err.statusCode = 404;
                throw err;
            }
            await q(
                `UPDATE dai_book SET deleted = 1, deleted_at = NOW(), deleted_by = ? WHERE id = ? AND company = ? AND (deleted = 0 OR deleted IS NULL)`,
                [req.user?.user_id || null, id, companyId]
            );
            return found;
        });
        await auditCrud({
            actionType: "DELETE",
            moduleName: "My Balance",
            recordId: id,
            recordReference: oldRow?.book || oldRow?.currency || String(id),
            oldValue: oldRow,
        });
        res.status(200).json({ message: "Deleted successfully" });
    } catch (error) {
        res.status(error.statusCode || 500).json({ error: error.message });
    }
});

module.exports = MyBalanceBook;