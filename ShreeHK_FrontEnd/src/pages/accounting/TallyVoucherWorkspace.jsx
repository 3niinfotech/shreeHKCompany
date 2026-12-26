import React, { useEffect, useRef, useState } from "react";
import { Button, Tag } from "antd";
import DoubleEntryVoucherPanel from "./DoubleEntryVoucherPanel";
import styles from "./AccountingHome.module.scss";

const SHORTCUTS = [
  { key: "F4", mode: "Contra" },
  { key: "F5", mode: "Payment" },
  { key: "F6", mode: "Receipt" },
  { key: "F7", mode: "Journal" },
  { key: "F8", mode: "Sales" },
  { key: "F9", mode: "Purchase" },
];

const TallyVoucherWorkspace = ({ mode, initialTab = "entry", onModeChange, onEscape }) => {
  const containerRef = useRef(null);
  const [liveMode, setLiveMode] = useState(mode);
  const [prevMode, setPrevMode] = useState(mode);
  if (mode !== prevMode) {
    setPrevMode(mode);
    setLiveMode(mode);
  }

  useEffect(() => {
    const onKeyDown = (e) => {
      const match = SHORTCUTS.find((s) => s.key === e.key);
      if (match) {
        e.preventDefault();
        setLiveMode(match.mode);
        onModeChange?.(match.mode);
        return;
      }
      if (e.key === "Escape") {
        onEscape?.();
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onModeChange, onEscape]);

  return (
    <div ref={containerRef}>
      <div className={styles.shortcutBar}>
        {SHORTCUTS.map((s) => (
          <Button
            key={s.key}
            size="small"
            type={liveMode === s.mode && initialTab === "entry" ? "primary" : "default"}
            onClick={() => {
              setLiveMode(s.mode);
              onModeChange?.(s.mode);
            }}
          >
            <strong>{s.key}</strong> {s.mode}
          </Button>
        ))}
        <Tag color="cyan" style={{ marginLeft: "auto" }}>Enter: Next | Ctrl+A: Save | Esc: Back</Tag>
      </div>
      <DoubleEntryVoucherPanel key={initialTab} initialMode={liveMode} initialTab={initialTab} />
    </div>
  );
};

export default TallyVoucherWorkspace;
