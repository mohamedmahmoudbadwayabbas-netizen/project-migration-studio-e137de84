import { Check, X, AlertTriangle, ShoppingCart, Tag, Ban, BadgePercent, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RetailDecision } from "@/engine/retail/types";
import { money } from "./format";

const KIND = {
  buy: { icon: ShoppingCart, label: "أمر شراء", badgeBg: "bg-primary/10 text-primary" },
  stockout_risk: { icon: AlertTriangle, label: "خطر نفاد", badgeBg: "bg-critical/10 text-critical" },
  reject_offer: { icon: Ban, label: "رفض عرض", badgeBg: "bg-warning/15 text-warning" },
  accept_offer: { icon: BadgePercent, label: "قبول عرض", badgeBg: "bg-success/15 text-success" },
  clearance: { icon: Tag, label: "تسييل مخزون", badgeBg: "bg-warning/15 text-warning" },
  missing_data: { icon: AlertTriangle, label: "بيانات ناقصة", badgeBg: "bg-warning/15 text-warning" },
  expiry_markdown: { icon: BadgePercent, label: "تخفيض صلاحية", badgeBg: "bg-critical/15 text-critical" },
} as const;

const SEV = {
  critical: "border-s-critical",
  warning: "border-s-warning",
  info: "border-s-success",
} as const;

export function DecisionCard({
  d,
  currency,
  status,
  onApprove,
  onDismiss,
  onReset,
}: {
  d: RetailDecision;
  currency: string;
  status: "open" | "approved" | "dismissed";
  onApprove: () => void;
  onDismiss: () => void;
  onReset?: () => void;
}) {
  const K = KIND[d.kind];
  const impactLabel =
    d.kind === "stockout_risk"
      ? "ربح ضائع"
      : d.kind === "clearance"
        ? "كاش محبوس"
        : d.kind === "buy"
          ? "ربح محمي"
          : "فرق الربح";

  return (
    <article
      data-testid={`decision-${d.id}`}
      className={`group flex flex-col justify-between rounded-xl border border-border border-s-4 ${SEV[d.severity]} bg-card p-4 shadow-xs transition-all hover:shadow-sm ${
        status === "approved"
          ? "border-success/40 bg-success/5"
          : status === "dismissed"
            ? "opacity-55"
            : ""
      }`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${K.badgeBg}`}>
              <K.icon className="size-3.5 shrink-0" />
              {K.label}
            </span>
            {d.severity === "critical" && (
              <span className="rounded-md bg-critical/15 px-1.5 py-0.5 font-semibold text-critical">عاجل</span>
            )}
          </div>
          <h3 className="font-semibold leading-snug text-foreground">{d.title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{d.detail}</p>
        </div>
        {d.impact !== 0 && (
          <div className="shrink-0 rounded-lg bg-muted/50 px-2.5 py-1.5 text-end">
            <div className="text-[11px] text-muted-foreground">{impactLabel}</div>
            <div className={`mt-0.5 font-bold tabular-nums ${d.impact < 0 ? "text-critical" : "text-foreground"}`}>
              {money(Math.abs(d.impact), currency)}
            </div>
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
        {status === "open" ? (
          <div className="flex gap-2">
            <Button size="sm" onClick={onApprove} className="gap-1.5">
              <Check className="size-4" />
              اعتماد
            </Button>
            <Button size="sm" variant="ghost" onClick={onDismiss} className="gap-1.5 text-muted-foreground">
              <X className="size-4" />
              تجاهل
            </Button>
          </div>
        ) : (
          <div className="flex w-full items-center justify-between gap-2">
            <span className={`inline-flex items-center gap-1 text-xs font-semibold ${status === "approved" ? "text-success" : "text-muted-foreground"}`}>
              {status === "approved" ? (
                <>
                  <Check className="size-3.5" /> تم الاعتماد
                </>
              ) : (
                "تم التجاهل"
              )}
            </span>
            {onReset && (
              <Button size="sm" variant="ghost" onClick={onReset} className="h-7 gap-1 px-2 text-xs text-muted-foreground">
                <RotateCcw className="size-3" />
                تراجع
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
