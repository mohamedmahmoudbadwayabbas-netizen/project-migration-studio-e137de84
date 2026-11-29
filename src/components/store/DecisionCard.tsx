import { Check, X, AlertTriangle, ShoppingCart, Tag, Ban, BadgePercent } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RetailDecision } from "@/engine/retail/types";
import { money } from "./format";

const KIND = {
  buy: { icon: ShoppingCart, label: "شراء" },
  stockout_risk: { icon: AlertTriangle, label: "خطر نفاد" },
  reject_offer: { icon: Ban, label: "عرض مورد" },
  accept_offer: { icon: BadgePercent, label: "عرض مورد" },
  clearance: { icon: Tag, label: "تسييل مخزون" },
} as const;

const SEV = {
  critical: "border-s-critical",
  warning: "border-s-warning",
  info: "border-s-success",
} as const;

export function DecisionCard({
  d, currency, status, onApprove, onDismiss,
}: {
  d: RetailDecision; currency: string; status: "open" | "approved" | "dismissed";
  onApprove: () => void; onDismiss: () => void;
}) {
  const K = KIND[d.kind];
  const impactLabel = d.kind === "stockout_risk" ? "ربح ضائع" : d.kind === "clearance" ? "كاش محبوس" : d.kind === "buy" ? "ربح محمي" : "فرق الربح";
  return (
    <article
      data-testid={`decision-${d.id}`}
      className={`rounded-xl border border-border border-s-4 ${SEV[d.severity]} bg-card p-4 shadow-xs transition-opacity ${status !== "open" ? "opacity-55" : ""}`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
            <K.icon className="size-3.5 shrink-0" />
            <span>{K.label}</span>
            {d.severity === "critical" && <span className="rounded bg-critical/10 px-1.5 py-0.5 font-semibold text-critical">عاجل</span>}
          </div>
          <h3 className="font-semibold leading-snug">{d.title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{d.detail}</p>
        </div>
        {d.impact !== 0 && <div className="shrink-0 text-end">
          <div className="text-xs text-muted-foreground">{impactLabel}</div>
          <div className={`font-bold tabular-nums ${d.impact < 0 ? "text-critical" : "text-foreground"}`}>{money(Math.abs(d.impact), currency)}</div>
        </div>}
      </div>
      <div className="mt-3 flex gap-2">
        {status === "open" ? (
          <>
            <Button size="sm" onClick={onApprove}><Check className="size-4" />اعتماد</Button>
            <Button size="sm" variant="ghost" onClick={onDismiss}><X className="size-4" />تجاهل</Button>
          </>
        ) : (
          <span className="text-sm font-medium text-muted-foreground">{status === "approved" ? "✓ تم الاعتماد" : "تم التجاهل"}</span>
        )}
      </div>
    </article>
  );
}
