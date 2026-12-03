import { useEffect, useMemo, useState, useTransition } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import {
  ArrowUpDown,
  Boxes,
  CheckCheck,
  Download,
  LayoutDashboard,
  Moon,
  Printer,
  RotateCcw,
  Search,
  Store,
  Sun,
  Wallet,
} from "lucide-react";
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
import { StoreCharts } from "@/components/store/StoreCharts";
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
    <div dir="rtl" lang="ar" className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
        <h1 className="text-lg font-bold text-critical">تعذّر حساب الخطة</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error instanceof Error ? error.message : "خطأ غير معروف"}</p>
        <div className="mt-5 flex justify-center gap-2">
          <Link to="/store" search={{}} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            فتح المتجر التجريبي
          </Link>
          <Link to="/" className="rounded-xl border border-border px-4 py-2 text-sm font-medium">
            الرئيسية
          </Link>
        </div>
      </div>
    </div>
  ),
  notFoundComponent: () => <div dir="rtl" className="p-10 text-center">غير موجود</div>,
  component: StorePage,
});

type Status = "open" | "approved" | "dismissed";
type DecisionFilter = "all" | "critical" | "buy" | "offers" | "clearance" | "approved";
type ProductFilter = "all" | "order" | "bulk" | "risk";
type SortKey = "default" | "stock" | "cover" | "orderQty" | "orderCost";

function StorePage() {
  const { src } = Route.useSearch();
  return src === "live" ? <LiveStore /> : <Board key="demo" base={DEMO_STORE} src="demo" />;
}

function LiveStore() {
  const [a, setA] = useState<StoreAssumptions>(DEFAULT_ASSUMPTIONS);
  const { data } = useSuspenseQuery(liveQuery(a));
  return <Board base={data.scenario} src="live" facts={data.facts} assumptions={a} onAssumptions={setA} />;
}

