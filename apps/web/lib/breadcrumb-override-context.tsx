"use client";

import * as React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

type BreadcrumbOverrideContextValue = {
  tailLabel: string | null;
  segmentLabels: Readonly<Record<string, string>>;
  setTailLabel: (ownerId: symbol, label: string | null) => void;
  setSegmentLabels: (ownerId: symbol, labels: Record<string, string> | null) => void;
};

const BreadcrumbOverrideContext = createContext<BreadcrumbOverrideContextValue | null>(null);

type PageOverride<T> = { pathname: string; value: T };

function mergeSegmentLabelMaps(
  owners: Map<symbol, PageOverride<Record<string, string>>>,
  pathname: string,
): Readonly<Record<string, string>> {
  const merged: Record<string, string> = {};
  for (const entry of owners.values()) {
    if (entry.pathname !== pathname) continue;
    for (const [segmentId, label] of Object.entries(entry.value)) {
      const trimmed = label.trim();
      if (trimmed) merged[segmentId] = trimmed;
    }
  }
  return merged;
}

export function BreadcrumbOverrideProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const tailOwnersRef = useRef(new Map<symbol, PageOverride<string>>());
  const segmentOwnersRef = useRef(new Map<symbol, PageOverride<Record<string, string>>>());
  const [version, setVersion] = useState(0);

  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const setTailLabel = useCallback(
    (ownerId: symbol, label: string | null) => {
      if (label?.trim()) {
        tailOwnersRef.current.set(ownerId, { pathname, value: label.trim() });
      } else if (tailOwnersRef.current.get(ownerId)?.pathname === pathname) {
        tailOwnersRef.current.delete(ownerId);
      }
      bump();
    },
    [bump, pathname],
  );

  const setSegmentLabels = useCallback(
    (ownerId: symbol, labels: Record<string, string> | null) => {
      if (labels && Object.keys(labels).length > 0) {
        segmentOwnersRef.current.set(ownerId, { pathname, value: labels });
      } else if (segmentOwnersRef.current.get(ownerId)?.pathname === pathname) {
        segmentOwnersRef.current.delete(ownerId);
      }
      bump();
    },
    [bump, pathname],
  );

  const tailLabel = useMemo(() => {
    void version;
    return [...tailOwnersRef.current.values()].findLast((entry) => entry.pathname === pathname)?.value ?? null;
  }, [version, pathname]);

  const segmentLabels = useMemo(() => {
    void version;
    return mergeSegmentLabelMaps(segmentOwnersRef.current, pathname);
  }, [version, pathname]);

  const value = useMemo(
    () => ({ tailLabel, segmentLabels, setTailLabel, setSegmentLabels }),
    [tailLabel, segmentLabels, setTailLabel, setSegmentLabels],
  );

  return (
    <BreadcrumbOverrideContext.Provider value={value}>{children}</BreadcrumbOverrideContext.Provider>
  );
}

export function useBreadcrumbOverride(): BreadcrumbOverrideContextValue {
  const ctx = useContext(BreadcrumbOverrideContext);
  if (!ctx) {
    return {
      tailLabel: null,
      segmentLabels: {},
      setTailLabel: () => {},
      setSegmentLabels: () => {},
    };
  }
  return ctx;
}

/** Sets the last breadcrumb segment label (e.g. entity code or name). Clears on unmount. */
export function BreadcrumbTailLabel({ label }: { label: string }) {
  const { setTailLabel } = useBreadcrumbOverride();
  const ownerId = useRef(Symbol("breadcrumb-tail"));

  React.useEffect(() => {
    const owner = ownerId.current;
    setTailLabel(owner, label);
    return () => setTailLabel(owner, null);
  }, [label, setTailLabel]);

  return null;
}

/** Labels for specific URL UUID segments (nested entity trails). Clears on unmount. */
export function BreadcrumbSegmentLabels({ labels }: { labels: Record<string, string> }) {
  const { setSegmentLabels } = useBreadcrumbOverride();
  const ownerId = useRef(Symbol("breadcrumb-segments"));

  React.useEffect(() => {
    const owner = ownerId.current;
    setSegmentLabels(owner, labels);
    return () => setSegmentLabels(owner, null);
  }, [labels, setSegmentLabels]);

  return null;
}
