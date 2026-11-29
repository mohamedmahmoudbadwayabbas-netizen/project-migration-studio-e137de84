import { useState, useTransition } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { Boxes, LayoutDashboard, RotateCcw, Store, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getLiveStore, solveRetail } from "@/lib/retail.functions";
import { DEFAULT_ASSUMPTIONS, type DataFact, type StoreAssumptions } from "@/engine/retail/store-mapper";
import { DataFacts, PartnerOptions } from "@/components/store/PartnerPanel";
import { DEMO_STORE } from "@/engine/retail/demo-store";
import type { RetailScenario } from "@/engine/retail/types";
import { DecisionCard } from "@/components/store/DecisionCard";
import { Copilot } from "@/components/store/Copilot";
import { money, num } from "@/components/store/format";

const planQuery = (sc: RetailScenario) =>
  queryOptions({ queryKey: ["retail-plan", sc], queryFn: () => solveRetail({ data: sc }), staleTime: Infinity });
const liveQuery = (a: StoreAssumptions) =>
  queryOptions({ queryKey: ["live-store", a], queryFn: () => getLiveStore({ data: a }), staleTime: 60_000 });

export const Route = createFileRoute("/store")({
  head: () => ({
    meta: [
      { title: "لوحة قرارات المتجر — Qarar" },
      { name: "description", content: "ماذا تشتري، بأي كمية، وأي عرض ترفض: قرارات شراء وسيولة محسوبة لمتجرك." },
      { property: "og:title", content: "لوحة قرارات المتجر — Qarar" },
      { property: "og:description", content: "قرارات شراء وسيولة محسوبة بمحرك تحسين رياضي لمتجرك الإلكتروني." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { src?: "live" } => (search["src"] === "live" ? { src: "live" } : {}),
  loaderDeps: ({ search }) => ({ src: search.src ?? "demo" }),
  loader: async ({ context, deps }) => {
    if (deps.src === "live") {
      const live = await context.queryClient.ensureQueryData(liveQuery(DEFAULT_ASSUMPTIONS));
      await context.queryClient.ensureQueryData(planQuery(live.scenario));
      return;
    }
    await context.queryClient.ensureQueryData(planQuery(DEMO_STORE));
  },
  errorComponent: ({ error }) => (
    <div dir="rtl" className="p-10 text-center">تعذّر حساب الخطة: {error instanceof Error ? error.message : "خطأ غير معروف"}</div>
  ),
  notFoundComponent: () => <div className="p-10 text-center">غير موجود</div>,
  component: StorePage,
});

type Status = "open" | "approved" | "dismissed";

function StorePage() {
  const { src } = Route.useSearch();
  return src === "live" ? <LiveStore /> : <Board key="demo" base={DEMO_STORE} src="demo" />;
}

function LiveStore() {
  const [a, setA] = useState<StoreAssumptions>(DEFAULT_ASSUMPTIONS);
  const { data } = useSuspenseQuery(liveQuery(a));
  return <Board key={JSON.stringify(a)} base={data.scenario} src="live" facts={data.facts} assumptions={a} onAssumptions={setA} />;
}

function Board({ base, src, facts, assumptions, onAssumptions }: { base: RetailScenario; src: "demo" | "live"; facts?: DataFact[]; assumptions?: StoreAssumptions; onAssumptions?: (a: StoreAssumptions) => void }) {
  const [scenario, setScenario] = useState<RetailScenario>(base);
  const [pending, startTransition] = useTransition();
  const { data: plan } = useSuspenseQuery(planQuery(scenario));
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [cashDraft, setCashDraft] = useState(String(base.cash));
  const cur = scenario.currency;

  const update = (next: RetailScenario) => {
    setCashDraft(String(next.cash));
    setStatuses({});
    startTransition(() => setScenario(next));
  };
  const byId = new Map(scenario.skus.map((s) => [s.id, s]));
  const open = plan.decisions.filter((d) => (statuses[d.id] ?? "open") === "open").length;
  const uplift = plan.netProfit - plan.baselineProfit;

  return (
    <div dir="rtl" lang="ar" className="min-h-screen bg-background font-sans text-foreground lg:grid lg:grid-cols-[230px_minmax(0,1fr)]">
      <aside className="bg-ink p-5 text-ink-foreground lg:min-h-screen">
        <Link to="/" className="flex items-center gap-2 text-lg font-bold"><Store className="size-5" />قرار</Link>
        <p className="mt-1 text-xs opacity-60">قرارات الشراء والسيولة</p>
        <nav className="mt-8 space-y-1 text-sm">
          <span className="flex items-center gap-2 rounded-lg bg-ink-foreground/10 px-3 py-2 font-medium"><LayoutDashboard className="size-4" />لوحة القرارات</span>
          <Link to="/store" search={{}} className={`flex items-center gap-2 rounded-lg px-3 py-2 ${src === "demo" ? "bg-ink-foreground/10 font-medium" : "opacity-75 hover:bg-ink-foreground/10"}`}><Store className="size-4" />متجر تجريبي</Link>
          <Link to="/store" search={{ src: "live" }} className={`flex items-center gap-2 rounded-lg px-3 py-2 ${src === "live" ? "bg-ink-foreground/10 font-medium" : "opacity-75 hover:bg-ink-foreground/10"}`}><Wallet className="size-4" />متجر الوادي (حقيقي)</Link>
          <a href="#products" className="flex items-center gap-2 rounded-lg px-3 py-2 opacity-75 hover:bg-ink-foreground/10"><Boxes className="size-4" />المنتجات والخطة</a>
        </nav>
        <div className="mt-8 rounded-lg border border-ink-foreground/15 p-3 text-xs opacity-80">
          {src === "live" ? "منتجات ومخزون حقيقية من قاعدة متجر الوادي، مع افتراضات واضحة لما ينقص." : "بيانات تجريبية لمتجر إلكترونيات."}
        </div>
      </aside>

      <main className="p-5 lg:p-8">
        <header className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">صباح الخير، هذه قرارات اليوم</p>
            <h1 className="truncate text-2xl font-bold">{scenario.storeName}</h1>
          </div>
          <div className="text-sm text-muted-foreground">{pending ? "بحسب الخطة…" : `${open} قرار ينتظرك`}</div>
        </header>

        <section className="mt-6 rounded-2xl bg-ink p-6 text-ink-foreground">
          <div className="text-sm opacity-70">الربح المتوقع خلال {scenario.horizonDays} يومًا مع الخطة المثلى</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <span className="text-4xl font-bold tabular-nums" data-testid="net-profit">{money(plan.netProfit, cur)}</span>
            <span className="rounded-full bg-success/20 px-3 py-1 text-sm font-semibold text-success">+{money(uplift, cur)} مقارنة بعدم الشراء</span>
          </div>
          <p className="mt-2 text-xs opacity-60">محسوب بمحرك تحسين رياضي (MILP) — نفس البيانات تعطي نفس الخطة دائمًا.</p>
        </section>

        <section aria-label="المؤشرات" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="الكاش المتاح للشراء" value={money(scenario.cash, cur)} sub={`يصرف منه ${money(plan.spend, cur)}`} />
          <Kpi label="كاش محبوس في بضاعة راكدة" value={money(plan.deadStockValue, cur)} tone="warning" />
          <Kpi label="مبيعات مهددة بالنفاد" value={money(plan.revenueAtRisk, cur)} tone="critical" sub="قبل وصول أي طلب جديد" />
          <Kpi label="مساحة المخزن بعد الخطة" value={`${Math.round((plan.warehouseUsed / scenario.warehouseCapacity) * 100)}%`} sub={`${num(plan.warehouseUsed)} من ${num(scenario.warehouseCapacity)}`} />
        </section>

        <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="min-w-0 space-y-6">
            <section aria-label="الافتراضات" className="rounded-2xl border border-border bg-card p-4">
              <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); const v = Number(cashDraft); if (Number.isFinite(v) && v >= 0) update({ ...scenario, cash: v }); }}>
                <div className="space-y-1">
                  <Label htmlFor="cash" className="flex items-center gap-1"><Wallet className="size-3.5" />الكاش المتاح هذا الأسبوع</Label>
                  <Input id="cash" inputMode="numeric" value={cashDraft} onChange={(e) => setCashDraft(e.target.value.replace(/[^\d]/g, ""))} className="w-44 tabular-nums" />
                </div>
                <Button type="submit" disabled={pending}>أعد الحساب</Button>
                <Button type="button" variant="ghost" onClick={() => update(base)}><RotateCcw className="size-4" />البيانات الأصلية</Button>
              </form>
            </section>

            {facts && assumptions && onAssumptions && (
              <>
                <DataFacts facts={facts} />
                <AssumptionsForm a={assumptions} onSave={onAssumptions} />
              </>
            )}
            <PartnerOptions scenario={{ ...scenario, cash: base.cash }} onPick={(budget) => update({ ...scenario, cash: budget })} />

            <section aria-labelledby="dec-h">
              <h2 id="dec-h" className="mb-3 text-lg font-bold">ما يحتاجك الآن</h2>
              <div className={`grid gap-3 md:grid-cols-2 ${pending ? "opacity-60" : ""}`}>
                {plan.decisions.map((d) => (
                  <DecisionCard key={d.id} d={d} currency={cur} status={statuses[d.id] ?? "open"}
                    onApprove={() => setStatuses((s) => ({ ...s, [d.id]: "approved" }))}
                    onDismiss={() => setStatuses((s) => ({ ...s, [d.id]: "dismissed" }))} />
                ))}
              </div>
            </section>

            <section id="products" aria-labelledby="prod-h" className="rounded-2xl border border-border bg-card">
              <h2 id="prod-h" className="border-b border-border p-4 text-lg font-bold">المنتجات وخطة الشراء</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr className="text-start">
                      {["المنتج", "المخزون", "بيع/يوم", "يغطي", "مهلة المورد", "اطلب", "التكلفة"].map((h) => <th key={h} className="p-3 text-start font-medium">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {plan.skus.map((p) => {
                      const s = byId.get(p.id);
                      if (!s) return null;
                      const risky = p.daysOfCover < s.leadTimeDays;
                      return (
                        <tr key={p.id} className="border-t border-border">
                          <td className="p-3"><div className="font-medium">{s.name}</div><div className="text-xs text-muted-foreground">{s.supplier}</div></td>
                          <td className="p-3 tabular-nums">{num(s.stock)}</td>
                          <td className="p-3 tabular-nums">{s.dailyDemand}</td>
                          <td className={`p-3 tabular-nums ${risky ? "font-semibold text-critical" : ""}`}>{p.daysOfCover >= 999 ? "—" : `${p.daysOfCover} يوم`}</td>
                          <td className="p-3 tabular-nums">{s.leadTimeDays} يوم</td>
                          <td className="p-3 font-semibold tabular-nums">{p.orderQty > 0 ? num(p.orderQty) : "—"}</td>
                          <td className="p-3 tabular-nums">{p.orderCost > 0 ? money(p.orderCost, cur) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
          <div className="xl:sticky xl:top-6 xl:h-[calc(100vh-3rem)]">
            <Copilot scenario={scenario} onApply={update} />
          </div>
        </div>
      </main>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "warning" | "critical" }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-xl font-bold tabular-nums ${tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : ""}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function AssumptionsForm({ a, onSave }: { a: StoreAssumptions; onSave: (a: StoreAssumptions) => void }) {
  const [d, setD] = useState({ cash: String(a.cash), cost: String(Math.round(a.costRatio * 100)), cover: String(a.coverDays), lead: String(a.leadTimeDays) });
  const field = (id: keyof typeof d, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`as-${id}`}>{label}</Label>
      <Input id={`as-${id}`} inputMode="numeric" value={d[id]} onChange={(e) => setD({ ...d, [id]: e.target.value.replace(/[^\d]/g, "") })} className="w-32 tabular-nums" />
    </div>
  );
  return (
    <form aria-label="صحّح الافتراضات" className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4" onSubmit={(e) => {
      e.preventDefault();
      const clamp = (v: string, lo: number, hi: number, fb: number) => { const n = Number(v); return Number.isFinite(n) && v !== "" ? Math.min(hi, Math.max(lo, n)) : fb; };
      onSave({ cash: clamp(d.cash, 0, 1e9, a.cash), costRatio: clamp(d.cost, 5, 99, a.costRatio * 100) / 100, coverDays: clamp(d.cover, 1, 365, a.coverDays), leadTimeDays: clamp(d.lead, 0, 90, a.leadTimeDays) });
    }}>
      {field("cash", "الكاش المتاح")}
      {field("cost", "التكلفة % من سعر البيع")}
      {field("cover", "المخزون يكفي كم يوم؟")}
      {field("lead", "مهلة المورد (أيام)")}
      <Button type="submit">احسب على هذه الافتراضات</Button>
    </form>
  );
}
