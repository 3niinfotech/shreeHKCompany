import { useEffect, useState } from "react";

/** Collect all node keys from a hierarchical report tree for Detailed expansion. */
export function collectTreeKeys(nodes = [], out = []) {
  for (const n of nodes) {
    if (n?.key != null) out.push(n.key);
    if (Array.isArray(n?.children) && n.children.length) {
      collectTreeKeys(n.children, out);
    }
  }
  return out;
}

/**
 * Shared Tally-style keyboard shortcuts for accounting reports:
 * - F2: open period selector modal
 * - Alt+F1: toggle Detailed (expanded) vs Condensed (collapsed) view
 */
export default function useTallyReportShortcuts({ defaultDetailed = true } = {}) {
  const [detailed, setDetailed] = useState(defaultDetailed);
  const [periodModalOpen, setPeriodModalOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "F2") {
        e.preventDefault();
        setPeriodModalOpen(true);
        return;
      }
      if (e.altKey && e.key === "F1") {
        e.preventDefault();
        setDetailed((d) => !d);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return {
    detailed,
    setDetailed,
    toggleDetailed: () => setDetailed((d) => !d),
    periodModalOpen,
    setPeriodModalOpen,
  };
}
