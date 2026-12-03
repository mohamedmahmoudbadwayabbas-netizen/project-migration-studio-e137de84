import { useState } from "react";
import { CheckCircle2, CircleHelp, CircleSlash, Edit3, Save, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DataFact } from "@/engine/retail/store-mapper";
import type { RetailScenario } from "@/engine/retail/types";

export function DataProvenanceVault({
  scenario,
  facts,
  onUpdateScenario,
}: {
  scenario: RetailScenario;
  facts: DataFact[];
  onUpdateScenario: (next: RetailScenario) => void;
}) {
  const missingSku = scenario.skus.find((s) => s.demandStatus === "missing");
  const [quickDemand, setQuickDemand] = useState("4");
  const [editingField, setEditingField] = useState<string | null>(null);
  const [cashEdit, setCashEdit] = useState(String(scenario.cash));
  const [holdingEdit, setHoldingEdit] = useState(String(Math.round(scenario.holdingRatePerMonth * 100)));

  const measured = facts.filter((f) => f.source === "measured");
  const assumed = facts.filter((f) => f.source === "assumed");
  const missing = facts.filter((f) => f.source === "missing");
  const completeness = Math.round((measured.length / Math.max(1, facts.length)) * 100);

  const handleAnswerTopQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(quickDemand);
    if (!missingSku || !Number.isFinite(val) || val < 0) return;
    onUpdateScenario({
      ...scenario,
      skus: scenario.skus.map((s) =>
        s.id === missingSku.id ? { ...s, dailyDemand: val, demandStatus: "merchant_input" } : s,
      ),
    });
  };

  const saveAssumption = (field: string) => {
    if (field.includes("الكاش")) {
      const n = Number(cashEdit);
      if (Number.isFinite(n) && n >= 0) {
        onUpdateScenario({ ...scenario, cash: n });
      }
    } else if (field.includes("الاحتفاظ")) {
      const pct = Number(holdingEdit);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        onUpdateScenario({ ...scenario, holdingRatePerMonth: pct / 100 });
      }
    }
    setEditingField(null);
  };

  return (
    <div className="space-y-6">
      {/* Top Question Banner */}
      <section className="glass-card rounded-2xl border-indigo-500/30 bg-gradient-to-l from-indigo-500/15 via-violet-500/10 to-transparent p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-300">
              <Sparkles className="size-3.5" />
              أهم سؤال يؤثر على خطتك الآن
            </div>
            <h2 className="mt-2 text-lg font-bold text-foreground">
              {missingSku
                ? `كم قطعة تبيع يوميًا تقريبًا من «${missingSku.name}»؟`
                : "جميع الأصناف النشطة تملك بيانات طلب موثقة!"}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {missingSku
                ? "هذا الصنف مصنّف كـ «ناقص» ومستبعد حاليًا من الشراء التلقائي. إدخال متوسط بيعك اليومي يدرجه فورًا في التحسين."
                : "يمكنك تعديل أي افتراض في العمود الأوسط أدناه لرفع دقة الخطة."}
            </p>
          </div>

          {missingSku && (
            <form onSubmit={handleAnswerTopQuestion} className="flex items-center gap-2">
              <Input
                inputMode="decimal"
                value={quickDemand}
                onChange={(e) => setQuickDemand(e.target.value.replace(/[^\d.]/g, ""))}
                placeholder="قطعة / يوم"
                className="w-28 font-mono tabular-nums"
              />
              <Button type="submit" className="rounded-xl bg-indigo-500 text-white hover:bg-indigo-400">
                تحديث الخطة فورًا
              </Button>
            </form>
          )}
        </div>

        {/* Data Completeness Bar */}
        <div className="mt-4 space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">اكتمال البيانات الموثقة (Measured Provenance)</span>
            <span className="font-mono font-bold text-emerald-400 tabular-nums">{completeness}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-black/30">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${completeness}%` }} />
          </div>
        </div>
      </section>

      {/* 3-Column Provenance Matrix */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Column 1: Measured */}
        <div className="glass-card rounded-2xl border-t-4 border-t-emerald-500 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-bold text-emerald-400">
              <CheckCircle2 className="size-4" />
              مُقاس فعلياً
            </h3>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-400 tabular-nums">
              {measured.length}
            </span>
          </div>
          <ul className="space-y-2.5">
            {measured.map((f) => (
              <li key={f.field} className="rounded-xl border border-white/[0.06] bg-black/20 p-3 text-xs">
                <div className="font-semibold text-foreground">{f.field}</div>
                <p className="mt-1 leading-relaxed text-muted-foreground">{f.detail}</p>
              </li>
            ))}
          </ul>
        </div>

        {/* Column 2: Assumed (with Inline Edit) */}
        <div className="glass-card rounded-2xl border-t-4 border-t-amber-500 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-bold text-amber-400">
              <CircleHelp className="size-4" />
              مُفترض (قابل للتعديل)
            </h3>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-amber-400 tabular-nums">
              {assumed.length}
            </span>
          </div>
          <ul className="space-y-2.5">
            {assumed.map((f) => {
              const isEditable = f.field.includes("الكاش") || f.field.includes("الاحتفاظ");
              const isEditing = editingField === f.field;
              return (
                <li key={f.field} className="rounded-xl border border-white/[0.06] bg-black/20 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{f.field}</span>
                    {isEditable && !isEditing && (
                      <button
                        type="button"
                        onClick={() => setEditingField(f.field)}
                        className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25"
                      >
                        <Edit3 className="size-3" />
                        تعديل
                      </button>
                    )}
                  </div>
                  <p className="mt-1 leading-relaxed text-muted-foreground">{f.detail}</p>
                  {isEditing && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <Input
                        inputMode="numeric"
                        value={f.field.includes("الكاش") ? cashEdit : holdingEdit}
                        onChange={(e) =>
                          f.field.includes("الكاش")
                            ? setCashEdit(e.target.value.replace(/[^\d]/g, ""))
                            : setHoldingEdit(e.target.value.replace(/[^\d]/g, ""))
                        }
                        className="h-8 font-mono text-xs tabular-nums"
                      />
                      <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => saveAssumption(f.field)}>
                        <Save className="size-3" />
                        حفظ
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {/* Column 3: Missing */}
        <div className="glass-card rounded-2xl border-t-4 border-t-critical p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-bold text-critical">
              <CircleSlash className="size-4" />
              ناقص (يُطلب من التاجر)
            </h3>
            <span className="rounded-full bg-critical/15 px-2 py-0.5 font-mono text-xs font-semibold text-critical tabular-nums">
              {missing.length}
            </span>
          </div>
          <ul className="space-y-2.5">
            {missing.length === 0 ? (
              <li className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                لا توجد بيانات ناقصة حاليًا.
              </li>
            ) : (
              missing.map((f) => (
                <li key={f.field} className="rounded-xl border border-critical/20 bg-critical/5 p-3 text-xs">
                  <div className="font-semibold text-foreground">{f.field}</div>
                  <p className="mt-1 leading-relaxed text-muted-foreground">{f.detail}</p>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}
