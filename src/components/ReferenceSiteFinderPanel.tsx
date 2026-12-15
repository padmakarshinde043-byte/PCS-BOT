import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Loader2,
  ScanSearch,
  Sparkles,
} from 'lucide-react';
import { SITE_FINDER_PRESETS, SITE_FINDER_QUICK_CHIPS } from '../data/presets';
import type {
  LiveCodeLine,
  LiveFeedEntry,
  LiveStepItem,
  SiteFinderRegion,
  SiteFinderResponse,
  SiteFinderStyle,
} from '../types/bot';
import { consumePostSse } from '../utils/sseClient';
import { LiveOperationConsole } from './LiveOperationConsole';
import { VoiceCommandButton } from './VoiceCommandButton';

interface ReferenceSiteFinderPanelProps {
  onSendToXRay: (url: string) => void;
  onSendToAdvisorRef: (url: string, category: string) => void;
}

function createInitialFinderSteps(): LiveStepItem[] {
  return [
    { id: 'search', label: 'Live Web Search', status: 'pending' },
    { id: 'filter', label: 'Parse & Validate Domains', status: 'pending' },
    { id: 'verify', label: 'Check Live HTTP Status', status: 'pending' },
    { id: 'rank', label: 'Rank Best Designs', status: 'pending' },
  ];
}

