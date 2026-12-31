import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button, Layout, Modal, Tooltip } from "antd";
import TopbarSearch from "../sub_component/TopBarSearch";
import ProfileDropdown from "../sub_component/ProfileDropdown";
import AccountingHeaderButton from "../sub_component/AccountingHeaderButton";
// import NotificationDropdown from "../sub_component/NotificationDropdown";
import TaskHeaderButton from "../sub_component/TaskHeaderButton";
import NavBar from "./NavBar";
import SkuActionModal from "../../hooks/useSkuModalAction";
import styles from "../../assets/scss/layout/header.module.scss";
import { Link, useNavigate } from "react-router-dom";
import { Gem, Menu, Wifi, WifiOff, RefreshCw, CheckCircle2, Database, Boxes, FileCheck, Send, ShoppingCart, ShoppingBag, Package, FlaskConical, ArrowLeftRight, Import } from "lucide-react";
import useAuthStore from "../../store/Auth.Store";
// import logo from "../../assets/loader/softWare_Header_white.svg";
import { PAUSE_BACKGROUND_API } from "../../api/pauseBackgroundApi";
import { prefetchRoute } from "../../routes/routePrefetch";
import { normalizeHexColor } from "../../utils/colorUtils";
import useBranchCompanies from "../../hooks/useBranchCompanies";

const { Header: AntHeader } = Layout;

const HEADER_QUICK_ROUTES = {
  inventory: "/inventory/my-inventory",
  import: "/transaction/inward/import",
  inMemo: "/transaction/in-memo",
  outMemo: "/transaction/out-memo",
  sale: "/transaction/sale",
  purchase: "/transaction/purchase",
  consign: "/transaction/out-memo?type=consign",
  lab: "/transaction/gia-memo",
  interTransfer: "/inter-transfer/company-transfer",
};

const prefetchHeaderRoute = (path) => {
  const routePath = String(path || "").split("?")[0];
  prefetchRoute(routePath);
};

const HEALTH_DEDUPE_MS = 1500;
let healthInFlight = false;
let lastHealthCheckAt = 0;
const API_BASE_URL = String(
  import.meta.env.VITE_NODE_API_URL || (import.meta.env.PROD ? "https://crmapi.shreehk.com" : "")
).replace(/\/$/, "");

const ConnectionStatusPill = ({ isOnline }) => (
  <div
    className={`${styles.connectionStatus} ${isOnline ? styles.online : styles.offline}`}
    title={isOnline ? "Internet and server connected" : "Internet or server unavailable"}
    role="status"
    aria-live="polite"
    aria-label={isOnline ? "Connection status: online" : "Connection status: offline"}
  >
    <span className={styles.statusIndicator} aria-hidden="true">
      <span className={styles.statusPulseRing} />
      <span className={styles.statusPulseRing} />
      <span className={styles.statusDot} />
    </span>
    <span className={styles.statusLabel}>{isOnline ? "Online" : "Offline"}</span>
  </div>
);

