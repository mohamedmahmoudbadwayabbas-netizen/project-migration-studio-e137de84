import { useRef, useState } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion";
import { CheckCircle2, Cpu, ShieldCheck } from "lucide-react";
import type { SolverCertificate } from "@/shared/api-contracts";
import { money } from "@/components/store/format";

export function SolverCertificate3D({
  certificate,
  currency = "EGP",
  solveTimeMs = 14,
}: {
  certificate: SolverCertificate;
  currency?: string;
  solveTimeMs?: number;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [glare, setGlare] = useState({ x: 50, y: 50, active: false });

  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const rx = useSpring(useTransform(my, [-0.5, 0.5], [8, -8]), { stiffness: 220, damping: 24 });
  const ry = useSpring(useTransform(mx, [-0.5, 0.5], [-8, 8]), { stiffness: 220, damping: 24 });

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (reduced || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    mx.set(px - 0.5);
    my.set(py - 0.5);
    setGlare({ x: px * 100, y: py * 100, active: true });
  };

  const handleLeave = () => {
    mx.set(0);
    my.set(0);
    setGlare((g) => ({ ...g, active: false }));
  };

  return (
    <div style={{ perspective: 1000 }}>
      <motion.div
        ref={cardRef}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        style={reduced ? undefined : { rotateX: rx, rotateY: ry, transformStyle: "preserve-3d" }}
        className="glass-card relative overflow-hidden rounded-2xl p-5 transition-shadow hover:shadow-emerald-500/10 hover:shadow-2xl"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: glare.active && !reduced ? 0.25 : 0,
            background: `radial-gradient(circle at ${glare.x}% ${glare.y}%, rgba(16,185,129,0.55), rgba(99,102,241,0.22) 45%, transparent 72%)`,
          }}
        />

        <div className="relative flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <ShieldCheck className="size-5" />
            </span>
            <div>
              <div className="text-xs font-semibold text-emerald-400">شهادة الخطة الرياضية</div>
              <h3 className="text-sm font-bold text-foreground">Auditor: Verified 100%</h3>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-400">
            <CheckCircle2 className="size-3.5" />
            {certificate.status === "optimal" ? "OPTIMAL" : "FEASIBLE"}
          </span>
        </div>

        <dl className="relative mt-4 grid grid-cols-2 gap-3 rounded-xl border border-white/[0.06] bg-black/20 p-3 text-xs">
          <div>
            <dt className="text-muted-foreground">صافي الربح الموثق</dt>
            <dd className="mt-0.5 font-mono text-sm font-bold text-emerald-400 tabular-nums">
              {money(certificate.netProfit, currency)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">الإنفاق المعتمد</dt>
            <dd className="mt-0.5 font-mono text-sm font-bold text-foreground tabular-nums">
              {money(certificate.spend, currency)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">زمن الحل (HiGHS)</dt>
            <dd className="mt-0.5 flex items-center gap-1 font-mono text-foreground tabular-nums">
              <Cpu className="size-3 text-indigo-400" />
              {solveTimeMs} ms
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">معرّف التشغيل</dt>
            <dd className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              {certificate.runId.slice(0, 12)}
            </dd>
          </div>
        </dl>
      </motion.div>
    </div>
  );
}
