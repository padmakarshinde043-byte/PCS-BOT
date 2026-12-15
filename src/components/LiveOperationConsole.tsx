import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Loader2,
  Terminal,
} from 'lucide-react';
import type { LiveCodeLine, LiveFeedEntry, LiveStepItem } from '../types/bot';

interface LiveOperationConsoleProps {
  title: string;
  running: boolean;
  progress: number;
  steps: LiveStepItem[];
  codeLines: LiveCodeLine[];
  feed: LiveFeedEntry[];
}

const AMBIENT_LINES = [
  'const browser = await chromium.launch({ headless: false, stealth: true });',
  'await page.route("**/*", route => inspectNetworkPayload(route));',
  'const domTree = await page.evaluate(() => serializeNodes(document.body));',
  'const clean = runDataHygiene(rows, { udiseDigits: 11, mobileDigits: 10 });',
];

export function LiveOperationConsole({
  title,
  running,
  progress,
  steps,
  codeLines,
  feed,
}: LiveOperationConsoleProps) {
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const codeEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [feed.length]);

  useEffect(() => {
    codeEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [codeLines.length]);

  const completedCount = steps.filter((s) => s.status === 'done').length;
  const hasError = steps.some((s) => s.status === 'error');
  const activeStep = steps.find((s) => s.status === 'running');

  return (
    <section
      aria-label="Live Terminal"
      className="bg-[#0B1220] border border-slate-800 rounded-xl overflow-hidden"
    >
      <div className="px-4 py-2.5 bg-[#080E1A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Terminal className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="text-xs sm:text-sm font-semibold text-slate-100">{title}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span
            className={`text-xs font-mono font-medium ${
              hasError
                ? 'text-rose-400'
                : running
                ? 'text-sky-400'
                : 'text-emerald-400'
            }`}
          >
            {hasError
              ? 'Error'
              : running
              ? activeStep?.label || 'Running...'
              : 'Completed'}
          </span>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
          <span className="text-sky-400">
            Steps <strong className="text-emerald-400">{completedCount}</strong>/{steps.length}
          </span>
          <span className={hasError ? 'text-rose-400' : 'text-emerald-400'}>
            {progress}%
          </span>
        </div>
      </div>

      <div className="w-full h-1.5 bg-slate-900 overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            hasError
              ? 'bg-rose-500'
              : progress >= 100
              ? 'bg-emerald-500'
              : 'bg-sky-500'
          }`}
          style={{ width: `${Math.min(Math.max(progress, 0), 100)}%` }}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        <div className="lg:col-span-4 p-4 space-y-2.5 bg-[#090F1C]">
          <div className="text-xs font-semibold text-sky-400 font-mono">
            LIVE STEPS
          </div>
          <ol className="space-y-2">
            {steps.map((step, index) => {
              const isDone = step.status === 'done';
              const isRunning = step.status === 'running';
              const isErr = step.status === 'error';

              return (
                <li
                  key={step.id}
                  className={`flex items-start gap-2.5 p-2 rounded-lg border transition-colors ${
                    isErr
                      ? 'bg-rose-950/30 border-rose-500/40'
                      : isRunning
                      ? 'bg-sky-950/35 border-sky-500/40'
                      : isDone
                      ? 'bg-emerald-950/20 border-emerald-500/30'
                      : 'bg-slate-900/40 border-slate-800/80'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">
                    {isDone ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    ) : isRunning ? (
                      <Loader2 className="w-4 h-4 text-sky-400 animate-spin" aria-hidden="true" />
                    ) : isErr ? (
                      <AlertTriangle className="w-4 h-4 text-rose-400" aria-hidden="true" />
                    ) : (
                      <Circle className="w-4 h-4 text-slate-600" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          isErr
                            ? 'text-rose-300'
                            : isDone
                            ? 'text-emerald-300'
                            : isRunning
                            ? 'text-sky-300'
                            : 'text-slate-400'
                        }`}
                      >
                        <span className="font-mono tabular-nums mr-1.5">{index + 1}.</span>
                        {step.label}
                      </span>
                      {step.timestamp && (
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {step.timestamp}
                        </span>
                      )}
                    </div>
                    {step.detail && (
                      <p
                        className={`text-[11px] mt-0.5 leading-snug break-words ${
                          isErr ? 'text-rose-300' : 'text-slate-400'
                        }`}
                      >
                        {step.detail}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="lg:col-span-8 flex flex-col divide-y divide-slate-800">
          <div className="relative p-4 bg-[#050911] overflow-hidden">
            {running && <div className="pcs-scanline" aria-hidden="true" />}
            <div className="flex items-center justify-between mb-2 text-[11px] font-mono">
              <span className="text-emerald-400 font-medium">
                CODE STREAM (pcs_engine.ts)
              </span>
              <span className="text-sky-400 tabular-nums">
                {codeLines.length} lines
              </span>
            </div>

            <div className="font-mono text-xs space-y-1 max-h-36 overflow-y-auto pr-1">
              {(codeLines.length > 0
                ? codeLines
                : AMBIENT_LINES.map((code, idx) => ({
                    id: `ambient-${idx}`,
                    lineNo: idx + 1,
                    code,
                    tone: 'blue' as const,
                  }))
              ).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-start gap-3 pcs-code-enter leading-relaxed"
                >
                  <span className="text-slate-600 tabular-nums select-none w-6 text-right shrink-0">
                    {String(entry.lineNo).padStart(2, '0')}
                  </span>
                  <span
                    className={
                      entry.tone === 'green'
                        ? 'text-emerald-400 break-all'
                        : entry.tone === 'red'
                        ? 'text-rose-400 break-all'
                        : 'text-sky-300 break-all'
                    }
                  >
                    {entry.code}
                  </span>
                </div>
              ))}
              {running && (
                <div className="flex items-center gap-3 text-emerald-400">
                  <span className="text-slate-600 tabular-nums w-6 text-right select-none">
                    {String(codeLines.length + 1).padStart(2, '0')}
                  </span>
                  <span className="pcs-cursor-blink">_</span>
                </div>
              )}
              <div ref={codeEndRef} />
            </div>
          </div>

          <div className="p-4 bg-[#080D18]">
            <div className="flex items-center justify-between mb-2 text-[11px] font-mono">
              <span className="text-sky-400 font-medium">LIVE DATA FEED</span>
              <span className="text-emerald-400 tabular-nums">
                {feed.length} events
              </span>
            </div>

            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 font-mono text-xs">
              {feed.length === 0 ? (
                <div className="text-slate-500 py-1">Waiting...</div>
              ) : (
                feed.map((item) => (
                  <div
                    key={item.id}
                    className="pcs-code-enter p-2 rounded-md bg-slate-900/70 border border-slate-800/80 space-y-0.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-500 tabular-nums">[{item.timestamp}]</span>
                      <span
                        className={`font-semibold ${
                          item.tone === 'green'
                            ? 'text-emerald-400'
                            : item.tone === 'red'
                            ? 'text-rose-400'
                            : 'text-sky-400'
                        }`}
                      >
                        {item.tag}
                      </span>
                      <span className="text-slate-200 font-sans">{item.message}</span>
                    </div>
                    {item.dataPreview && (
                      <div className="text-[11px] text-emerald-300/90 pl-2 break-all">
                        ↳ {item.dataPreview}
                      </div>
                    )}
                  </div>
                ))
              )}
              <div ref={feedEndRef} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