function Board({
  base,
  src,
  facts,
  assumptions,
  onAssumptions,
}: {
  base: RetailScenario;
  src: "demo" | "live";
  facts?: DataFact[];
  assumptions?: StoreAssumptions;
  onAssumptions?: (a: StoreAssumptions) => void;
}) {
  const [scenario, setScenario] = useState<RetailScenario>(base);
  const [pending, startTransition] = useTransition();
  const { data: plan } = useSuspenseQuery(planQuery(scenario));
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const [cashDraft, setCashDraft] = useState(String(base.cash));
  const [dark, setDark] = useState(false);

  // Decision & Table UI states
  const [decFilter, setDecFilter] = useState<DecisionFilter>("all");
  const [prodSearch, setProdSearch] = useState("");
  const [prodFilter, setProdFilter] = useState<ProductFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("default");
  const [sortAsc, setSortAsc] = useState(false);

  // Sync base when LiveStore assumptions reload without unmounting Copilot chat
  useEffect(() => {
    setScenario(base);
    setCashDraft(String(base.cash));
    setStatuses({});
  }, [base]);

  useEffect(() => {
    const isDark = document.documentElement.classList.contains("dark");
    setDark(isDark);
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
  };

  const cur = scenario.currency;
  const update = (next: RetailScenario) => {
    setCashDraft(String(next.cash));
    setStatuses({});
    startTransition(() => setScenario(next));
  };

  const byId = useMemo(() => new Map(scenario.skus.map((s) => [s.id, s])), [scenario.skus]);
  const openCount = plan.decisions.filter((d) => (statuses[d.id] ?? "open") === "open").length;
  const approvedCount = plan.decisions.filter((d) => statuses[d.id] === "approved").length;
  const uplift = plan.netProfit - plan.baselineProfit;
  const warehousePct = scenario.warehouseCapacity > 0 ? Math.round((plan.warehouseUsed / scenario.warehouseCapacity) * 100) : 0;

  const filteredDecisions = useMemo(() => {
    return plan.decisions.filter((d) => {
      const st = statuses[d.id] ?? "open";
      if (decFilter === "critical") return d.severity === "critical";
      if (decFilter === "buy") return d.kind === "buy" || d.kind === "stockout_risk";
      if (decFilter === "offers") return d.kind === "accept_offer" || d.kind === "reject_offer";
      if (decFilter === "clearance") return d.kind === "clearance";
      if (decFilter === "approved") return st === "approved";
      return true;
    });
  }, [plan.decisions, statuses, decFilter]);

  const filteredSkus = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    const list = plan.skus.filter((p) => {
      const s = byId.get(p.id);
      if (!s) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.supplier.toLowerCase().includes(q) && !s.id.toLowerCase().includes(q)) {
        return false;
      }
      if (prodFilter === "order") return p.orderQty > 0;
      if (prodFilter === "bulk") return p.takesBulkOffer || Boolean(s.bulkOffer);
      if (prodFilter === "risk") return p.daysOfCover < s.leadTimeDays;
      return true;
    });

    if (sortKey === "default") return list;
    return [...list].sort((a, b) => {
      const sa = byId.get(a.id);
      const sb = byId.get(b.id);
      let va = 0;
      let vb = 0;
      if (sortKey === "stock") {
        va = sa?.stock ?? 0;
        vb = sb?.stock ?? 0;
      } else if (sortKey === "cover") {
        va = a.daysOfCover;
        vb = b.daysOfCover;
      } else if (sortKey === "orderQty") {
        va = a.orderQty;
        vb = b.orderQty;
      } else if (sortKey === "orderCost") {
        va = a.orderCost;
        vb = b.orderCost;
      }
      return sortAsc ? va - vb : vb - va;
    });
  }, [plan.skus, byId, prodSearch, prodFilter, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const approveAllOpen = () => {
    setStatuses((prev) => {
      const next = { ...prev };
      for (const d of plan.decisions) {
        if ((next[d.id] ?? "open") === "open") next[d.id] = "approved";
      }
      return next;
    });
  };

  const exportCsv = () => {
    const header = ["الكود", "المنتج", "المورد", "المخزون", "البيع اليومي", "التغطية (أيام)", "مهلة المورد", "الكمية المطلوبة", "عرض كمية", "التكلفة"];
    const rows = plan.skus.map((p) => {
      const s = byId.get(p.id);
      if (!s) return [];
      return [
        s.id,
        `"${s.name.replace(/"/g, '""')}"`,
        `"${s.supplier.replace(/"/g, '""')}"`,
        s.stock,
        s.dailyDemand,
        p.daysOfCover >= 999 ? "غير محدد" : p.daysOfCover,
        s.leadTimeDays,
        p.orderQty,
        p.takesBulkOffer ? "نعم" : "لا",
        p.orderCost,
      ];
    });
    const csv = "\uFEFF" + [header.join(","), ...rows.filter((r) => r.length > 0).map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `qarar-plan-${src}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div dir="rtl" lang="ar" className="min-h-screen bg-background font-sans text-foreground lg:grid lg:grid-cols-[250px_minmax(0,1fr)]">
      <aside className="flex flex-col justify-between bg-ink p-5 text-ink-foreground lg:sticky lg:top-0 lg:h-screen">
        <div>
          <div className="flex items-center justify-between gap-2">
            <Link to="/" className="flex items-center gap-2 text-lg font-bold">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Store className="size-4" />
              </span>
              قرار
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dark ? "تفعيل الوضع النهاري" : "تفعيل الوضع الليلي"}
              className="rounded-lg border border-ink-foreground/15 p-1.5 text-ink-foreground/80 transition-colors hover:bg-ink-foreground/10"
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
          </div>
          <p className="mt-1.5 text-xs opacity-65">قرارات الشراء والسيولة الحتمية</p>

          <nav className="mt-7 space-y-1 text-sm">
            <span className="flex items-center gap-2.5 rounded-xl bg-ink-foreground/10 px-3 py-2.5 font-medium">
              <LayoutDashboard className="size-4" />
              لوحة القرارات
            </span>
            <Link
              to="/store"
              search={{}}
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 transition-colors ${
                src === "demo" ? "bg-primary text-primary-foreground font-semibold" : "opacity-80 hover:bg-ink-foreground/10"
              }`}
            >
              <Store className="size-4" />
              متجر تجريبي
            </Link>
            <Link
              to="/store"
              search={{ src: "live" }}
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 transition-colors ${
                src === "live" ? "bg-primary text-primary-foreground font-semibold" : "opacity-80 hover:bg-ink-foreground/10"
              }`}
            >
              <Wallet className="size-4" />
              متجر الوادي (حقيقي)
            </Link>
            <a href="#products" className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 opacity-80 transition-colors hover:bg-ink-foreground/10">
              <Boxes className="size-4" />
              المنتجات والخطة
            </a>
          </nav>
        </div>

        <div className="mt-6 space-y-3">
          <div className="rounded-xl border border-ink-foreground/15 bg-ink-foreground/5 p-3 text-xs">
            <div className="flex items-center justify-between opacity-75">
              <span>تقدم الاعتماد</span>
              <span className="tabular-nums font-semibold">
                {approvedCount}/{plan.decisions.length}
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-foreground/15">
              <div
                className="h-full rounded-full bg-success transition-all"
                style={{ width: `${plan.decisions.length > 0 ? Math.round((approvedCount / plan.decisions.length) * 100) : 0}%` }}
              />
            </div>
          </div>
          <div className="rounded-xl border border-ink-foreground/15 p-3 text-xs leading-relaxed opacity-80">
            {src === "live"
              ? "منتجات ومخزون حقيقية من قاعدة متجر الوادي، مع افتراضات واضحة لما ينقص."
              : "بيانات تجريبية لمتجر إلكترونيات لاستكشاف قدرات المحرك."}
          </div>
        </div>
      </aside>

      <main className="p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">صباح الخير، هذه قرارات اليوم المحسوبة</p>
            <h1 className="truncate text-2xl font-bold tracking-tight lg:text-3xl">{scenario.storeName}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            <span className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-xs">
              {pending ? "جاري إعادة الحساب…" : `${openCount} قرار بانتظار المراجعة`}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={exportCsv} className="gap-1.5">
              <Download className="size-3.5" />
              تصدير CSV
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => window.print()} className="gap-1.5">
              <Printer className="size-3.5" />
              طباعة
            </Button>
          </div>
        </header>

        <section className="mt-5 rounded-2xl bg-ink p-6 text-ink-foreground shadow-md">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-sm opacity-75">الربح المتوقع خلال {scenario.horizonDays} يومًا مع الخطة المثلى</div>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
                <span className="text-4xl font-bold tabular-nums tracking-tight" data-testid="net-profit">
                  {money(plan.netProfit, cur)}
                </span>
                <span className="rounded-full bg-success/20 px-3 py-1 text-sm font-semibold text-success">
                  +{money(uplift, cur)} مقارنة بعدم الشراء
                </span>
              </div>
              <p className="mt-2.5 text-xs opacity-65">محسوب بمحرك تحسين رياضي (MILP) — نفس البيانات تعطي نفس الخطة دائمًا.</p>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-ink-foreground/15 bg-ink-foreground/5 p-3.5 text-xs sm:grid-cols-3">
              <div>
                <div className="opacity-65">إجمالي الشراء</div>
                <div className="mt-0.5 text-sm font-bold tabular-nums">{money(plan.spend, cur)}</div>
              </div>
              <div>
                <div className="opacity-65">الكاش المتبقي</div>
                <div className="mt-0.5 text-sm font-bold tabular-nums text-success">{money(plan.cashLeft, cur)}</div>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <div className="opacity-65">مبيعات محمية</div>
                <div className="mt-0.5 text-sm font-bold tabular-nums">{money(plan.lostSalesAvoided, cur)}</div>
              </div>
            </div>
          </div>
        </section>

        <section aria-label="المؤشرات" className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="الكاش المتاح للشراء" value={money(scenario.cash, cur)} sub={`يصرف منه ${money(plan.spend, cur)}`} />
          <Kpi label="كاش محبوس في بضاعة راكدة" value={money(plan.deadStockValue, cur)} tone="warning" sub="فرصة تسييل بعروض" />
          <Kpi label="مبيعات مهددة بالنفاد" value={money(plan.revenueAtRisk, cur)} tone="critical" sub="قبل وصول أي طلب جديد" />
          <Kpi
            label="مساحة المخزن بعد الخطة"
            value={`${warehousePct}%`}
            tone={warehousePct > 95 ? "critical" : warehousePct > 85 ? "warning" : undefined}
            sub={`${num(plan.warehouseUsed)} من ${num(scenario.warehouseCapacity)}`}
          />
        </section>

        <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_390px]">
          <div className="min-w-0 space-y-6">
            <section aria-label="الافتراضات" className="rounded-2xl border border-border bg-card p-4 shadow-xs no-print">
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = Number(cashDraft);
                  if (Number.isFinite(v) && v >= 0) update({ ...scenario, cash: v });
                }}
              >
                <div className="space-y-1">
                  <Label htmlFor="cash" className="flex items-center gap-1.5 text-xs font-semibold">
                    <Wallet className="size-3.5 text-primary" />
                    الكاش المتاح هذا الأسبوع
                  </Label>
                  <Input
                    id="cash"
                    inputMode="numeric"
                    value={cashDraft}
                    onChange={(e) => setCashDraft(e.target.value.replace(/[^\d]/g, ""))}
                    className="w-44 tabular-nums"
                  />
                </div>
                <Button type="submit" disabled={pending}>
                  أعد الحساب
                </Button>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[50000, 100000, 200000].map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      disabled={pending}
                      onClick={() => update({ ...scenario, cash: scenario.cash + delta })}
                      className="rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      +{delta / 1000} ألف
                    </button>
                  ))}
                </div>
                <div className="ms-auto flex items-center gap-2">
                  <label htmlFor="horizon-sel" className="text-xs text-muted-foreground">
                    الأفق:
                  </label>
                  <select
                    id="horizon-sel"
                    value={scenario.horizonDays}
                    onChange={(e) => update({ ...scenario, horizonDays: Number(e.target.value) })}
                    className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs font-medium"
                  >
                    {[14, 30, 60, 90].map((d) => (
                      <option key={d} value={d}>
                        {d} يوم
                      </option>
                    ))}
                  </select>
                  <Button type="button" variant="ghost" size="sm" onClick={() => update(base)} className="gap-1">
                    <RotateCcw className="size-3.5" />
                    البيانات الأصلية
                  </Button>
                </div>
              </form>
            </section>

            {facts && assumptions && onAssumptions && (
              <>
                <DataFacts facts={facts} />
                <AssumptionsForm a={assumptions} onSave={onAssumptions} />
              </>
            )}

            <PartnerOptions
              scenario={{ ...scenario, cash: base.cash }}
              activeCash={scenario.cash}
              onPick={(budget) => update({ ...scenario, cash: budget })}
            />

            <StoreCharts scenario={scenario} plan={plan} />

            <section aria-labelledby="dec-h">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 id="dec-h" className="text-lg font-bold">
                    ما يحتاجك الآن ({filteredDecisions.length})
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 no-print">
                  {openCount > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={approveAllOpen} className="gap-1.5 text-xs">
                      <CheckCheck className="size-3.5 text-success" />
                      اعتماد كل المفتوحة
                    </Button>
                  )}
                  {approvedCount > 0 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setStatuses({})} className="text-xs text-muted-foreground">
                      إعادة تعيين
                    </Button>
                  )}
                </div>
              </div>

              <div className="mb-3 flex flex-wrap gap-1.5 no-print">
                {(
                  [
                    ["all", "الكل"],
                    ["critical", "عاجل"],
                    ["buy", "شراء ونفاد"],
                    ["offers", "عروض الموردين"],
                    ["clearance", "تسييل راكد"],
                    ["approved", `معتمدة (${approvedCount})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDecFilter(key)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      decFilter === key
                        ? "bg-primary text-primary-foreground"
                        : "border border-border bg-card text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {filteredDecisions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
                  لا توجد قرارات مطابقة لهذا التصنيف حاليًا.
                </div>
              ) : (
                <div className={`grid gap-3 md:grid-cols-2 ${pending ? "opacity-60" : ""}`}>
                  {filteredDecisions.map((d) => (
                    <DecisionCard
                      key={d.id}
                      d={d}
                      currency={cur}
                      status={statuses[d.id] ?? "open"}
                      onApprove={() => setStatuses((s) => ({ ...s, [d.id]: "approved" }))}
                      onDismiss={() => setStatuses((s) => ({ ...s, [d.id]: "dismissed" }))}
                      onReset={() =>
                        setStatuses((s) => {
                          const next = { ...s };
                          delete next[d.id];
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </section>

            <section id="products" aria-labelledby="prod-h" className="rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
                <h2 id="prod-h" className="text-lg font-bold">
                  المنتجات وخطة الشراء ({filteredSkus.length})
                </h2>
                <div className="flex flex-wrap items-center gap-2 no-print">
                  <div className="relative">
                    <Search className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground" />
                    <Input
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder="ابحث بالمنتج أو المورد…"
                      className="h-9 w-48 ps-8 text-xs"
                    />
                  </div>
                  {(
                    [
                      ["all", "الكل"],
                      ["order", "يُشترى الآن"],
                      ["bulk", "له عرض كمية"],
                      ["risk", "خطر نفاد"],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setProdFilter(k)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        prodFilter === k
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-muted/40 text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-muted-foreground">
                    <tr className="text-start">
                      <th className="p-3 text-start font-medium">المنتج</th>
                      <th className="p-3 text-start font-medium">
                        <button type="button" onClick={() => toggleSort("stock")} className="inline-flex items-center gap-1 hover:text-foreground">
                          المخزون <ArrowUpDown className="size-3" />
                        </button>
                      </th>
                      <th className="p-3 text-start font-medium">بيع/يوم</th>
                      <th className="p-3 text-start font-medium">
                        <button type="button" onClick={() => toggleSort("cover")} className="inline-flex items-center gap-1 hover:text-foreground">
                          يغطي <ArrowUpDown className="size-3" />
                        </button>
                      </th>
                      <th className="p-3 text-start font-medium">مهلة المورد</th>
                      <th className="p-3 text-start font-medium">
                        <button type="button" onClick={() => toggleSort("orderQty")} className="inline-flex items-center gap-1 hover:text-foreground">
                          اطلب <ArrowUpDown className="size-3" />
                        </button>
                      </th>
                      <th className="p-3 text-start font-medium">
                        <button type="button" onClick={() => toggleSort("orderCost")} className="inline-flex items-center gap-1 hover:text-foreground">
                          التكلفة <ArrowUpDown className="size-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSkus.map((p) => {
                      const s = byId.get(p.id);
                      if (!s) return null;
                      const risky = p.daysOfCover < s.leadTimeDays;
                      return (
                        <tr key={p.id} className="border-t border-border transition-colors hover:bg-muted/30">
                          <td className="p-3">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{s.name}</span>
                              {p.takesBulkOffer && (
                                <span className="rounded bg-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-success">عرض كمية</span>
                              )}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {s.supplier} • هامش {money(s.price - s.cost, cur)}
                            </div>
                          </td>
                          <td className="p-3 tabular-nums">{num(s.stock)}</td>
                          <td className="p-3 tabular-nums">{s.dailyDemand}</td>
                          <td className={`p-3 tabular-nums ${risky ? "font-semibold text-critical" : ""}`}>
                            {p.daysOfCover >= 999 ? "—" : `${p.daysOfCover} يوم`}
                          </td>
                          <td className="p-3 tabular-nums">{s.leadTimeDays} يوم</td>
                          <td className="p-3 font-semibold tabular-nums">
                            {p.orderQty > 0 ? <span className="rounded-md bg-primary/10 px-2 py-0.5 text-primary">{num(p.orderQty)}</span> : "—"}
                          </td>
                          <td className="p-3 tabular-nums">{p.orderCost > 0 ? money(p.orderCost, cur) : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <div className="no-print xl:sticky xl:top-6 xl:h-[calc(100vh-3rem)]">
            <Copilot scenario={scenario} onApply={update} />
          </div>
        </div>
      </main>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string | undefined; tone?: "warning" | "critical" | undefined }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`mt-1.5 text-xl font-bold tabular-nums ${
          tone === "critical" ? "text-critical" : tone === "warning" ? "text-warning" : "text-foreground"
        }`}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function AssumptionsForm({ a, onSave }: { a: StoreAssumptions; onSave: (a: StoreAssumptions) => void }) {
  const [d, setD] = useState({
    cash: String(a.cash),
    cost: String(Math.round(a.costRatio * 100)),
    cover: String(a.coverDays),
    lead: String(a.leadTimeDays),
  });

  useEffect(() => {
    setD({
      cash: String(a.cash),
      cost: String(Math.round(a.costRatio * 100)),
      cover: String(a.coverDays),
      lead: String(a.leadTimeDays),
    });
  }, [a]);

  const field = (id: keyof typeof d, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`as-${id}`} className="text-xs">
        {label}
      </Label>
      <Input
        id={`as-${id}`}
        inputMode="numeric"
        value={d[id]}
        onChange={(e) => setD({ ...d, [id]: e.target.value.replace(/[^\d]/g, "") })}
        className="w-32 tabular-nums"
      />
    </div>
  );

  return (
    <form
      aria-label="صحّح الافتراضات"
      className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4 shadow-xs no-print"
      onSubmit={(e) => {
        e.preventDefault();
        const clamp = (v: string, lo: number, hi: number, fb: number) => {
          const n = Number(v);
          return Number.isFinite(n) && v !== "" ? Math.min(hi, Math.max(lo, n)) : fb;
        };
        onSave({
          cash: clamp(d.cash, 0, 1e9, a.cash),
          costRatio: clamp(d.cost, 5, 99, a.costRatio * 100) / 100,
          coverDays: clamp(d.cover, 1, 365, a.coverDays),
          leadTimeDays: clamp(d.lead, 0, 90, a.leadTimeDays),
        });
      }}
    >
      {field("cash", "الكاش المتاح")}
      {field("cost", "التكلفة % من سعر البيع")}
      {field("cover", "المخزون يكفي كم يوم؟")}
      {field("lead", "مهلة المورد (أيام)")}
      <Button type="submit">احسب على هذه الافتراضات</Button>
    </form>
  );
}
