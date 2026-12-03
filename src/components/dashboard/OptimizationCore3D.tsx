import { Component, type ReactNode, useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { Cpu } from "lucide-react";

class CoreErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { hasError: boolean }> {
  override state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  override render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

const VERTICES: ReadonlyArray<[number, number, number]> = [
  [0, 1.15, 0],
  [1, 0, 0],
  [0, 0, 1],
  [-1, 0, 0],
  [0, 0, -1],
  [0, -1.15, 0],
];

const EDGES: ReadonlyArray<[number, number]> = [
  [0, 1], [0, 2], [0, 3], [0, 4],
  [5, 1], [5, 2], [5, 3], [5, 4],
  [1, 2], [2, 3], [3, 4], [4, 1],
];

function CoreCanvas({ solving }: { solving: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let angleY = 0.5;
    let angleX = 0.35;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const scale = Math.min(w, h) * 0.3;
      const cosY = Math.cos(angleY);
      const sinY = Math.sin(angleY);
      const cosX = Math.cos(angleX);
      const sinX = Math.sin(angleX);

      const projected = VERTICES.map(([vx, vy, vz]) => {
        const x1 = vx * cosY - vz * sinY;
        const z1 = vx * sinY + vz * cosY;
        const y2 = vy * cosX - z1 * sinX;
        const z2 = vy * sinX + z1 * cosX;
        const perspective = 3.2 / (3.2 - z2);
        return [cx + x1 * scale * perspective, cy + y2 * scale * perspective] as const;
      });

      const primaryColor = solving ? "#8B5CF6" : "#10B981";
      const glowColor = solving ? "rgba(99, 102, 241, 0.35)" : "rgba(16, 185, 129, 0.28)";

      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, scale * 1.3);
      grad.addColorStop(0, glowColor);
      grad.addColorStop(1, "transparent");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, scale * 1.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (const [i, j] of EDGES) {
        const p1 = projected[i];
        const p2 = projected[j];
        if (!p1 || !p2) continue;
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
      }
      ctx.stroke();

      ctx.fillStyle = primaryColor;
      for (const p of projected) {
        ctx.beginPath();
        ctx.arc(p[0], p[1], 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const tick = () => {
      if (!document.hidden && !reduced) {
        angleY += solving ? 0.032 : 0.01;
        angleX = 0.35 + Math.sin(angleY * 0.5) * 0.12;
        draw();
      }
      if (!reduced) {
        rafId = requestAnimationFrame(tick);
      }
    };

    draw();
    if (!reduced) {
      rafId = requestAnimationFrame(tick);
    }

    const onVis = () => {
      if (!document.hidden) draw();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [solving, reduced]);

  return <canvas ref={canvasRef} width={88} height={88} className="size-[72px] shrink-0" aria-hidden="true" />;
}

export function OptimizationCore3D({ solving }: { solving: boolean }) {
  return (
    <CoreErrorBoundary
      fallback={
        <div className="flex size-[72px] items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <Cpu className="size-7" />
        </div>
      }
    >
      <div className="flex items-center gap-3">
        <CoreCanvas solving={solving} />
        <div>
          <div className="text-[11px] font-medium text-muted-foreground">نواة التحسين (MILP)</div>
          <div className={`text-xs font-bold ${solving ? "text-indigo-400" : "text-emerald-400"}`}>
            {solving ? "جاري حل القيود…" : "الحل الأمثل مستقر"}
          </div>
        </div>
      </div>
    </CoreErrorBoundary>
  );
}
