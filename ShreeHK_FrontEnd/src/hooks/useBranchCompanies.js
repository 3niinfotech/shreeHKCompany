import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { useFetchApi } from "../api/ApiFunction";
import { ENDPOINTS } from "../api/endpoints";
import useAuthStore from "../store/Auth.Store";
import useAccountingCompanyStore from "../store/accountingCompany.store";

const parseBanks = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = typeof val === "string" ? JSON.parse(val) : val;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

/**
 * Branch-scoped tenant companies for compulsory Company dropdown.
 * Login HK → dropdown shows ShreeHK International, KG Infrastructure, etc.
 */
export default function useBranchCompanies() {
  const location = useLocation();
  const sessionCompanyId = useAuthStore((s) => s.companyId);
  const accountingCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const branchId = useAuthStore((s) => s.branchId);
  const branchName = useAuthStore((s) => s.branchName);
  const isAccountingRoute = location.pathname.startsWith("/accounting");
  const effectiveCompanyId =
    isAccountingRoute && accountingCompanyId ? Number(accountingCompanyId) : sessionCompanyId;

  const { data, isLoading, refetch, isFetching, isError, error } = useFetchApi(
    "branchCompanies",
    ENDPOINTS.portal.branchCompanies,
    { branchId: Number(branchId) || undefined },
    "GET",
    {
      enabled: Boolean(Number(sessionCompanyId) > 0 || Number(branchId) > 0),
      staleTime: 60 * 1000,
    }
  );

  const options = useMemo(() => {
    const rows = data?.Data || [];
    return rows.map((c) => ({
      value: Number(c.id),
      label: c.shortcutName ? `(${c.shortcutName}) ${c.name}` : c.name,
      name: c.name || "",
      code: c.shortcutName || "",
      color_code: c.color_code || null,
      header_text_color: c.header_text_color || null,
      address: c.address || "",
      number: c.number || "",
      email: c.email || "",
      website: c.website || "",
      rapnetId: c.rapnet_id || "",
      bank_details: c.bank_details || null,
      banks: parseBanks(c.bank_details),
    }));
  }, [data]);

  const defaultCompanyId = useMemo(() => {
    const sid = effectiveCompanyId != null ? Number(effectiveCompanyId) : null;
    if (sid && options.some((o) => Number(o.value) === sid)) return sid;
    return options[0]?.value ?? sid ?? undefined;
  }, [options, effectiveCompanyId]);

  return {
    options,
    defaultCompanyId,
    branchId: data?.branchId ?? branchId ?? null,
    branchName: data?.branchName ?? branchName ?? null,
    isLoading: isLoading || isFetching,
    isError,
    error,
    refetch,
  };
}