export function ReferenceSiteFinderPanel({
  onSendToXRay,
  onSendToAdvisorRef,
}: ReferenceSiteFinderPanelProps) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState<SiteFinderRegion>('india');
  const [style, setStyle] = useState<SiteFinderStyle>('any');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<SiteFinderResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const [showConsole, setShowConsole] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [liveSteps, setLiveSteps] = useState<LiveStepItem[]>(createInitialFinderSteps);
  const [liveCodeLines, setLiveCodeLines] = useState<LiveCodeLine[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);

  async function runSearch(opts?: { demoPresetId?: string; overrideQuery?: string }) {
    const targetQuery = (opts?.overrideQuery ?? query).trim();
    if (!opts?.demoPresetId && !targetQuery) {
      setErrorMsg('Enter a website type (e.g. Hospital, School, Restaurant).');
      return;
    }

    setErrorMsg(null);
    setLoading(true);
    setShowConsole(true);
    setProgressPct(5);
    setLiveSteps(createInitialFinderSteps());
    setLiveCodeLines([]);
    setLiveFeed([]);

    let lineCounter = 0;
    let feedCounter = 0;

    try {
      const typed = await consumePostSse<SiteFinderResponse>(
        '/api/find-reference-sites-stream',
        {
          query: targetQuery,
          region,
          style,
          demoPresetId: opts?.demoPresetId,
        },
        {
          onStep: (ev) => {
            setProgressPct(ev.progress);
            setLiveSteps((prev) =>
              prev.map((s) =>
                s.id === ev.id
                  ? { ...s, status: ev.status, detail: ev.detail ?? s.detail, timestamp: ev.timestamp }
                  : s,
              ),
            );
          },
          onCode: (ev) => {
            lineCounter += 1;
            const currentNo = lineCounter;
            setLiveCodeLines((prev) => [
              ...prev,
              { id: `fcode-${currentNo}`, lineNo: currentNo, code: ev.code, tone: ev.tone },
            ]);
          },
          onFeed: (ev) => {
            feedCounter += 1;
            const currentId = feedCounter;
            setLiveFeed((prev) => [
              ...prev,
              {
                id: `ffeed-${currentId}`,
                timestamp: ev.timestamp,
                tag: ev.tag,
                message: ev.message,
                dataPreview: ev.dataPreview,
                tone: ev.tone,
              },
            ]);
          },
        },
      );

      if (typed) {
        setResult(typed);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    runSearch();
  }

  function handlePresetClick(presetId: string) {
    const preset = SITE_FINDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setQuery(preset.query);
    setRegion(preset.response.region);
    setStyle(preset.response.style);
    runSearch({ demoPresetId: preset.id, overrideQuery: preset.query });
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 1600);
    } catch {
      // Clipboard blocked
    }
  }

  const liveCount = result ? result.sites.filter((s) => s.liveStatus === 'live').length : 0;
  const avgScore =
    result && result.sites.length > 0
      ? Math.round(result.sites.reduce((acc, s) => acc + s.designScore, 0) / result.sites.length)
      : 0;

  return (
    <section aria-label="Reference Site Finder" className="space-y-6">
      <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-3.5">
          <h2 className="text-lg font-semibold text-slate-100">Reference Site Finder</h2>
          <div className="flex flex-wrap items-center gap-2">
            {SITE_FINDER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handlePresetClick(preset.id)}
                disabled={loading}
                className="px-3 py-1.5 text-xs font-medium text-sky-300 bg-slate-900 border border-slate-700 hover:bg-slate-800 hover:border-sky-500/50 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            <div className="lg:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="finder-query"
                  className="block text-xs font-medium text-slate-300"
                >
                  Website Type (English / Marathi)
                </label>
                <VoiceCommandButton onTranscript={(spoken) => setQuery(spoken)} />
              </div>
              <input
                id="finder-query"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Hospital, Clinic, School, Hotel..."
                className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
              />
            </div>

            <div>
              <label
                htmlFor="finder-region"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Region
              </label>
              <select
                id="finder-region"
                value={region}
                onChange={(e) => setRegion(e.target.value as SiteFinderRegion)}
                className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-sky-300 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
              >
                <option value="india">India + Top Global</option>
                <option value="global">Global Only</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="finder-style"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Style
              </label>
              <select
                id="finder-style"
                value={style}
                onChange={(e) => setStyle(e.target.value as SiteFinderStyle)}
                className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-emerald-300 focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer"
              >
                <option value="any">All Styles</option>
                <option value="modern">Modern</option>
                <option value="minimal">Minimal</option>
                <option value="bold">Bold</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {SITE_FINDER_QUICK_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setQuery(chip.query);
                    runSearch({ overrideQuery: chip.query });
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-slate-300 bg-[#080E1A] border border-slate-800 hover:border-sky-500/50 hover:text-sky-300 rounded-md transition-colors cursor-pointer disabled:opacity-60"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Searching...</span>
                </>
              ) : (
                <>
                  <Compass className="w-4 h-4" aria-hidden="true" />
                  <span>Find Sites</span>
                </>
              )}
            </button>
          </div>
        </form>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-rose-950/50 border border-rose-500/50 text-rose-300 text-xs sm:text-sm"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {showConsole && (
        <LiveOperationConsole
          title="REFERENCE SITE FINDER TERMINAL"
          running={loading}
          progress={progressPct}
          steps={liveSteps}
          codeLines={liveCodeLines}
          feed={liveFeed}
        />
      )}

      {!loading && result && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Sites Found</div>
              <div className="text-2xl font-bold text-sky-400 font-mono tabular-nums mt-1">
                {result.sites.length}
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Live Verified</div>
              <div className="text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
                {liveCount} / {result.sites.length}
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Avg Design Score</div>
              <div className="text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
                {avgScore} / 100
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Category</div>
              <div className="text-base font-semibold text-sky-300 mt-2 truncate">
                {result.normalizedCategory}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {result.sites.map((site, idx) => (
              <article
                key={`${site.url}-${idx}`}
                className="bg-[#0F172A] border border-slate-800 hover:border-sky-500/40 rounded-xl p-4 flex flex-col justify-between gap-3.5 transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-100 truncate">
                        {site.name}
                      </h3>
                      <div className="flex items-center gap-2 mt-0.5">
                        <a
                          href={site.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-mono text-sky-400 hover:text-sky-300 truncate"
                        >
                          {site.url}
                        </a>
                        <button
                          type="button"
                          onClick={() => copyUrl(site.url)}
                          aria-label={`Copy ${site.name} URL`}
                          className="text-slate-400 hover:text-slate-100 shrink-0 cursor-pointer"
                        >
                          {copiedUrl === site.url ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 font-mono text-xs tabular-nums">
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          site.liveStatus === 'live'
                            ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-400'
                            : 'bg-rose-950/50 border-rose-500/40 text-rose-400'
                        }`}
                      >
                        {site.liveStatus === 'live'
                          ? `LIVE ${site.httpCode ?? 200}`
                          : 'CHECK'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-sky-950/60 border border-sky-500/40 text-sky-300 font-bold">
                        {site.designScore}/100
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">{site.highlight}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-emerald-400 font-mono">{site.styleTag}</span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400 truncate">{site.bestSection}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {site.primaryColors.map((hex, cIdx) => (
                        <span
                          key={cIdx}
                          title={hex}
                          className="w-4 h-4 rounded border border-slate-600"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-800/80">
                  <a
                    href={site.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-100 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                    <span>Open Site</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => onSendToXRay(site.url)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ScanSearch className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>X-Ray</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSendToAdvisorRef(site.url, result.normalizedCategory)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-950/40 border border-emerald-500/40 hover:bg-emerald-950/70 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Use as Ref</span>
                  </button>
                </div>
              </article>
            ))}
          </div>

          {result.sources.length > 0 && (
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-sky-400 uppercase tracking-wide">
                Sources ({result.sources.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {result.sources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono text-slate-300 bg-[#080E1A] border border-slate-800 hover:border-sky-500/50 hover:text-sky-300 rounded-md max-w-full truncate"
                  >
                    <ExternalLink className="w-3 h-3 text-sky-400 shrink-0" aria-hidden="true" />
                    <span className="truncate">{src.title || src.url}</span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
