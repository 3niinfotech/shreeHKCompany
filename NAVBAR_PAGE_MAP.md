# Navbar & Menu Bar Page-by-Page Regression Map (`42` Menu Routes + `8` Top Bar Shortcuts = `50` Entries)

## STEP 1 & STEP 2: Page Map & Change-Impact (`HEAD d308e80` vs Current, All Accounting Flags OFF)

| Navbar Entry | Dropdown Item | Route | Component | Backend Endpoints | Touched by Diff? | Risk |
|---|---|---|---|---|---|---|
| **Top Bar** | Inventory | `/inventory/my-inventory` | `DiamondInventoryTable.jsx` | `/product/inventory`, `/product/save`, `/product/bulk-stone-type` | **YES:** Added `Set Growth Type` bulk action (`InventoryActionPanel.jsx`, `inventoryActionConfig.js`, `DiamondInventoryTable.jsx`) | LOW |
| **Top Bar** | Purchase | `/transaction/purchase` | `PurchaseStock.jsx` | `/transaction/purchase-stock/list`, `/transaction/inward-stock/return` | **YES:** `inwardRoutes`/`transactionStockService` gated hooks; `MemoConvertModal` sends `return_date` | LOW |
| **Top Bar** | Import | `/transaction/inward/import` | `InwordImport.jsx` | `/inward/save`, `/common/getIncrement` | **YES:** `FOR UPDATE` on `dai_incrementid`; `postInward` gated hook (OFF = no-op) | LOW |
| **Top Bar** | InMemo | `/transaction/in-memo` | `InMemoStock.jsx` | `/transaction/inward-stock/list`, `/inward-stock/return`, `/memo-to-purchase` | **YES:** `inward-stock/return` requires `return_date` (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Top Bar** | OutMemo | `/transaction/out-memo` | `OutMemoStock.jsx` | `/transaction/outward-stock/list`, `/outward-stock/return`, `/memo-to-sale` | **YES:** `outward-stock/return` requires `return_date` (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Top Bar** | Lab | `/transaction/gia-memo` | `GIAMemoStock.jsx` | `/transaction/gia/list`, `/transaction/gia/return` | **YES:** `deleteGia` has gated reversal hook (OFF = no-op) | LOW |
| **Top Bar** | Sale | `/transaction/sale` | `SaleStock.jsx` | `/transaction/outward-stock/list`, `/outward-stock/return`, `/to-export` | **YES:** `outward-stock/return` requires `return_date` (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Top Bar** | Consign | `/transaction/out-memo?type=consign` | `OutMemoStock.jsx` | `/transaction/outward-stock/list`, `/outward-stock/return` | **YES:** Same as OutMemo (`return_date` required on return) | MEDIUM |
| **Dashboard** | Dashboard | `/dashboard` | `DashBoard.jsx` | `/dashboard/*` | **NO** (only shared `jwt.js` startup check) | LOW |
| **Master** | Party | `/master/company-details` | `Company/index.jsx` | `/company/*` | **YES:** `companyRoutes.js` delete check adds `is_deleted = 0` filter on `acc_transaction` | LOW |
| **Master** | Shipping | `/master/shipping-details` | `Shipping/index.jsx` | `/shipping/*` | **NO** | LOW |
| **Master** | Origin | `/master/origin` | `Origin/index.jsx` | `/origin/*` | **NO** | LOW |
| **Master** | Lab | `/master/lab` | `Lab/index.jsx` | `/lab/*` | **NO** | LOW |
| **Master** | Category | `/master/category` | `Category/index.jsx` | `/category/*` | **NO** | LOW |
| **Master** | RapNet PriceList | `/master/rapnet-pricelist` | `RapNetPriceList.jsx` | `/rapnet/*` | **NO** | LOW |
| **Master** | Bulk Update | `/master/bulk-update` | `BulkUpdate.jsx` | `/bulk/*` | **NO** | LOW |
| **Master** | Import Format | `/master/import-format` | `ImportFormat.jsx` | `/import-format/*` | **NO** | LOW |
| **Master** | Refresh Stock | `/master/refresh-stock` | `RefreshStock.jsx` | `/product/refresh` | **NO** | LOW |
| **Master** | Integrations | `/master/integrations` | `Integrations.jsx` | `/integration/*` | **NO** | LOW |
| **Inventory** | My Inventory | `/inventory/my-inventory` | `DiamondInventoryTable.jsx` | `/product/inventory`, `/product/bulk-stone-type` | **YES:** Added `Set Growth Type` bulk action (UI addition only) | LOW |
| **Inventory** | Categorize | `/inventory/categorize-inventory` | `Category.jsx` | `/product/categorize/*` | **NO** | LOW |
| **Inventory** | On Hand Stock | `/inventory/on-hand-stock` | `OnHandStock.jsx` | `/product/inventory` | **NO** | LOW |
| **Inventory** | Barcode | `/inventory/barcode` | `Barcode.jsx` | `/product/inventory` | **NO** | LOW |
| **Inventory** | Cycle Count | `/inventory/cycle-count` | `CycleCount.jsx` | `/product/inventory` | **NO** | LOW |
| **Transaction** | Inward | `/transaction/inward/import` | `InwordImport.jsx` | `/inward/save`, `/inward/update`, `/common/getIncrement` | **YES:** `FOR UPDATE` on `dai_incrementid`; `postInward` gated hook | LOW |
| **Transaction** | Stone Update | `/transaction/stone-update` | `StoneUpdate.jsx` | `/product/detail`, `/product/save` | **YES:** Added `Growth Type` dropdown (`stone_type` validated on `/product/save`) | LOW |
| **Transaction** | GIA-Memo | `/transaction/gia-memo` | `GIAMemoStock.jsx` | `/transaction/gia/*` | **YES:** `deleteGia` gated reversal hook | LOW |
| **Transaction** | In Memo | `/transaction/in-memo` | `InMemoStock.jsx` | `/transaction/inward-stock/*` | **YES:** `return_date` required on return (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Transaction** | Out Memo | `/transaction/out-memo` | `OutMemoStock.jsx` | `/transaction/outward-stock/*` | **YES:** `return_date` required on return (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Transaction** | Sale | `/transaction/sale` | `SaleStock.jsx` | `/transaction/outward-stock/*` | **YES:** `return_date` required on return (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Transaction** | Purchase | `/transaction/purchase` | `PurchaseStock.jsx` | `/transaction/purchase-stock/*` | **YES:** `inward/update` & `delete` have gated hooks | LOW |
| **Reports** | Trans. Report | `/report/transaction` | `TransactionReport.jsx` | `/report/transaction` | **NO** | LOW |
| **Reports** | Outstanding | `/report/outstanding` | `OutStandingReport.jsx` | `/report/outstanding` | **NO** | LOW |
| **Reports** | Group Report | `/report/group-report` | `GroupReport.jsx` | `/report/group` | **NO** | LOW |
| **Reports** | Stone History | `/report/stone-history` | `StoneHistory.jsx` | `/report/stone-history` | **NO** | LOW |
| **Reports** | Transfer History | `/report/stone-transfer-history` | `TransferHistory.jsx` | `/report/transfer-history` | **NO** | LOW |
| **Reports** | Sale Stock Report | `/report/sale-stock` | `SaleStoneReport.jsx` | `/report/sale-stock` | **NO** | LOW |
| **Admin** | Branch | `/admin/branch` | `BranchList.jsx` | `/admin/branch/*` | **NO** | LOW |
| **Admin** | Company | `/admin/tenant-company` | `TenantCompanyList.jsx` | `/admin/company/*` | **YES:** `tenantCompanyRoutes.js` wraps company create + seed in meta tx | LOW |
| **Admin** | Manage User | `/admin/manage-user` | `ManageUser.jsx` | `/user/*` | **YES:** `userRoutes.js` imports `config/jwt.js` | LOW |
| **Admin** | Roll | `/admin/roll` | `AdvancedRollPage.jsx` | `/roll/*` | **YES:** `permissionRegistry.js` adds 6 `accounting.*` keys (no old key changed) | LOW |
| **Admin** | Financial Year | `/admin/fiscal-year` | `FiscalYearAdmin.jsx` | `/portal/fiscal-year/*` | **NO** | LOW |
| **Admin** | Activity History | `/admin/activity-history` | `ActivityHistory.jsx` | `/admin/activity-log` | **NO** | LOW |
| **Admin** | Legacy Apps | `/admin/legacy-apps` | `LegacyAppsScope.jsx` | `/admin/legacy-apps` | **NO** | LOW |
| **Outward** | Outward | `/outward` | `OutWord.jsx` | `/outward/sendTo`, `/outward/update` | **YES:** `outwardService.js` adds gated `postOutward` hook (OFF = no-op) | LOW |
| **Inter Transfer** | Purchase | `/inter-transfer/purchase` | `InterTransferPurchaseStock.jsx` | `/transaction/purchase-stock/list` | **NO** | LOW |
| **Inter Transfer** | Sale | `/inter-transfer/sale` | `InterTransferSaleStock.jsx` | `/transaction/outward-stock/*` | **YES:** `return_date` required on return (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Inter Transfer** | In Memo | `/inter-transfer/in-memo` | `InterTransferInMemoStock.jsx` | `/transaction/inward-stock/*` | **YES:** `return_date` required on return (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Inter Transfer** | Out Memo | `/inter-transfer/out-memo` | `InterTransferOutMemoStock.jsx` | `/transaction/outward-stock/*` | **YES:** `return_date` required on return (`400` if missing); `MemoConvertModal` sends it | MEDIUM |
| **Task Manager** | Task Manager | `/task-manager` | `TaskManager.jsx` | `/tasks/*` | **NO** | LOW |

**Totals:** `50` entries (`42` unique menu routes + `8` top-bar quick links): **Touched (`YES`):** `25` entries | **Untouched (`NO`):** `25` entries.
