import React, { useEffect, useMemo, useRef, useState } from "react";
import { Empty, Spin } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { Banknote, Building2, CheckCircle2, ChevronRight } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import BaseModal from "../common/modals/BaseModal";
import useAuthorizedMenuItems from "../../hooks/useAuthorizedMenuItems";
import useBranchCompanies from "../../hooks/useBranchCompanies";
import useAuthStore from "../../store/Auth.Store";
import useAccountingCompanyStore from "../../store/accountingCompany.store";
import { fetchCompanyYears } from "../../api/services/portalService";
import { prefetchRoute } from "../../routes/routePrefetch";
import { toastError } from "../../utils/toastNotify";
import styles from "../../assets/scss/components/accountingHeaderButton.module.scss";

const findFirstLeafPath = (items = []) => {
  for (const item of items) {
    if (Array.isArray(item.children) && item.children.length > 0) {
      const nested = findFirstLeafPath(item.children);
      if (nested) return nested;
    } else if (item.key && !String(item.key).endsWith("-menu")) {
      return item.key;
    }
  }
  return null;
};

const AccountingHeaderButton = ({ buttonClassName = "", iconClassName = "", labelClassName = "" }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const token = useAuthStore((s) => s.token);
  const sessionBranchId = useAuthStore((s) => s.branchId);
  const sessionYearId = useAuthStore((s) => s.yearId);

  const accountingCompanyId = useAccountingCompanyStore((s) => s.companyId);
  const setAccountingCompany = useAccountingCompanyStore((s) => s.setAccountingCompany);
  const clearAccountingCompany = useAccountingCompanyStore((s) => s.clearAccountingCompany);

  const menuItems = useAuthorizedMenuItems();
  const { options: companies, branchName, isLoading: isCompaniesLoading } = useBranchCompanies();

  const firstAccountingPath = useMemo(() => {
    const accountingRoot = menuItems.find((item) => item.key === "/accounting");
    return accountingRoot ? findFirstLeafPath(accountingRoot.children || []) : null;
  }, [menuItems]);

  const isAccountingActive = location.pathname.startsWith("/accounting");
  const prevAccountingRouteRef = useRef(isAccountingActive);
  const prevBranchIdRef = useRef(sessionBranchId);

  // Clear accounting company on logout or branch change
  useEffect(() => {
    if (!token) {
      clearAccountingCompany();
      return;
    }
    if (
      prevBranchIdRef.current != null &&
      sessionBranchId != null &&
      Number(prevBranchIdRef.current) !== Number(sessionBranchId)
    ) {
      clearAccountingCompany();
    }
    prevBranchIdRef.current = sessionBranchId;
  }, [token, sessionBranchId, clearAccountingCompany]);

  // Isolate React Query cache when transitioning between /accounting/* and ERP routes
  useEffect(() => {
    if (prevAccountingRouteRef.current !== isAccountingActive) {
      prevAccountingRouteRef.current = isAccountingActive;
      queryClient.removeQueries();
    }
  }, [isAccountingActive, queryClient]);

  // Open company selector modal if /accounting/* is opened directly with no accounting company selected
  useEffect(() => {
    if (isAccountingActive && !accountingCompanyId && firstAccountingPath) {
      setModalOpen(true);
    }
  }, [isAccountingActive, accountingCompanyId, firstAccountingPath]);

  if (!firstAccountingPath) {
    return null;
  }

  const handleOpenModal = () => {
    prefetchRoute(firstAccountingPath);
    setModalOpen(true);
  };

  const handleSelectCompany = async (company) => {
    if (isSwitching) return;

    const targetCompanyId = Number(company?.value);
    if (!Number.isFinite(targetCompanyId) || targetCompanyId <= 0) return;

    if (Number(accountingCompanyId) === targetCompanyId) {
      setModalOpen(false);
      if (!isAccountingActive) {
        navigate(firstAccountingPath);
      }
      return;
    }

    const prevState = useAccountingCompanyStore.getState();
    const prevContext = {
      companyId: prevState.companyId ?? null,
      yearId: prevState.yearId ?? null,
      companyName: prevState.companyName ?? null,
    };

    setIsSwitching(true);
    try {
      const cyRes = await fetchCompanyYears();
      const combos = cyRes?.data?.Data || [];
      const companyCombos = combos.filter((c) => Number(c.companyId) === targetCompanyId);
      const matchedCombo =
        companyCombos.find((c) => Number(c.yearId) === Number(sessionYearId)) || companyCombos[0];
      const resolvedYearId = matchedCombo?.yearId != null ? Number(matchedCombo.yearId) : null;

      if (!resolvedYearId) {
        throw new Error("No fiscal year found for the selected company.");
      }

      await queryClient.cancelQueries();
      setAccountingCompany({
        companyId: targetCompanyId,
        yearId: resolvedYearId,
        companyName: company.name || company.label || null,
      });
      queryClient.removeQueries();
      setModalOpen(false);
      navigate(firstAccountingPath);
    } catch (err) {
      if (prevContext.companyId && prevContext.yearId) {
        setAccountingCompany(prevContext);
      } else {
        clearAccountingCompany();
      }
      toastError(err?.message || "Failed to switch company for accounting.");
    } finally {
      setIsSwitching(false);
    }
  };

  const modalTitle = branchName ? `Branch: ${branchName}` : "Active Branch";

  return (
    <>
      <button
        type="button"
        className={`${buttonClassName} ${isAccountingActive ? styles.triggerActive : ""}`.trim()}
        aria-label="Open Accounting"
        aria-pressed={isAccountingActive}
        onMouseEnter={() => prefetchRoute(firstAccountingPath)}
        onClick={handleOpenModal}
      >
        <span className={iconClassName}>
          <Banknote size={20} strokeWidth={2} />
        </span>
        <span className={labelClassName}>Accounting</span>
      </button>

      <BaseModal
        title={modalTitle}
        subtitle="Select a company to view its accounting"
        headerIcon={<Building2 size={18} />}
        rootClassName={styles.accountingCompanyModal}
        isOpen={modalOpen}
        onClose={() => {
          if (!isSwitching) setModalOpen(false);
        }}
        contentLoading={isCompaniesLoading}
        contentSkeletonFields={3}
        footer={null}
        width={460}
        closable={!isSwitching}
        maskClosable={!isSwitching}
        content={
          <div className={styles.modalBody}>
            <div className={styles.noteBanner}>
              Only accounting data for the selected company will be displayed.
            </div>

            {isSwitching ? (
              <div className={styles.switchingOverlay}>
                <Spin size="small" />
                <span>Switching company...</span>
              </div>
            ) : null}

            {!isCompaniesLoading && companies.length === 0 ? (
              <div className={styles.emptyWrap}>
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="No accessible companies found under this branch."
                />
              </div>
            ) : (
              <div className={`${styles.companyList} ${isSwitching ? styles.listDisabled : ""}`}>
                {companies.map((company) => {
                  const isActive = Number(accountingCompanyId) === Number(company.value);
                  return (
                    <button
                      key={company.value}
                      type="button"
                      disabled={isSwitching}
                      className={`${styles.companyItem} ${isActive ? styles.companyItemActive : ""}`}
                      onClick={() => handleSelectCompany(company)}
                    >
                      <div className={styles.companyInfo}>
                        <span className={styles.companyIcon}>
                          <Building2 size={16} />
                        </span>
                        <div className={styles.companyText}>
                          <span className={styles.companyName}>{company.name || company.label}</span>
                          {company.code ? (
                            <span className={styles.companyCode}>{company.code}</span>
                          ) : null}
                        </div>
                      </div>
                      <span className={styles.companyAction}>
                        {isActive ? (
                          <span className={styles.activeBadge}>
                            <CheckCircle2 size={14} />
                            <span>Active</span>
                          </span>
                        ) : (
                          <ChevronRight size={16} className={styles.chevron} />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        }
      />
    </>
  );
};

export default React.memo(AccountingHeaderButton);
