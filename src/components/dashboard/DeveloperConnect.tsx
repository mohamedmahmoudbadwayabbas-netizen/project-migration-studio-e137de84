import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  FileSpreadsheet,
  KeyRound,
  Layers,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Unplug,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type EnvMode = "test" | "live";
type PlatformCardId = "shopify" | "salla" | "zid" | "woocommerce" | "custom" | "csv";

interface PlatformMeta {
  id: PlatformCardId;
  name: string;
  badge: string;
  glowColor: string;
  desc: string;
  defaultDomain: string;
}

const PLATFORMS: ReadonlyArray<PlatformMeta> = [
  {
    id: "shopify",
    name: "Shopify",
    badge: "ربط بنقرة واحدة",
    glowColor: "#95BF47",
    desc: "مزامنة الكتالوج والطلبات وWebhooks اللحظية",
    defaultDomain: "demo-store.myshopify.com",
  },
  {
    id: "salla",
    name: "سلة (Salla)",
    badge: "الأكثر استخداماً في الخليج",
    glowColor: "#2DD4BF",
    desc: "ربط OAuth مباشر مع سلة واستبعاد الطلبات الملغاة",
    defaultDomain: "salla.sa/demo-store",
  },
  {
    id: "zid",
    name: "زد (Zid)",
    badge: "مزامنة فورية",
    glowColor: "#8B5CF6",
    desc: "سحب المخزون والمبيعات التاريخية وتحديثات المخزن",
    defaultDomain: "zid.store/demo-store",
  },
  {
    id: "woocommerce",
    name: "WooCommerce",
    badge: "REST API & Webhooks",
    glowColor: "#7F54B3",
    desc: "ربط متاجر ووردبريس وتوقيع X-WC-Webhook-Signature",
    defaultDomain: "shop.demo-store.com",
  },
  {
    id: "custom",
    name: "متجر خاص / مبرمج (Custom API)",
    badge: "SDK & REST API v1",
    glowColor: "#6366F1",
    desc: "مفاتيح API Keys وحزمة @decision-engine/sdk",
    defaultDomain: "api.custom-store.com",
  },
  {
    id: "csv",
    name: "ملفات Excel / CSV / كاشير",
    badge: "AI Schema Mapper",
    glowColor: "#F59E0B",
    desc: "رفع ملفات المبيعات ومطابقة الأعمدة تلقائيًا بالذكاء الاصطناعي",
    defaultDomain: "pos-export.csv",
  },
];

interface ConnectionState {
  connected: boolean;
  shopDomain: string;
  syncedCount: number;
  lastWebhook: string;
}

interface ApiKeyItem {
  id: string;
  label: string;
  prefix: string;
  env: EnvMode;
}

interface SyncLogItem {
  id: string;
  platform: string;
  endpoint: string;
  status: number;
  timestamp: string;
  summary: string;
  payload: Record<string, unknown>;
  errorAr?: string;
}

const INITIAL_KEYS: ApiKeyItem[] = [
  { id: "k1", label: "مفتاح المتجر الرئيسي", prefix: "de_live_9a4f••••••", env: "live" },
  { id: "k2", label: "بيئة التجارب (Sandbox)", prefix: "de_test_3c18••••••", env: "test" },
];

const INITIAL_LOGS: SyncLogItem[] = [
  {
    id: "evt_101",
    platform: "Salla",
    endpoint: "POST /api/v1/webhooks/inbound/salla",
    status: 200,
    timestamp: "منذ دقيقتين",
    summary: "تحديث مخزون فوري لـ 5 أصناف مع توقيع HMAC موثق",
    payload: { platform: "salla", eventType: "inventory.updated", skuId: "OLV-1L", absoluteStock: 18, audited: true },
  },
  {
    id: "evt_100",
    platform: "Custom API",
    endpoint: "POST /api/v1/store/sync-snapshot",
    status: 422,
    timestamp: "منذ 18 دقيقة",
    summary: "فشل التحقق في حقل products[2].cost",
    errorAr: "خطأ في التحقق من الحقل (products.2.cost): يجب أن تكون تكلفة الشراء رقمًا موجبًا أكبر من صفر.",
    payload: {
      code: "VALIDATION_ERROR",
      field: "products.2.cost",
      message_ar: "يجب أن تكون تكلفة الشراء رقمًا موجبًا أكبر من صفر.",
    },
  },
];

