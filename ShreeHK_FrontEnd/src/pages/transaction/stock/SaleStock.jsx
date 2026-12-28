import TransactionStockTemplate, { defaultProductColumns } from './TransactionStockTemplate';
import { TRANSACTION_STOCK_KEYS } from '../../../api/services/transactionStockService';
import { ENDPOINTS } from '../../../api/endpoints';

const saleProductColumns = defaultProductColumns.filter((col) => col.key !== 'parent_sku');

const SaleStock = () => (
  <TransactionStockTemplate
    title="Sale Stock"
    invoiceTitle="Sale Invoice"
    queryKey={TRANSACTION_STOCK_KEYS.sale}
    listEndpoint={ENDPOINTS.transactionStock.outward.list}
    stockType="sale"
    deleteEndpoint={ENDPOINTS.transactionStock.outward.delete}
    entryPath="/transaction/sale/entry"
    infiniteScroll
    productColumns={saleProductColumns}
    typeFilterOptions={[
      { value: 'sale', label: 'Sale' },
      { value: 'export', label: 'Export' },
    ]}
    actions={{
      showReturn: true,
      returnBtnText: 'Sale',
      returnVariant: 'sale',
      returnEndpoint: ENDPOINTS.transactionStock.outward.return,
      showPrint: true,
      showDelete: true,
      showEdit: true,
      showToExport: true,
      toExportBtnText: 'Export',
      toExportEndpoint: ENDPOINTS.transactionStock.outward.toExport,
      printType: 'sale',
      typeWidth: 80,
      referenceWidth: 80,
      entryWidth: 80,
      partyWidth: 160,
      invoiceWidth: 120,
      dateWidth: 85,
    }}
  />
);

export default SaleStock;
