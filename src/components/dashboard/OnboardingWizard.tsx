import { useState } from "react";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, FileSpreadsheet, ShieldAlert, Sparkles, UploadCloud, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  applyColumnMapping,
  detectInventoryFindings,
  type FieldMappingEntry,
  type StandardField,
} from "@/engine/retail/schema-mapper";
import type { RetailScenario } from "@/engine/retail/types";

const STEPS = [
  "مصدر البيانات",
  "مطابقة الأعمدة (AI)",
  "رادار التناقضات",
  "الافتراضات المالية",
  "تشغيل المحرك",
] as const;

const SAMPLE_COLUMNS = ["الكود", "اسم الصنف", "سعر البيع", "سعر الجملة", "الكمية الموجودة", "المبيعات الأسبوعية"];
const SAMPLE_ROWS: Array<Record<string, unknown>> = [
  { الكود: "OLV-1L", "اسم الصنف": "زيت زيتون بكر 1 لتر", "سعر البيع": 380, "سعر الجملة": 245, "الكمية الموجودة": 18, "المبيعات الأسبوعية": 45 },
  { الكود: "MLK-FR", "اسم الصنف": "حليب طازج 1 لتر", "سعر البيع": 55, "سعر الجملة": 38, "الكمية الموجودة": 46, "المبيعات الأسبوعية": 49 },
  { الكود: "ERR-01", "اسم الصنف": "عسل سدر عرض خاص", "سعر البيع": 210, "سعر الجملة": 260, "الكمية الموجودة": -2, "المبيعات الأسبوعية": 14 },
];

const INITIAL_MAPPINGS: FieldMappingEntry[] = [
  { targetField: "id", sourceColumn: "الكود", unitMultiplier: 1, normalizedUnit: "piece", confidence: 0.99 },
  { targetField: "name", sourceColumn: "اسم الصنف", unitMultiplier: 1, normalizedUnit: "piece", confidence: 0.98 },
  { targetField: "price", sourceColumn: "سعر البيع", unitMultiplier: 1, normalizedUnit: "currency", confidence: 0.97 },
  { targetField: "cost", sourceColumn: "سعر الجملة", unitMultiplier: 1, normalizedUnit: "currency", confidence: 0.96 },
  { targetField: "stock", sourceColumn: "الكمية الموجودة", unitMultiplier: 1, normalizedUnit: "piece", confidence: 0.95 },
  { targetField: "soldUnits", sourceColumn: "المبيعات الأسبوعية", unitMultiplier: 1, normalizedUnit: "piece", confidence: 0.92 },
];

