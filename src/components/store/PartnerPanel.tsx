import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, CircleHelp, CircleSlash } from "lucide-react";
import { getPartnerOptions } from "@/lib/retail.functions";
import type { RetailScenario } from "@/engine/retail/types";
import type { DataFact } from "@/engine/retail/store-mapper";
import { money } from "./format";

export function DataFacts({ facts }: { facts: DataFact[] }) {
  const icon = { measured: <CheckCircle2 className="size-4 text-success" />, assumed: <CircleHelp className="size-4 text-warning" />, missing: <CircleSlash className="size-4 text-critical" /> };
  const label = { measured: "من بياناتك", assumed: "افتراض", missing: "ناقص" };
  return (
    <section aria-labelledby="facts-h" className="rounded-2xl border border-border bg-card p-4">
      <h2 id="facts-h" className="text-lg font-bold">ما أعرفه عن متجرك وما افترضته</h2>
      <p className="mt-1 text-xs text-muted-foreground">كل رقم في الخطة مبني على هذه القائمة فقط. صحّح الافتراضات بالأسفل لتصبح الخطة أدق.</p>
      <ul className="mt-3 space-y-2 text-sm">
        {facts.map((f) => (
          <li key={f.field} className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <span className="mt-0.5">{icon[f.source]}</span>
            <span className="min-w-0"><b>{f.field}</b> <span className="text-xs text-muted-foreground">({label[f.source]})</span> — {f.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PartnerOptions({ scenario, onPick }: { scenario: RetailScenario; onPick: (budget: number) => void }) {
  const fetchOptions = useServerFn(getPartnerOptions);
  const { data, isPending, isError } = useQuery({ queryKey: ["partner-options", scenario], queryFn: () => fetchOptions({ data: scenario }), staleTime: Infinity });
  const cur = scenario.currency;
  return (
    <section aria-labelledby="opt-h">
      <h2 id="opt-h" className="mb-1 text-lg font-bold">ثلاث طرق لصرف الكاش — اختر أنت</h2>
      <p className="mb-3 text-xs text-muted-foreground">كل خيار محسوب بالمحرك على نفس البيانات؛ الفرق هو كم تحتفظ به كاحتياطي.</p>
      {isError && <p className="text-sm text-critical">تعذّر حساب الخيارات الآن.</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {isPending
          ? [0, 1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl bg-muted" />)
          : data?.map((o) => (
              <div key={o.key} className={`rounded-xl border bg-card p-4 ${o.key === "balanced" ? "border-primary" : "border-border"}`} data-testid={`option-${o.key}`}>
                <div className="font-bold">{o.title}</div>
                <dl className="mt-2 space-y-1 text-sm">
                  <div className="flex justify-between gap-2"><dt className="text-muted-foreground">يصرف</dt><dd className="tabular-nums">{money(o.spend, cur)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted-foreground">يبقى احتياطي</dt><dd className="tabular-nums">{money(o.reserve, cur)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted-foreground">الربح المتوقع</dt><dd className="font-semibold tabular-nums">{money(o.netProfit, cur)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-muted-foreground">مبيعات مهددة</dt><dd className="tabular-nums">{money(o.revenueAtRisk, cur)}</dd></div>
                </dl>
                <button type="button" onClick={() => onPick(o.budget)} className="mt-3 w-full rounded-lg bg-secondary px-3 py-1.5 text-sm font-medium hover:bg-secondary/80">اعرض خطة هذا الخيار</button>
              </div>
            ))}
      </div>
    </section>
  );
}
