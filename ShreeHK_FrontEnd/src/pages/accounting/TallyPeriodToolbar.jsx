import React from "react";
import { Button, DatePicker, Space } from "antd";
import { BaseModal } from "../../components/common/modals";
import useTallyReportShortcuts from "./useTallyReportShortcuts";

const { RangePicker } = DatePicker;

const TallyPeriodToolbar = ({
  dateRange,
  onDateRangeChange,
  asOnDate,
  onAsOnDateChange,
  onApply,
  detailed: controlledDetailed,
  onToggleDetailed,
}) => {
  const { detailed, toggleDetailed, periodModalOpen, setPeriodModalOpen } = useTallyReportShortcuts({ defaultDetailed: true });
  const isDetailed = controlledDetailed !== undefined ? controlledDetailed : detailed;
  const handleToggle = onToggleDetailed || toggleDetailed;

  return (
    <>
      <Space size={6}>
        <Button size="small" onClick={() => setPeriodModalOpen(true)}>F2: Period</Button>
        <Button size="small" onClick={handleToggle}>Alt+F1: {isDetailed ? "Condensed" : "Detailed"}</Button>
      </Space>
      <BaseModal
        open={periodModalOpen}
        title="Change Period (F2)"
        onCancel={() => setPeriodModalOpen(false)}
        onSave={() => {
          setPeriodModalOpen(false);
          if (onApply) onApply();
        }}
        saveText="Apply"
        width={420}
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          {onDateRangeChange ? (
            <RangePicker value={dateRange} onChange={onDateRangeChange} format="YYYY-MM-DD" style={{ width: "100%" }} />
          ) : (
            <DatePicker value={asOnDate} onChange={onAsOnDateChange} format="YYYY-MM-DD" style={{ width: "100%" }} />
          )}
        </Space>
      </BaseModal>
    </>
  );
};

export default TallyPeriodToolbar;
