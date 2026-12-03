import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ChevronDown, ChevronUp, CircleHelp, CircleSlash, ShieldCheck, Scale, Zap } from "lucide-react";
import { getPartnerOptions } from "@/lib/retail.functions";
import type { RetailScenario } from "@/engine/retail/types";
import type { DataFact } from "@/engine/retail/store-mapper";
import { money } from "./format";

export function DataFacts({ facts }: { facts: DataFact[] }) {
  const [open, setOpen] = useState(true);
  const icon = {
    measured: <CheckCircle2 className="size-4 shrink-0 text-success" />,
    assumed: <CircleHelp className="size-4 shrink-0 text-warning" />,
    missing: <CircleSlash className="size-4 shrink-0 text-critical" />,
  };
  const label = { measured: "من بياناتك", assumed: "افتراض", missing: "ناقص" };
  const pill = {
    measured: "bg-success/10 text-success",
    assumed: "bg-warning/15 text-warning",
    missing: "bg-critical/10 text-critical",
  };

  return (
    <section aria-labelledby="facts-h" className="rounded-2xl border border-border bg-card p-4 shadow-xs">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="facts-h" className="text-base font-bold">ما أعرفه عن متجرك وما افترضته</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">كل رقم في الخطة مبني على هذه القائمة فقط. صحّح الافتراضات بالأسفل لتصبح الخطة أدق.</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted"
        >
          {open ? "إخفاء" : "عرض التفاصيل"}
          {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
      </div>
      {open && (
        <ul className="mt-3 grid gap-2.5 text-sm md:grid-cols-2">
          {facts.map((f) => (
            <li key={f.field} className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/30 p-3">
              <span className="mt-0.5">{icon[f.source]}</span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <b className="font-semibold text-foreground">{f.field}</b>
                  <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${pill[f.source]}`}>{label[f.source]}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{f.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const OPTION_ICON = {
  safe: ShieldCheck,
  balanced: Scale,
  max: Zap,
} as const;

export function PartnerOptions({
  scenario,
  activeCash,
  onPick,
}: {
  scenario: RetailScenario;
  activeCash?: number;
  onPick: (budget: number) => void;
}) {
  const fetchOptions = useServerFn(getPartnerOptions);
  const { data, isPending, isError } = useQuery({
    queryKey: ["partner-options", scenario],
    queryFn: () => fetchOptions({ data: scenario }),
    staleTime: Infinity,
  });
  const cur = scenario.currency;

  return (
    <section aria-labelledby="opt-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="opt-h" className="text-lg font-bold">ثلاث طرق لصرف الكاش — اختر أنت</h2>
          <p className="text-xs text-muted-foreground">كل خيار محسوب بالمحرك على نفس البيانات؛ الفرق هو كم تحتفظ به كاحتياطي طوارئ.</p>
        </div>
      </div>
      {isError && <p className="rounded-xl border border-critical/30 bg-critical/10 p-3 text-sm text-critical">تعذّر حساب الخيارات الآن.</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {isPending
          ? [0, 1, 2].map((i) => <div key={i} className="h-44 animate-pulse rounded-xl bg-muted" />)
          : data?.map((o) => {
              const Icon = OPTION_ICON[o.key];
              const isSelected = activeCash !== undefined && Math.abs(activeCash - o.budget) < 1;
              const isRecommended = o.key === "balanced";
              return (
                <div
                  key={o.key}
                  data-testid={`option-${o.key}`}
                  className={`flex flex-col justify-between rounded-2xl border bg-card p-4 shadow-xs transition-all ${
                    isSelected
                      ? "border-2 border-primary ring-2 ring-primary/15"
                      : isRecommended
                        ? "border-primary/50"
                        : "border-border hover:border-primary/30"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold">
                        <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Icon className="size-4" />
                        </span>
                        <span>{o.title}</span>
                      </div>
                      {isSelected ? (
                        <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">مُفعّل</span>
                      ) : isRecommended ? (
                        <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-foreground">موصى به</span>
                      ) : null}
                    </div>

                    <dl className="mt-3 space-y-1.5 text-sm">
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">يصرف</dt>
                        <dd className="tabular-nums font-medium">{money(o.spend, cur)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">يبقى احتياطي</dt>
                        <dd className="tabular-nums text-success">{money(o.reserve, cur)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">الربح المتوقع</dt>
                        <dd className="font-bold tabular-nums">{money(o.netProfit, cur)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">مبيعات مهددة</dt>
                        <dd className={`tabular-nums ${o.revenueAtRisk > 0 ? "text-critical" : "text-muted-foreground"}`}>
                          {money(o.revenueAtRisk, cur)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">أصناف للشراء</dt>
                        <dd className="tabular-nums">{o.itemsToBuy} صنف</dd>
                      </div>
                    </dl>
                  </div>

                  <button
                    type="button"
                    onClick={() => onPick(o.budget)}
                    className={`mt-4 w-full rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${
                      isSelected
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-secondary-foreground hover:bg-primary hover:text-primary-foreground"
                    }`}
                  >
                    {isSelected ? "الخطة معروضة الآن" : "اعرض خطة هذا الخيار"}
                  </button>
                </div>
              );
            })}
      </div>
    </section>
  );
}
