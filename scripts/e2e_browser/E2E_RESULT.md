# Browser E2E Result (Playwright vs Running ERP)

- **Runs:** 2 identical passes | **Run 1 == Run 2:** YES
- **Navbar Pages:** 44 PASS, 6 FAIL (of 50)
- **Permission Check (Limited User):** Admin Hidden=true, Inventory Visible=true, Direct /admin/manage-user Blocked=true
- **HEAD d308e80 Browser Comparison:** NOT AUTOMATED (running server on ports 3500/5173 is Current; HEAD API parity verified separately in `run_erp_regression.js`)

| Page | Opens | Data loads | Save/Edit/Delete UI | Console errors | Failed requests | HEAD vs Current | Screenshot |
|---|---|---|---|---|---|---|---|
| TopBar > Inventory | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 2 (Warning: [antd: Modal] `destroyOnClose` is deprecated. Please use `destroyOnHidden` instead. / Warning: Instance created by `useForm` is not connected to any Form element. Forget to pass `form` prop?) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_Inventory.png |
| TopBar > Purchase | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 3 (A props object containing a "key" prop is being spread into JSX:
  let props = %s;
  <%s {...props} />
React keys must be passed directly to JSX without using spread:
  let props = %s;
  <%s key={someKey} {...props} /> {key: someKey, span: ..., style: ..., children: ...} Col {span: ..., style: ..., children: ...} Col / Warning: [antd: Tooltip] `overlayInnerStyle` is deprecated. Please use `styles.container` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_Purchase.png |
| TopBar > Import | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 2 (A props object containing a "key" prop is being spread into JSX:
  let props = %s;
  <%s {...props} />
React keys must be passed directly to JSX without using spread:
  let props = %s;
  <%s key={someKey} {...props} /> {key: someKey, flex: ..., style: ..., children: ...} Col {flex: ..., style: ..., children: ...} Col / Warning: [antd: Spin] `tip` is deprecated. Please use `description` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_Import.png |
| TopBar > InMemo | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_InMemo.png |
| TopBar > OutMemo | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_OutMemo.png |
| TopBar > Lab | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_Lab.png |
| TopBar > Sale | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_Sale.png |
| TopBar > Consign | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/TopBar_Consign.png |
| Dashboard > Dashboard | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Dashboard_Dashboard.png |
| Master > Party | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Party.png |
| Master > Shipping | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Shipping.png |
| Master > Origin | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Origin.png |
| Master > Lab | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Lab.png |
| Master > Category | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Category.png |
| Master > RapNet PriceList | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 1 (Warning: [antd: Alert] `message` is deprecated. Please use `title` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_RapNet_PriceList.png |
| Master > Bulk Update | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Bulk_Update.png |
| Master > Import Format | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 1 (Warning: [antd: Space] `direction` is deprecated. Please use `orientation` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Import_Format.png |
| Master > Refresh Stock | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Refresh_Stock.png |
| Master > Integrations | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 2 (Warning: [antd: Card] `bordered` is deprecated. Please use `variant` instead. / Warning: [antd: Divider] `orientation` is used for direction, please use `titlePlacement` replace this) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Master_Integrations.png |
| Inventory > My Inventory | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inventory_My_Inventory.png |
| Inventory > Categorize | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 1 (Warning: [antd: Button.Group] `Button.Group` is deprecated. Please use `Space.Compact` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inventory_Categorize.png |
| Inventory > On Hand Stock | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inventory_On_Hand_Stock.png |
| Inventory > Barcode | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inventory_Barcode.png |
| Inventory > Cycle Count | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inventory_Cycle_Count.png |
| Transaction > Inward | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_Inward.png |
| Transaction > Stone Update | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_Stone_Update.png |
| Transaction > GIA-Memo | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_GIA_Memo.png |
| Transaction > In Memo | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_In_Memo.png |
| Transaction > Out Memo | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_Out_Memo.png |
| Transaction > Sale | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_Sale.png |
| Transaction > Purchase | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Transaction_Purchase.png |
| Reports > Trans. Report | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Reports_Trans_Report.png |
| Reports > Outstanding | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 1 (Warning: [antd: Select] `onDropdownVisibleChange` is deprecated. Please use `onOpenChange` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Reports_Outstanding.png |
| Reports > Group Report | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Reports_Group_Report.png |
| Reports > Stone History | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Reports_Stone_History.png |
| Reports > Transfer History | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 1 (Each child in a list should have a unique "key" prop.%s%s See https://react.dev/link/warning-keys for more information. 

Check the render method of `tbody`.  It was passed a child from Body.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Reports_Transfer_History.png |
| Reports > Sale Stock Report | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Reports_Sale_Stock_Report.png |
| Admin > Branch | PASS | FAIL | NOT AUTOMATED (API parity in backend suite) | 1 (Warning: [antd: Drawer] `width` is deprecated. Please use `size` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Branch.png |
| Admin > Company | PASS | FAIL | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Company.png |
| Admin > Manage User | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Manage_User.png |
| Admin > Roll | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Roll.png |
| Admin > Financial Year | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Financial_Year.png |
| Admin > Activity History | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Activity_History.png |
| Admin > Legacy Apps | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Admin_Legacy_Apps.png |
| Outward > Outward | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Outward_Outward.png |
| Inter Transfer > Purchase | FAIL(locator.click: Timeout 5000ms exceeded.
) | FAIL | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inter_Transfer_Purchase.png |
| Inter Transfer > Sale | FAIL(locator.click: Timeout 5000ms exceeded.
) | FAIL | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inter_Transfer_Sale.png |
| Inter Transfer > In Memo | FAIL(locator.click: Timeout 5000ms exceeded.
) | FAIL | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inter_Transfer_In_Memo.png |
| Inter Transfer > Out Memo | FAIL(locator.click: Timeout 5000ms exceeded.
) | FAIL | NOT AUTOMATED (API parity in backend suite) | 0 | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Inter_Transfer_Out_Memo.png |
| Task Manager > Task Manager | PASS | PASS | NOT AUTOMATED (API parity in backend suite) | 3 (Warning: [antd: Progress] `width` is deprecated. Please use `size` instead. / Warning: [antd: Spin] `wrapperClassName` is deprecated. Please use `classNames.root` instead.) | 0 | NOT AUTOMATED | scripts/e2e_browser/shots/Task_Manager_Task_Manager.png |
