import React, { useEffect, useRef } from "react";
import { Button, Space, Typography } from "antd";
import { PrinterOutlined } from "@ant-design/icons";

const { Text } = Typography;

const TallyReportShell = ({ title, helpText, onBack, children }) => {
  const wrapRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        const openModalClose = document.querySelector(".ant-modal-wrap:not([style*='display: none']) .ant-modal-close");
        if (openModalClose) {
          openModalClose.click();
          return;
        }
        onBack?.();
        return;
      }
      if (e.key === "Enter" && wrapRef.current?.contains(document.activeElement)) {
        const row = document.activeElement?.closest?.(".ant-table-row");
        if (row) {
          const drill = row.querySelector("a, button, .ant-table-row-expand-icon");
          if (drill) {
            e.preventDefault();
            drill.click();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onBack]);

  return (
    <div ref={wrapRef}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15, color: "#0f172a" }}>{title}</div>
          {helpText && <Text type="secondary" style={{ fontSize: 12 }}>{helpText} (Enter on row to drill down, Esc to go back)</Text>}
        </div>
        <Space>
          <Button size="small" icon={<PrinterOutlined />} onClick={() => window.print()}>
            Print
          </Button>
        </Space>
      </div>
      {children}
    </div>
  );
};

export default TallyReportShell;
