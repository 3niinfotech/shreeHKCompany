import React from "react";
import { Tag } from "antd";
import useBranchCompanies from "../../hooks/useBranchCompanies";

const CompanyCodeBadge = ({ companyId, code, name, title, style }) => {
  const { options: branchCompanies } = useBranchCompanies();

  const match = (branchCompanies || []).find((c) => {
    if (companyId != null && companyId !== "" && Number(c.value) === Number(companyId)) return true;
    if (code && c.code && c.code.toLowerCase() === String(code).trim().toLowerCase()) return true;
    if (name && c.name && c.name.toLowerCase() === String(name).trim().toLowerCase()) return true;
    return false;
  });

  const bgColor = match?.color_code || null;
  const textColor = match?.header_text_color || "#ffffff";

  if (bgColor) {
    return (
      <Tag
        title={title || match?.name || undefined}
        style={{
          fontWeight: 600,
          backgroundColor: bgColor,
          borderColor: bgColor,
          color: textColor,
          ...style,
        }}
      >
        {code}
      </Tag>
    );
  }

  return (
    <Tag color="blue" title={title || match?.name || undefined} style={{ fontWeight: 600, ...style }}>
      {code}
    </Tag>
  );
};

export default CompanyCodeBadge;