const NetworkStatusModal = ({ open, type, onRetry, onDismiss, autoCloseMs }) => {
  const isOnline = type === "online";
  return (
    <Modal
      open={open}
      footer={null}
      closable={false}
      centered
      mask={{ closable: false }}
      width={440}
      classNames={{ root: styles.networkModalRoot }}
      destroyOnHidden
    >
      <div className={`${styles.networkModalBody} ${isOnline ? styles.online : styles.offline}`}>
        <div className={styles.networkModalHero}>
          <div className={styles.networkModalIconWrap} aria-hidden="true">
            <span className={styles.networkModalPulse} />
            <span className={styles.networkModalPulse} />
            <div className={styles.networkModalIcon}>
              {isOnline ? <CheckCircle2 size={38} strokeWidth={2.2} /> : <WifiOff size={38} strokeWidth={2.2} />}
            </div>
          </div>
          <span className={styles.networkModalBadge}>
            {isOnline ? "Connection Restored" : "No Connection"}
          </span>
        </div>

        <div className={styles.networkModalContent}>
          <div className={styles.networkModalTitle}>
            {isOnline ? "You're Back Online" : "You are Offline"}
          </div>
          <div className={styles.networkModalSubTitle}>
            {isOnline
              ? "Internet connection restored. Your session is active and data will sync normally."
              : "We can't reach the server right now. Check your network or VPN, then try again."}
          </div>

          {!isOnline && (
            <ul className={styles.networkModalTips}>
              <li>Verify Wi‑Fi or mobile data is enabled</li>
              <li>Confirm the backend server is running</li>
              <li>Wait a moment — we'll retry automatically</li>
            </ul>
          )}

          {isOnline && autoCloseMs > 0 && (
            <div className={styles.networkModalProgressTrack} aria-hidden="true">
              <span
                className={styles.networkModalProgressBar}
                style={{ animationDuration: `${autoCloseMs}ms` }}
              />
            </div>
          )}

          <div className={styles.networkModalActions}>
            {!isOnline && (
              <>
                <button type="button" className={styles.networkModalBtnPrimary} onClick={onRetry}>
                  <RefreshCw size={16} />
                  Retry Connection
                </button>
                {/* <button type="button" className={styles.networkModalBtnGhost} onClick={onDismiss}>
                  Dismiss
                </button> */}
              </>
            )}
            {isOnline && (
              <button type="button" className={styles.networkModalBtnPrimary} onClick={onDismiss}>
                <Wifi size={16} />
                Continue
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
};

const Header = ({
  handleLeftMenuCallBack,
  hideLogo = false,
  hideNavBar = false,
  showMenuToggle = false,
  onMenuToggle,
  bgColor,
  customBgColor,
}) => {
  const navigate = useNavigate();
  const searchInputRef = useRef(null);
  const [modalConfig, setModalConfig] = useState({ visible: false, data: null });
  const [isBrowserOnline, setIsBrowserOnline] = useState(navigator.onLine);
  const [isServerOnline, setIsServerOnline] = useState(true);
  const [statusModal, setStatusModal] = useState({ open: false, type: "offline" });
  const RECONNECT_AUTO_CLOSE_MS = 2500;
  const previousOnlineRef = useRef(navigator.onLine);
  const offlineTimerRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const authCompanyName = useAuthStore((s) => s.companyName);
  const branchName = useAuthStore((s) => s.branchName);
  const branchShortcut = useAuthStore((s) => s.branchShortcut);
  const yearLabel = useAuthStore((s) => s.yearLabel);
  const activeBranchLabel = useMemo(() => {
    const label = (branchName || branchShortcut || "").trim();
    return label || null;
  }, [branchName, branchShortcut]);
  const headerSessionLabel = useMemo(() => {
    return [activeBranchLabel, authCompanyName ? String(authCompanyName).trim() : null, yearLabel ? String(yearLabel).trim() : null]
      .filter(Boolean)
      .join(" | ");
  }, [activeBranchLabel, authCompanyName, yearLabel]);
  const companyId = useAuthStore((s) => s.companyId);
  const companyColorCode = useAuthStore((s) => s.companyColorCode);
  const companyHeaderTextColor = useAuthStore((s) => s.companyHeaderTextColor);
  const branchColorCode = useAuthStore((s) => s.branchColorCode);
  const { options: branchCompanies } = useBranchCompanies();
  const activeCompanyMeta = useMemo(
    () => (branchCompanies || []).find((c) => Number(c.value) === Number(companyId)),
    [branchCompanies, companyId]
  );
  const activeHeaderBgColor = useMemo(
    () => normalizeHexColor(activeCompanyMeta?.color_code || bgColor || customBgColor || companyColorCode || branchColorCode || null),
    [activeCompanyMeta, bgColor, customBgColor, branchColorCode, companyColorCode]
  );
  const activeHeaderTextColor = useMemo(
    () => normalizeHexColor(activeCompanyMeta?.header_text_color || companyHeaderTextColor || null),
    [activeCompanyMeta, companyHeaderTextColor]
  );

  /* Brand logo helpers commented out while logo is commented
  const displayFullName = useMemo(() => {
    return (authCompanyName && String(authCompanyName).trim()) || "ShreeHK International";
  }, [authCompanyName]);

  const displayShortName = useMemo(() => {
    const name = authCompanyName && String(authCompanyName).trim();
    if (!name) return "SI";
    const cleanWithoutSuffix = name
      .replace(/\b(Pvt\.?|Ltd\.?|Private|Limited|LLP|Inc\.?|Co\.?|Corp\.?)\b/gi, "")
      .trim();
    const target = cleanWithoutSuffix || name;
    const words = target.split(/[\s\-_/]+/).filter(Boolean);
    if (words.length >= 2) {
      return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
    }
    if (words.length === 1) {
      const caps = words[0].replace(/[^A-Z0-9]/g, "");
      if (caps.length >= 2) return caps.slice(0, 2).toUpperCase();
      return words[0].slice(0, 2).toUpperCase();
    }
    return "SI";
  }, [authCompanyName]);

  // Shortcut only in dashboard; in web view, do not show company name
  const isDashboard = location.pathname === "/dashboard" || location.pathname === "/";
  const companyName = isDashboard ? displayShortName : null;
  */

  const checkServerHealth = async () => {
    if (!navigator.onLine) {
      setIsServerOnline(false);
      return;
    }

    const now = Date.now();
    if (healthInFlight || now - lastHealthCheckAt < HEALTH_DEDUPE_MS) {
      return;
    }

    healthInFlight = true;
    lastHealthCheckAt = now;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);

    try {
      const res = await fetch(`${API_BASE_URL}/health`, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      });
      setIsServerOnline(res.ok);
    } catch {
      setIsServerOnline(false);
    } finally {
      clearTimeout(timeout);
      healthInFlight = false;
    }
  };

  useEffect(() => {
    if (PAUSE_BACKGROUND_API) return undefined;

    const markOnline = () => {
      setIsBrowserOnline(true);
      checkServerHealth();
    };
    const markOffline = () => {
      setIsBrowserOnline(false);
      setIsServerOnline(false);
    };

    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);

    checkServerHealth();
    const intervalId = setInterval(checkServerHealth, 20000);

    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
      clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus?.();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isOnline = isBrowserOnline && isServerOnline;

  useEffect(() => {
    const wasOnline = previousOnlineRef.current;

    if (!isOnline) {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (!offlineTimerRef.current) {
        offlineTimerRef.current = setTimeout(() => {
          setStatusModal({ open: true, type: "offline" });
          offlineTimerRef.current = null;
        }, 3000);
      }
    } else {
      if (offlineTimerRef.current) {
        clearTimeout(offlineTimerRef.current);
        offlineTimerRef.current = null;
      }
      if (!wasOnline) {
        setStatusModal({ open: true, type: "online" });
        reconnectTimerRef.current = setTimeout(() => {
          setStatusModal((prev) => ({ ...prev, open: false }));
          reconnectTimerRef.current = null;
        }, RECONNECT_AUTO_CLOSE_MS);
      } else {
        setStatusModal((prev) => ({ ...prev, open: false }));
      }
    }

    previousOnlineRef.current = isOnline;
  }, [isOnline]);

  useEffect(
    () => () => {
      if (offlineTimerRef.current) clearTimeout(offlineTimerRef.current);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    },
    []
  );

  const handleSkuSearch = (sku) => {
    setModalConfig({ visible: true, data: { sku } });
  };

  const handleInventoryFilterFromSearch = (suggestion) => {
    navigate("/inventory/my-inventory", {
      state: { inventorySmartFilter: suggestion },
    });
  };

  const handleSkuAction = () => {
    setModalConfig({ visible: false, data: null });
  };

  const handleMenuToggle = () => {
    if (typeof onMenuToggle === "function") {
      onMenuToggle();
      return;
    }
    if (typeof handleLeftMenuCallBack === "function") {
      handleLeftMenuCallBack();
    }
  };

  return (
    <div
      className={styles.headerStyle}
      style={
        activeHeaderBgColor || activeHeaderTextColor
          ? {
              ...(activeHeaderBgColor
                ? { "--header-custom-bg": activeHeaderBgColor, backgroundColor: activeHeaderBgColor }
                : {}),
              ...(activeHeaderTextColor
                ? { "--header-custom-text": activeHeaderTextColor, color: activeHeaderTextColor }
                : {}),
            }
          : undefined
      }
    >
      <AntHeader
        className={`${styles.appHeader} ${hideLogo ? styles.appHeaderCompact : ""}`}
        style={
          activeHeaderBgColor || activeHeaderTextColor
            ? {
                ...(activeHeaderBgColor
                  ? { "--header-custom-bg": activeHeaderBgColor, backgroundColor: activeHeaderBgColor }
                  : {}),
                ...(activeHeaderTextColor
                  ? { "--header-custom-text": activeHeaderTextColor, color: activeHeaderTextColor }
                  : {}),
              }
            : undefined
        }
      >
        <div className={styles.headerLeft}>
          {showMenuToggle && (
            <button
              type="button"
              className={styles.menuToggle}
              onClick={handleMenuToggle}
              aria-label="Toggle sidebar"
            >
              <Menu size={22} strokeWidth={2} />
            </button>
          )}

          {!hideLogo && (
            <>
              {/* Brand logo commented out per user request
              <Link to="/dashboard" className={styles.logoLink} title={displayFullName}>
                <span className={styles.logoIcon}>
                  <img src={logo} alt="logo" className={styles.logoImage} />
                </span>
                {companyName ? "" : null}
              </Link>
              */}
              {headerSessionLabel && (
                <Link to="/dashboard" className={styles.branchBadge} title={headerSessionLabel} style={{ textDecoration: "none" }}>
                  {headerSessionLabel}
                </Link>
              )}
            </>
          )}

          <div className={styles.headerSearch}>
            <TopbarSearch
              inputRef={searchInputRef}
              onSkuSearch={handleSkuSearch}
              onInventoryFilter={handleInventoryFilterFromSearch}
            />
          </div>
          <Tooltip title="Tasks">
            <span>
              <TaskHeaderButton
                buttonClassName={styles.notificationBtn}
                badgeClassName={styles.notificationBadge}
              />
            </span>
          </Tooltip>
        </div>

        <div className={styles.headerRight}>
          <div className={styles.topQuickActions}>
            <Tooltip title="My Inventory">
              <Button
                icon={<Boxes size={20} />}
                className={`${styles.topQuickBtn} ${styles.myInventoryBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.inventory)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.inventory)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.inventory)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.inventory);
                  navigate(HEADER_QUICK_ROUTES.inventory);
                }}
              >
                <span className={styles.topQuickLabel}>Inventory</span>
              </Button>
            </Tooltip>
            <Tooltip title="Purchase">
              <Button
                icon={<ShoppingBag size={20} />}
                className={`${styles.topQuickBtn} ${styles.outMemoBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.purchase)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.purchase)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.purchase)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.purchase);
                  navigate(HEADER_QUICK_ROUTES.purchase);
                }}
              >
                <span className={styles.topQuickLabel}>Purchase</span>
              </Button>
            </Tooltip>
            <Tooltip title="Inward Import">
              <Button
                icon={<Import size={20} />}
                className={`${styles.topQuickBtn} ${styles.importBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.import)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.import)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.import)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.import);
                  navigate(HEADER_QUICK_ROUTES.import);
                }}
              >
                <span className={styles.topQuickLabel}>Import</span>
              </Button>
            </Tooltip>
            <Tooltip title="In Memo">
              <Button
                icon={<FileCheck size={20} />}
                className={`${styles.topQuickBtn} ${styles.inMemoBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.inMemo)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.inMemo)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.inMemo)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.inMemo);
                  navigate(HEADER_QUICK_ROUTES.inMemo);
                }}
              >
                <span className={styles.topQuickLabel}>InMemo</span>
              </Button>
            </Tooltip>
            <Tooltip title="Out Memo">
              <Button
                icon={<Send size={20} />}
                className={`${styles.topQuickBtn} ${styles.purchaseBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo);
                  navigate(HEADER_QUICK_ROUTES.outMemo);
                }}
              >
                <span className={styles.topQuickLabel}>OutMemo</span>
              </Button>
            </Tooltip>
            <Tooltip title="Lab">
              <Button
                icon={<FlaskConical size={20} />}
                className={`${styles.topQuickBtn} ${styles.labBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.lab)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.lab)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.lab)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.lab);
                  navigate(HEADER_QUICK_ROUTES.lab);
                }}
              >
                <span className={styles.topQuickLabel}>Lab</span>
              </Button>
            </Tooltip>
            <Tooltip title="Sale">
              <Button
                icon={<ShoppingCart size={20} />}
                className={`${styles.topQuickBtn} ${styles.saleBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.sale)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.sale)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.sale)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.sale);
                  navigate(HEADER_QUICK_ROUTES.sale);
                }}
              >
                <span className={styles.topQuickLabel}>Sale</span>
              </Button>
            </Tooltip>
            <Tooltip title="Consignment">
              <Button
                icon={<Package size={20} />}
                className={`${styles.topQuickBtn} ${styles.consignBtn}`}
                onMouseEnter={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo)}
                onMouseDown={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo)}
                onFocus={() => prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo)}
                onClick={() => {
                  prefetchHeaderRoute(HEADER_QUICK_ROUTES.outMemo);
                  navigate(HEADER_QUICK_ROUTES.consign);
                }}
              >
                <span className={styles.topQuickLabel}>Consign</span>
              </Button>
            </Tooltip>
          </div>
          {/* <ConnectionStatusPill isOnline={isOnline} /> */}
          {/* Notifications hidden for now
          <Tooltip title="Notifications">
            <span>
              <NotificationDropdown
                buttonClassName={styles.notificationBtn}
                badgeClassName={styles.notificationBadge}
              />
            </span>
          </Tooltip>
          */}
          <Tooltip title="Accounting">
            <span>
              <AccountingHeaderButton
                buttonClassName={styles.accountingQuickBtn}
                iconClassName={styles.accountingNoteIcon}
                labelClassName={styles.accountingQuickLabel}
              />
            </span>
          </Tooltip>
          <Tooltip title="Profile">
            <span>
              <ProfileDropdown />
            </span>
          </Tooltip>
        </div>
      </AntHeader>
      {!hideNavBar && <NavBar />}

      <SkuActionModal
        visible={modalConfig.visible}
        skuData={modalConfig.data}
        onClose={() => setModalConfig({ visible: false, data: null })}
        onAction={handleSkuAction}
      />

      <NetworkStatusModal
        open={statusModal.open}
        type={statusModal.type}
        autoCloseMs={statusModal.type === "online" ? RECONNECT_AUTO_CLOSE_MS : 0}
        onRetry={() => {
          checkServerHealth();
        }}
        onDismiss={() => setStatusModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};

export default Header;