export function OnboardingWizard({
  baseScenario,
  onComplete,
  onExit,
}: {
  baseScenario: RetailScenario;
  onComplete: (next: RetailScenario) => void;
  onExit: () => void;
}) {
  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState<string>("demo-store-pos.csv");
  const [columns, setColumns] = useState<string[]>(SAMPLE_COLUMNS);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>(SAMPLE_ROWS);
  const [mappings, setMappings] = useState<FieldMappingEntry[]>(INITIAL_MAPPINGS);
  const [ignoredRows, setIgnoredRows] = useState<number[]>([]);
  const [cash, setCash] = useState(String(baseScenario.cash));
  const [leadDays, setLeadDays] = useState("4");

  const mappedRows = applyColumnMapping(mappings, rawRows);
  const findings = detectInventoryFindings(mappedRows).filter((f) => !ignoredRows.includes(f.rowIndex));

  const handleCsvText = (name: string, text: string) => {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return;
    const hdrs = lines[0]!.split(",").map((h) => h.trim());
    const parsed = lines.slice(1, 50).map((line) => {
      const cells = line.split(",");
      const obj: Record<string, unknown> = {};
      hdrs.forEach((h, i) => {
        obj[h] = cells[i]?.trim() ?? "";
      });
      return obj;
    });
    setFileName(name);
    setColumns(hdrs);
    setRawRows(parsed);
    setStep(1);
  };

  const onDropFile = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => handleCsvText(file.name, String(reader.result ?? ""));
    reader.readAsText(file);
  };

  const updateMappingCol = (idx: number, sourceColumn: string) => {
    setMappings((prev) => prev.map((m, i) => (i === idx ? { ...m, sourceColumn } : m)));
  };

  const updateMappingField = (idx: number, targetField: StandardField) => {
    setMappings((prev) => prev.map((m, i) => (i === idx ? { ...m, targetField } : m)));
  };

  const launchScenario = () => {
    const valid = mappedRows.filter((_, idx) => !ignoredRows.includes(idx) && _.price > 0 && _.cost > 0);
    if (valid.length === 0) {
      onComplete({ ...baseScenario, cash: Number(cash) || baseScenario.cash });
      return;
    }
    onComplete({
      ...baseScenario,
      cash: Number(cash) || baseScenario.cash,
      skus: valid.map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        supplier: r.supplier,
        price: r.price,
        cost: r.cost,
        stock: Math.max(0, r.stock),
        dailyDemand: Math.max(0.5, Math.round((r.soldUnits / 7) * 100) / 100),
        demandStatus: "measured",
        leadTimeDays: Number(leadDays) || 4,
        moq: 0,
        volume: 1,
      })),
    });
  };

  return (
    <div className="mx-auto max-w-4xl py-4">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-400">
            <Sparkles className="size-3.5" />
            معالج التهيئة الذكي (Focus Mode)
          </span>
          <h1 className="mt-1 text-2xl font-bold">ربط بيانات المتجر في 5 خطوات</h1>
        </div>
        <Button variant="ghost" size="sm" onClick={onExit} className="gap-1.5 text-muted-foreground">
          <X className="size-4" />
          إغلاق المعالج
        </Button>
      </div>

      {/* 5-Step Stepper */}
      <div className="mb-6 grid grid-cols-5 gap-2">
        {STEPS.map((label, idx) => {
          const done = idx < step;
          const active = idx === step;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setStep(idx)}
              className={`rounded-xl border p-2.5 text-start text-xs transition-colors ${
                active
                  ? "border-primary bg-primary/15 text-foreground"
                  : done
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                    : "border-border bg-card/50 text-muted-foreground"
              }`}
            >
              <div className="font-mono text-[10px] opacity-75">0{idx + 1}</div>
              <div className="mt-0.5 truncate font-semibold">{label}</div>
            </button>
          );
        })}
      </div>

      <div className="glass-card rounded-2xl p-6">
        {step === 0 && (
          <div className="space-y-4">
            <h2 className="text-lg font-bold">اختر ملف المبيعات والمخزون (CSV / Excel)</h2>
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={onDropFile}
              className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border bg-black/20 p-10 text-center transition-colors hover:border-primary/60"
            >
              <UploadCloud className="size-10 text-primary" />
              <div className="mt-3 text-sm font-semibold">اسحب وأفلت ملف CSV هنا أو اضغط للاختيار</div>
              <p className="mt-1 text-xs text-muted-foreground">يدعم العناوين العربية والعامية والإنجليزية تلقائيًا</p>
              <input
                type="file"
                accept=".csv,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const reader = new FileReader();
                  reader.onload = () => handleCsvText(f.name, String(reader.result ?? ""));
                  reader.readAsText(f);
                }}
              />
            </label>
            <div className="flex items-center justify-between rounded-xl border border-border bg-black/15 p-3 text-xs">
              <span className="flex items-center gap-2">
                <FileSpreadsheet className="size-4 text-emerald-400" />
                ملف المعاينة المحمّل: <b className="font-mono">{fileName}</b> ({rawRows.length} صف)
              </span>
              <Button size="sm" onClick={() => setStep(1)}>
                استخدام بيانات المعاينة الافتراضية
              </Button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">جدول مطابقة الأعمدة (AI Schema Mapper)</h2>
                <p className="text-xs text-muted-foreground">تم اقتراح المطابقة بدرجة حرارة 0 وتأكيد الأنواع بـ Zod — راجعها قبل الحفظ.</p>
              </div>
            </div>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-xs">
                <thead className="bg-black/25 text-muted-foreground">
                  <tr>
                    <th className="p-3 text-start">عمود الملف</th>
                    <th className="p-3 text-start">الحقل القياسي</th>
                    <th className="p-3 text-start">المعامل</th>
                    <th className="p-3 text-start">الثقة</th>
                  </tr>
                </thead>
                <tbody>
                  {mappings.map((m, idx) => (
                    <tr key={`${m.targetField}_${idx}`} className="border-t border-border">
                      <td className="p-3">
                        <select
                          value={m.sourceColumn}
                          onChange={(e) => updateMappingCol(idx, e.target.value)}
                          className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                        >
                          {columns.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3">
                        <select
                          value={m.targetField}
                          onChange={(e) => updateMappingField(idx, e.target.value as StandardField)}
                          className="rounded-lg border border-input bg-background px-2.5 py-1.5 font-mono text-xs"
                        >
                          {["id", "name", "price", "cost", "stock", "soldUnits", "supplier", "leadTimeDays", "moq"].map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3 font-mono tabular-nums">×{m.unitMultiplier}</td>
                      <td className="p-3 font-mono text-emerald-400 tabular-nums">{Math.round(m.confidence * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-5 text-amber-400" />
              <h2 className="text-lg font-bold">رادار اكتشاف التناقضات ({findings.length})</h2>
            </div>
            {findings.length === 0 ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-6 text-center text-sm text-emerald-400">
                <CheckCircle2 className="mx-auto mb-2 size-6" />
                لم تُكتشف أي تناقضات حرجة في البيانات!
              </div>
            ) : (
              <ul className="space-y-2.5">
                {findings.map((f, i) => (
                  <li
                    key={`${f.code}_${f.rowIndex}_${i}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-critical/30 bg-critical/10 p-3.5 text-xs"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-critical" />
                      <div>
                        <div className="font-mono text-[11px] font-bold text-critical">{f.code}</div>
                        <div className="mt-0.5 text-foreground">{f.message}</div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => setIgnoredRows((prev) => [...prev, f.rowIndex])}
                    >
                      استبعاد الصف
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h2 className="text-lg font-bold">تأكيد الافتراضات المالية</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="onb-cash">الكاش المتاح للشراء (ج.م)</Label>
                <Input
                  id="onb-cash"
                  inputMode="numeric"
                  value={cash}
                  onChange={(e) => setCash(e.target.value.replace(/[^\d]/g, ""))}
                  className="font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="onb-lead">مهلة التوريد الافتراضية (أيام)</Label>
                <Input
                  id="onb-lead"
                  inputMode="numeric"
                  value={leadDays}
                  onChange={(e) => setLeadDays(e.target.value.replace(/[^\d]/g, ""))}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4 text-center">
            <CheckCircle2 className="mx-auto size-12 text-emerald-400" />
            <h2 className="text-xl font-bold">البيانات جاهزة للتشغيل الحتمي!</h2>
            <p className="text-sm text-muted-foreground">
              تم تأكيد المطابقة واستبعاد الصفوف المتناقضة. اضغط لتشغيل محرك التحسين الرياضي وعرض مركز القيادة.
            </p>
            <Button size="lg" onClick={launchScenario} className="rounded-xl bg-emerald-500 font-bold text-slate-950 hover:bg-emerald-400">
              تشغيل المحرك وفتح مركز القيادة
            </Button>
          </div>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
          <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))} className="gap-1.5">
            <ArrowRight className="size-4" />
            السابق
          </Button>
          {step < 4 && (
            <Button onClick={() => setStep((s) => Math.min(4, s + 1))} className="gap-1.5">
              التالي
              <ArrowLeft className="size-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