const SYNC_STEPS = [
  "تم التحقق من الصلاحيات والتشفير",
  "جاري استيراد 1,240 منتج ومخزون...",
  "تحليل 90 يوماً من المبيعات (Stockout Censoring)...",
  "اكتمل بناء خطتك الأولى بنجاح!",
] as const;

export function DeveloperConnect({ onOpenCsvWizard }: { onOpenCsvWizard?: () => void }) {
  const reduced = useReducedMotion();
  const [env, setEnv] = useState<EnvMode>("test");
  const [connections, setConnections] = useState<Record<string, ConnectionState>>({
    salla: { connected: true, shopDomain: "salla.sa/demo-store", syncedCount: 1240, lastWebhook: "منذ دقيقتين" },
  });
  const [hoveredCard, setHoveredCard] = useState<PlatformCardId | null>(null);
  const [modalPlatform, setModalPlatform] = useState<PlatformMeta | null>(null);
  const [domainDraft, setDomainDraft] = useState("");
  const [syncStep, setSyncStep] = useState<number>(-1);
  const [showCustomSdk, setShowCustomSdk] = useState(false);

  const [keys, setKeys] = useState<ApiKeyItem[]>(INITIAL_KEYS);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState("https://store.example.com/webhooks/qarar");
  const [pingResult, setPingResult] = useState<string | null>(null);

  const isSyncing = syncStep >= 0 && syncStep < SYNC_STEPS.length - 1;
  const hasAnyConnected = Object.values(connections).some((c) => c.connected);
  const pulseColor = isSyncing ? "#8B5CF6" : hasAnyConnected ? "#10B981" : "#64748B";

  useEffect(() => {
    if (syncStep < 0 || syncStep >= SYNC_STEPS.length - 1) return;
    const timer = setTimeout(() => {
      const next = syncStep + 1;
      setSyncStep(next);
      if (next === SYNC_STEPS.length - 1 && modalPlatform) {
        setConnections((prev) => ({
          ...prev,
          [modalPlatform.id]: {
            connected: true,
            shopDomain: domainDraft || modalPlatform.defaultDomain,
            syncedCount: 1240,
            lastWebhook: "الآن",
          },
        }));
      }
    }, 650);
    return () => clearTimeout(timer);
  }, [syncStep, modalPlatform, domainDraft]);

  const openConnectModal = (platform: PlatformMeta) => {
    if (platform.id === "csv") {
      onOpenCsvWizard?.();
      return;
    }
    if (platform.id === "custom") {
      setShowCustomSdk((v) => !v);
      return;
    }
    setModalPlatform(platform);
    setDomainDraft(platform.defaultDomain);
    setSyncStep(-1);
  };

  const startLiveSync = (platformId: string) => {
    const meta = PLATFORMS.find((p) => p.id === platformId);
    if (meta) {
      setModalPlatform(meta);
      setDomainDraft(connections[platformId]?.shopDomain ?? meta.defaultDomain);
    }
    setSyncStep(0);
  };

  const disconnect = (platformId: string) => {
    setConnections((prev) => {
      const next = { ...prev };
      delete next[platformId];
      return next;
    });
  };

  const sdkSnippet = `import { createDecisionEngineClient } from "@decision-engine/sdk";

const engine = createDecisionEngineClient({
  baseUrl: "https://api.qarar.app",
  apiKey: process.env.DECISION_ENGINE_${env.toUpperCase()}_KEY!,
});

const { certificate, decisions } = await engine.store.syncSnapshot(
  { storeName: "متجر المعاينة - Demo Store", cash: 185000, warehouseCapacity: 6000, products },
  { idempotencyKey: "sync-2026-12-03" }
);`;

  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const createNewKey = () => {
    const raw = `de_${env}_${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
    setRevealedSecret(raw);
    setKeys((prev) => [
      { id: `k_${Date.now()}`, label: env === "live" ? "مفتاح إنتاج جديد" : "مفتاح تجارب جديد", prefix: `${raw.slice(0, 12)}••••••`, env },
      ...prev,
    ]);
  };

  const testPing = () => {
    if (!webhookUrl.startsWith("https://") || webhookUrl.includes("localhost") || webhookUrl.includes("127.0.0.1")) {
      setPingResult("مرفوض أمنيًا (SSRF): يجب استخدام رابط HTTPS خارجي.");
      return;
    }
    setPingResult("200 OK — تم إرسال webhook.ping موقّع بـ HMAC-SHA256 بنجاح.");
  };

  return (
    <div className="space-y-6">
      {/* 1. Animated Data Pipeline Hero */}
      <section className="glass-card relative overflow-hidden rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 px-3 py-1 text-[11px] font-semibold text-indigo-300">
              <Sparkles className="size-3.5" />
              بوابة التكاملات الشاملة (Omnichannel Integration Hub)
            </div>
            <h2 className="mt-2 text-xl font-bold">اربط متجرك في دقائق واستقبل قرارات الشراء تلقائيًا</h2>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-black/25 p-1 ring-1 ring-white/[0.06]">
            {(
              [
                ["test", "Sandbox (Test)"],
                ["live", "Production (Live)"],
              ] as const
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setEnv(id)}
                className={`rounded-lg px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors ${
                  env === id
                    ? id === "live"
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-amber-500 text-slate-950"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Pipeline SVG Flow */}
        <div className="mt-6 grid items-center gap-4 rounded-2xl border border-white/[0.06] bg-black/25 p-5 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
          <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0D111A] p-3.5">
            <span className="flex size-10 items-center justify-center rounded-xl bg-white/[0.06] text-foreground">
              <Store className="size-5" />
            </span>
            <div>
              <div className="text-xs font-bold">متجرك الخارجي</div>
              <div className="text-[11px] text-muted-foreground">Shopify / سلة / زد / خاص</div>
            </div>
          </div>

          <div className="hidden items-center justify-center md:flex" dir="ltr">
            <svg width="90" height="24" viewBox="0 0 90 24" aria-hidden="true">
              <path d="M 4 12 L 86 12" stroke="rgba(255,255,255,0.14)" strokeWidth="2" strokeDasharray="4 4" />
              <motion.path
                d="M 4 12 L 86 12"
                stroke={pulseColor}
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="16 74"
                animate={reduced ? undefined : { strokeDashoffset: [90, 0] }}
                transition={{ duration: isSyncing ? 0.7 : 1.6, repeat: Infinity, ease: "linear" }}
              />
            </svg>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0D111A] p-3.5">
            <span className="flex size-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Layers className="size-5" />
            </span>
            <div>
              <div className="text-xs font-bold">محول التوحيد الذكي</div>
              <div className="text-[11px] text-muted-foreground">HMAC + Stockout Censoring</div>
            </div>
          </div>

          <div className="hidden items-center justify-center md:flex" dir="ltr">
            <svg width="90" height="24" viewBox="0 0 90 24" aria-hidden="true">
              <path d="M 4 12 L 86 12" stroke="rgba(255,255,255,0.14)" strokeWidth="2" strokeDasharray="4 4" />
              <motion.path
                d="M 4 12 L 86 12"
                stroke={pulseColor}
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="16 74"
                animate={reduced ? undefined : { strokeDashoffset: [90, 0] }}
                transition={{ duration: isSyncing ? 0.7 : 1.6, repeat: Infinity, ease: "linear" }}
              />
            </svg>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-[#0D111A] p-3.5">
            <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Cpu className="size-5" />
            </span>
            <div>
              <div className="text-xs font-bold text-emerald-400">نواة الـ Solver</div>
              <div className="text-[11px] text-muted-foreground">قرارات شراء موثقة بـ Auditor</div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. 6 Interactive Brand-Glow Platform Cards */}
      <section aria-label="منصات الربط" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PLATFORMS.map((p) => {
          const conn = connections[p.id];
          const isHovered = hoveredCard === p.id;
          return (
            <motion.div
              key={p.id}
              onMouseEnter={() => setHoveredCard(p.id)}
              onMouseLeave={() => setHoveredCard(null)}
              whileHover={reduced ? undefined : { y: -3, scale: 1.01 }}
              transition={{ type: "spring", stiffness: 320, damping: 24 }}
              style={{
                borderColor: isHovered || conn?.connected ? p.glowColor : undefined,
                boxShadow: isHovered ? `0 0 28px -8px ${p.glowColor}55` : undefined,
              }}
              className="glass-card flex flex-col justify-between rounded-2xl p-5 transition-colors"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex size-9 items-center justify-center rounded-xl text-white shadow-sm"
                      style={{ backgroundColor: `${p.glowColor}25`, color: p.glowColor }}
                    >
                      {p.id === "csv" ? <FileSpreadsheet className="size-5" /> : p.id === "custom" ? <Code2 className="size-5" /> : <Store className="size-5" />}
                    </span>
                    <div>
                      <h3 className="font-bold text-foreground">{p.name}</h3>
                      <span
                        className="inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{ backgroundColor: `${p.glowColor}20`, color: p.glowColor }}
                      >
                        {p.badge}
                      </span>
                    </div>
                  </div>

                  {conn?.connected && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
                      <CheckCircle2 className="size-3" />
                      متصل ومزامَن
                    </span>
                  )}
                </div>

                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{p.desc}</p>

                {conn?.connected && (
                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-white/[0.06] bg-black/25 p-2.5 text-[11px]">
                    <div>
                      <span className="text-muted-foreground">الأصناف:</span>{" "}
                      <b className="font-mono text-foreground tabular-nums">{conn.syncedCount.toLocaleString("en-US")}</b>
                    </div>
                    <div>
                      <span className="text-muted-foreground">آخر Webhook:</span>{" "}
                      <b className="text-emerald-400">{conn.lastWebhook}</b>
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-white/[0.06] pt-3">
                {conn?.connected ? (
                  <>
                    <Button size="sm" variant="outline" onClick={() => startLiveSync(p.id)} className="flex-1 gap-1.5 text-xs">
                      <RefreshCw className="size-3.5" />
                      مزامنة يدوية الآن
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => disconnect(p.id)} className="gap-1 text-xs text-critical hover:bg-critical/10">
                      <Unplug className="size-3.5" />
                      فصل الربط
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => openConnectModal(p)}
                    className="w-full font-semibold text-slate-950"
                    style={{ backgroundColor: p.glowColor }}
                  >
                    {p.id === "csv" ? "فتح مترجم الملفات بالـ AI" : p.id === "custom" ? "إدارة المفاتيح والـ SDK" : "ربط بنقرة واحدة"}
                  </Button>
                )}
              </div>
            </motion.div>
          );
        })}
      </section>

      {/* 3. Custom API Keys & SDK Panel */}
      {showCustomSdk && (
        <section className="glass-card grid gap-6 rounded-2xl p-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <h3 className="text-base font-bold">دليل البدء السريع في 3 خطوات (@decision-engine/sdk)</h3>
            <div className="relative rounded-xl border border-white/[0.08] bg-[#06080C] p-4">
              <button
                type="button"
                onClick={() => copyText("sdk", sdkSnippet)}
                className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
              >
                {copiedKey === "sdk" ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                {copiedKey === "sdk" ? "تم النسخ" : "نسخ الكود"}
              </button>
              <pre dir="ltr" className="overflow-x-auto font-mono text-xs leading-relaxed text-emerald-300">
                <code>{sdkSnippet}</code>
              </pre>
            </div>
          </div>

          <div className="space-y-4 lg:col-span-5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold">
                <KeyRound className="size-4 text-primary" />
                مفاتيح {env === "live" ? "الإنتاج" : "التجارب"}
              </h3>
              <Button size="sm" onClick={createNewKey} className="h-8 gap-1 text-xs">
                <Plus className="size-3.5" />
                إنشاء مفتاح
              </Button>
            </div>

            {revealedSecret && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                <div className="font-semibold text-emerald-400">يُعرض هذا المفتاح مرة واحدة فقط — انسخه الآن:</div>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-black/40 p-2 font-mono text-[11px]" dir="ltr">
                  <span className="truncate">{revealedSecret}</span>
                  <button type="button" onClick={() => copyText("newkey", revealedSecret)} className="shrink-0 text-emerald-400">
                    {copiedKey === "newkey" ? "تم" : "نسخ"}
                  </button>
                </div>
                <button type="button" onClick={() => setRevealedSecret(null)} className="mt-1.5 text-[11px] text-muted-foreground underline">
                  تم الحفظ، إخفاء المفتاح
                </button>
              </div>
            )}

            <ul className="space-y-2">
              {keys
                .filter((k) => k.env === env)
                .map((k) => (
                  <li key={k.id} className="flex items-center justify-between rounded-xl border border-border bg-black/20 p-2.5 text-xs">
                    <div>
                      <div className="font-semibold">{k.label}</div>
                      <div className="font-mono text-[11px] text-muted-foreground" dir="ltr">
                        {k.prefix}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="إلغاء المفتاح"
                      onClick={() => setKeys((prev) => prev.filter((x) => x.id !== k.id))}
                      className="rounded-lg p-1.5 text-muted-foreground hover:bg-critical/15 hover:text-critical"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                ))}
            </ul>

            <div className="space-y-2 border-t border-border pt-3">
              <h4 className="flex items-center gap-1.5 text-xs font-bold">
                <Radio className="size-3.5 text-indigo-400" />
                اختبار Webhook Ping
              </h4>
              <div className="flex gap-2">
                <Input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} dir="ltr" className="h-8 font-mono text-xs" />
                <Button size="sm" onClick={testPing} className="h-8 shrink-0 text-xs">
                  Ping
                </Button>
              </div>
              {pingResult && (
                <div className={`flex items-center gap-1.5 text-xs ${pingResult.startsWith("200") ? "text-emerald-400" : "text-critical"}`}>
                  <ShieldCheck className="size-3.5 shrink-0" />
                  {pingResult}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 4. Live Event & Payload Inspector */}
      <section className="glass-card rounded-2xl p-5">
        <h3 className="mb-3 text-base font-bold">مُشخّص المزامنة والأحداث الحية (Live Event & Payload Inspector)</h3>
        <div className="space-y-2">
          {INITIAL_LOGS.map((log) => (
            <div key={log.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-black/20 p-3 text-xs">
              <div className="flex items-center gap-3">
                <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                  {log.platform}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 font-mono font-bold tabular-nums ${
                    log.status === 200 ? "bg-emerald-500/15 text-emerald-400" : "bg-critical/15 text-critical"
                  }`}
                >
                  {log.status}
                </span>
                <div>
                  <div className="font-mono font-semibold" dir="ltr">
                    {log.endpoint}
                  </div>
                  <div className="text-muted-foreground">{log.summary}</div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-[11px] text-muted-foreground">{log.timestamp}</span>
                <Sheet>
                  <SheetTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 text-xs">
                      فحص JSON
                    </Button>
                  </SheetTrigger>
                  <SheetContent side="left" className="w-full max-w-md border-border bg-card">
                    <SheetHeader className="text-start">
                      <SheetTitle className="font-mono text-sm" dir="ltr">
                        {log.endpoint} ({log.status})
                      </SheetTitle>
                    </SheetHeader>
                    <div className="mt-4 space-y-4">
                      {log.errorAr && (
                        <div className="flex items-start gap-2 rounded-xl border border-critical/30 bg-critical/10 p-3 text-xs text-critical">
                          <AlertCircle className="mt-0.5 size-4 shrink-0" />
                          <span>{log.errorAr}</span>
                        </div>
                      )}
                      <pre dir="ltr" className="overflow-x-auto rounded-xl border border-border bg-[#06080C] p-4 font-mono text-xs text-slate-200">
                        {JSON.stringify(log.payload, null, 2)}
                      </pre>
                    </div>
                  </SheetContent>
                </Sheet>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 1-Click Connect & Live Sync Modal */}
      <Dialog open={modalPlatform !== null} onOpenChange={(open) => !open && setModalPlatform(null)}>
        <DialogContent className="glass-card border-border sm:max-w-md">
          <DialogHeader className="text-start">
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" />
              ربط منصة {modalPlatform?.name}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="shop-domain" className="text-xs font-medium text-muted-foreground">
                رابط المتجر (Store Domain)
              </label>
              <Input
                id="shop-domain"
                dir="ltr"
                value={domainDraft}
                onChange={(e) => setDomainDraft(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            {syncStep >= 0 && (
              <ul className="space-y-2 rounded-xl border border-white/[0.08] bg-black/30 p-3.5 text-xs">
                {SYNC_STEPS.map((label, idx) => {
                  const done = idx < syncStep || syncStep === SYNC_STEPS.length - 1;
                  const active = idx === syncStep && syncStep < SYNC_STEPS.length - 1;
                  return (
                    <li key={label} className={`flex items-center gap-2 ${done ? "text-emerald-400" : active ? "text-indigo-300" : "text-muted-foreground/50"}`}>
                      {done ? (
                        <CheckCircle2 className="size-4 shrink-0" />
                      ) : active ? (
                        <Loader2 className="size-4 shrink-0 animate-spin" />
                      ) : (
                        <span className="size-4 shrink-0 rounded-full border border-current" />
                      )}
                      <span>{label}</span>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setModalPlatform(null)}>
                إغلاق
              </Button>
              <Button
                disabled={isSyncing}
                onClick={() => setSyncStep(0)}
                className="bg-emerald-500 font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {syncStep === SYNC_STEPS.length - 1 ? "تم الربط بنجاح ✓" : isSyncing ? "جاري المزامنة…" : "تفويض OAuth وبدء المزامنة"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
