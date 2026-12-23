"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BUDGET_UNIT_OPTIONS, budgetUnitLabel, isKnownBudgetUnit } from "@/lib/budget-units";

interface UnitSelectProps {
  id?: string;
  value: string;
  suggestedUnit?: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  compact?: boolean;
}

export function UnitSelect({
  id,
  value,
  suggestedUnit,
  onChange,
  disabled,
  placeholder = "Unidad",
  className,
  compact = false,
}: UnitSelectProps) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        // The native form select can emit an empty change as options mount.
        if (v) onChange(v);
      }}
      disabled={disabled}
    >
      <SelectTrigger id={id} className={className}>
        <SelectValue placeholder={placeholder}>{compact && value ? (value === "m2" || value === "m3" ? budgetUnitLabel(value) : value) : undefined}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {BUDGET_UNIT_OPTIONS.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
        {value && !isKnownBudgetUnit(value) ? (
          <SelectItem value={value}>{value} (actual)</SelectItem>
        ) : null}
        {suggestedUnit && suggestedUnit !== value && !isKnownBudgetUnit(suggestedUnit) ? (
          <SelectItem value={suggestedUnit}>{suggestedUnit}</SelectItem>
        ) : null}
      </SelectContent>
    </Select>
  );
}
