import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  LayoutGrid,
  Loader2,
  Palette,
  Sparkles,
  Upload,
} from 'lucide-react';
import { DESIGN_ADVISOR_PRESETS } from '../data/presets';
import type {
  DesignAdvisorResponse,
  LiveCodeLine,
  LiveFeedEntry,
  LiveStepItem,
} from '../types/bot';
import {
  buildAdvisorReportMarkdown,
  buildExportFilename,
  validatePortalUrl,
} from '../utils/botHelpers';
import { consumePostSse } from '../utils/sseClient';
import { LiveOperationConsole } from './LiveOperationConsole';

interface DesignAdvisorPanelProps {
  initialReferenceUrl?: string;
  initialCategory?: string;
}

type AdvisorTab = 'sections' | 'palette' | 'css' | 'preview';

function createInitialAdvisorSteps(): LiveStepItem[] {
  return [
    { id: 'load', label: 'Load Website / HTML', status: 'pending' },
    { id: 'inspect', label: 'Scan Sections, Colors & CSS', status: 'pending' },
    { id: 'advise', label: 'Generate Style & Animation Plan', status: 'pending' },
    { id: 'build', label: 'Build Upgrade CSS & Preview', status: 'pending' },
  ];
}

export function DesignAdvisorPanel({
  initialReferenceUrl,
  initialCategory,
}: DesignAdvisorPanelProps) {
  const [inputMode, setInputMode] = useState<'url' | 'html'>('url');
  const [url, setUrl] = useState('');
  const [rawHtml, setRawHtml] = useState('');
  const [category, setCategory] = useState(initialCategory || 'Hospital / Clinic');
  const [referenceUrl, setReferenceUrl] = useState(initialReferenceUrl || '');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<DesignAdvisorResponse | null>(null);
  const [activeTab, setActiveTab] = useState<AdvisorTab>('sections');
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [showConsole, setShowConsole] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [liveSteps, setLiveSteps] = useState<LiveStepItem[]>(createInitialAdvisorSteps);
  const [liveCodeLines, setLiveCodeLines] = useState<LiveCodeLine[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialReferenceUrl) {
      setReferenceUrl(initialReferenceUrl);
    }
    if (initialCategory) {
      setCategory(initialCategory);
    }
  }, [initialReferenceUrl, initialCategory]);

  const previewDoc = useMemo(() => {
    if (!report) return '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>${report.upgradeCss}</style>
</head>
<body>
  ${report.previewHtml}
</body>
</html>`;
  }, [report]);

  async function runAudit(opts?: {
    demoPresetId?: string;
    overrideMode?: 'url' | 'html';
    overrideHtml?: string;
    overrideCategory?: string;
  }) {
    const mode = opts?.overrideMode ?? inputMode;
    const htmlPayload = opts?.overrideHtml ?? rawHtml;
    const targetCategory = opts?.overrideCategory ?? category;

    if (!opts?.demoPresetId) {
      if (mode === 'url') {
        const check = validatePortalUrl(url);
        if (!check.valid) {
          setErrorMsg(check.error || 'Enter a valid website URL.');
          return;
        }
      } else if (htmlPayload.trim().length < 20) {
        setErrorMsg('Paste your HTML code or upload an .html file.');
        return;
      }
    }

    setErrorMsg(null);
    setLoading(true);
    setShowConsole(true);
    setProgressPct(5);
    setLiveSteps(createInitialAdvisorSteps());
    setLiveCodeLines([]);
    setLiveFeed([]);

    let lineCounter = 0;
    let feedCounter = 0;

    try {
      const typed = await consumePostSse<DesignAdvisorResponse>(
        '/api/design-advisor-stream',
        {
          inputMode: mode,
          url: mode === 'url' ? url : undefined,
          rawHtml: mode === 'html' ? htmlPayload : undefined,
          category: targetCategory,
          referenceUrl: referenceUrl.trim() || undefined,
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
              { id: `acode-${currentNo}`, lineNo: currentNo, code: ev.code, tone: ev.tone },
            ]);
          },
          onFeed: (ev) => {
            feedCounter += 1;
            const currentId = feedCounter;
            setLiveFeed((prev) => [
              ...prev,
              {
                id: `afeed-${currentId}`,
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
        setReport(typed);
        setActiveTab('sections');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Design audit failed.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    runAudit();
  }

  function handlePresetClick(presetId: string) {
    const preset = DESIGN_ADVISOR_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setInputMode('html');
    setRawHtml(preset.rawHtml);
    setCategory(preset.category);
    if (preset.response.referenceUrl) {
      setReferenceUrl(preset.response.referenceUrl);
    }
    runAudit({
      demoPresetId: preset.id,
      overrideMode: 'html',
      overrideHtml: preset.rawHtml,
      overrideCategory: preset.category,
    });
  }

  function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setInputMode('html');
        setRawHtml(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard blocked
    }
  }

  function downloadText(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
  }

  const scoreTone = (score: number) =>
    score >= 75 ? 'text-emerald-400' : score >= 55 ? 'text-sky-400' : 'text-rose-400';

  const tabs: Array<{ id: AdvisorTab; label: string; icon: typeof LayoutGrid }> = [
    { id: 'sections', label: 'Section Plan', icon: LayoutGrid },
    { id: 'palette', label: 'Colors & Fonts', icon: Palette },
    { id: 'css', label: 'Upgrade CSS', icon: Code2 },
    { id: 'preview', label: 'Live Preview', icon: Eye },
  ];

  return (
    <section aria-label="My Site Design Advisor" className="space-y-6">
      <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-3.5">
          <h2 className="text-lg font-semibold text-slate-100">My Site Design Advisor</h2>
          <div className="flex flex-wrap items-center gap-2">
            {DESIGN_ADVISOR_PRESETS.map((preset) => (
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#080E1A] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setInputMode('url')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  inputMode === 'url'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Website URL
              </button>
              <button
                type="button"
                onClick={() => setInputMode('html')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  inputMode === 'html'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Paste / Upload HTML
              </button>
            </div>

            {inputMode === 'html' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".html,.htm"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-300 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload .html</span>
                </button>
              </>
            )}
          </div>

          {inputMode === 'url' ? (
            <div>
              <label
                htmlFor="advisor-url"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                My Website URL
              </label>
              <input
                id="advisor-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://my-basic-site.com"
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#080E1A] border border-slate-700 rounded-lg text-sky-300 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          ) : (
            <div>
              <label
                htmlFor="advisor-html"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                HTML / CSS Code
              </label>
              <textarea
                id="advisor-html"
                rows={5}
                value={rawHtml}
                onChange={(e) => setRawHtml(e.target.value)}
                placeholder="<!DOCTYPE html><html>...</html>"
                className="w-full px-3.5 py-2 text-xs font-mono bg-[#080E1A] border border-slate-700 rounded-lg text-emerald-300 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="advisor-category"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Site Category
              </label>
              <input
                id="advisor-category"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Hospital / Clinic, School, Shop..."
                className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label
                htmlFor="advisor-ref-url"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Reference Site URL (Optional)
              </label>
              <input
                id="advisor-ref-url"
                type="url"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                placeholder="https://reference-site.com"
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#080E1A] border border-slate-700 rounded-lg text-sky-300 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Auditing...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  <span>Analyze My Site</span>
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
          title="DESIGN ADVISOR TERMINAL"
          running={loading}
          progress={progressPct}
          steps={liveSteps}
          codeLines={liveCodeLines}
          feed={liveFeed}
        />
      )}

      {!loading && report && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Design Score</div>
              <div className={`text-2xl font-bold font-mono tabular-nums mt-1 ${scoreTone(report.overallScore)}`}>
                {report.overallScore} / 100
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Color & Contrast</div>
              <div className={`text-2xl font-bold font-mono tabular-nums mt-1 ${scoreTone(report.colorScore)}`}>
                {report.colorScore} / 100
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Layout & Mobile</div>
              <div className={`text-2xl font-bold font-mono tabular-nums mt-1 ${scoreTone(report.layoutScore)}`}>
                {report.layoutScore} / 100
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Issues Found</div>
              <div className="text-2xl font-bold text-rose-400 font-mono tabular-nums mt-1">
                {report.issuesCount}
              </div>
            </div>
          </div>

          <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-800 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-slate-100">{report.sourceLabel}</h3>
                  <div className="text-xs font-mono flex flex-wrap items-center gap-2">
                    <span className="text-emerald-400">{report.category}</span>
                    {report.referenceUrl && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="text-sky-400">Ref: {report.referenceUrl}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyText('all_css', report.upgradeCss)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    {copiedKey === 'all_css' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-sky-400" />
                        <span>Copy CSS</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      downloadText(
                        report.upgradeCss,
                        buildExportFilename('pcs_upgrade', 'css'),
                        'text/css;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-300 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Upgrade (.css)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      downloadText(
                        buildAdvisorReportMarkdown(report),
                        buildExportFilename('pcs_design_audit', 'md'),
                        'text/markdown;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Report (.md)</span>
                  </button>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Advisor Tabs"
                className="flex flex-wrap items-center gap-1 p-1 bg-[#080E1A] border border-slate-800 rounded-lg w-fit"
              >
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5">
              {activeTab === 'sections' && (
                <div className="space-y-4">
                  {report.sectionAdvice.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-xl bg-[#090F1C] border border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-100">{item.section}</span>
                          <code className="px-2 py-0.5 text-xs font-mono text-sky-300 bg-[#050911] border border-slate-800 rounded">
                            {item.selector}
                          </code>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-mono rounded border ${
                              item.priority === 'High'
                                ? 'bg-rose-950/60 border-rose-500/40 text-rose-400'
                                : item.priority === 'Medium'
                                ? 'bg-sky-950/60 border-sky-500/40 text-sky-400'
                                : 'bg-emerald-950/60 border-emerald-500/40 text-emerald-400'
                            }`}
                          >
                            {item.priority}
                          </span>
                        </div>

                        {item.cssSnippet && (
                          <button
                            type="button"
                            onClick={() => copyText(`sec-${idx}`, item.cssSnippet)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-md cursor-pointer"
                          >
                            {copiedKey === `sec-${idx}` ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span className="text-emerald-400">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3 text-sky-400" />
                                <span>Copy CSS</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                        <div className="p-2.5 rounded-lg bg-[#050911] border border-slate-800/80">
                          <div className="text-rose-400 font-semibold mb-1">Issue</div>
                          <div className="text-slate-300 leading-relaxed">{item.issue}</div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#050911] border border-slate-800/80">
                          <div className="text-sky-400 font-semibold mb-1">Style</div>
                          <div className="text-slate-200 leading-relaxed">{item.recommendedStyle}</div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#050911] border border-slate-800/80">
                          <div className="text-emerald-400 font-semibold mb-1">Animation</div>
                          <div className="text-slate-200 leading-relaxed">{item.recommendedAnimation}</div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#050911] border border-slate-800/80">
                          <div className="text-slate-300 font-semibold mb-1.5">Colors</div>
                          <div className="flex flex-wrap gap-1.5">
                            {item.recommendedColors.map((hex, cIdx) => (
                              <button
                                key={cIdx}
                                type="button"
                                onClick={() => copyText(`col-${idx}-${cIdx}`, hex)}
                                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-[11px] text-slate-200 hover:border-sky-500/50 cursor-pointer"
                              >
                                <span
                                  className="w-3 h-3 rounded-sm border border-slate-600"
                                  style={{ backgroundColor: hex }}
                                />
                                <span>{copiedKey === `col-${idx}-${cIdx}` ? 'OK' : hex}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === 'palette' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {report.recommendedPalette.map((sw, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl bg-[#090F1C] border border-slate-800 flex items-start gap-3"
                      >
                        <div
                          className="w-11 h-11 rounded-lg border border-slate-600 shrink-0"
                          style={{ backgroundColor: sw.hex }}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-sky-400">{sw.role}</span>
                            <button
                              type="button"
                              onClick={() => copyText(`pal-${idx}`, sw.hex)}
                              className="text-xs font-mono text-emerald-400 hover:text-emerald-300 cursor-pointer"
                            >
                              {copiedKey === `pal-${idx}` ? 'Copied' : sw.hex}
                            </button>
                          </div>
                          <div className="text-xs text-slate-300">{sw.usage}</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-800">
                    <div className="p-3.5 rounded-xl bg-[#090F1C] border border-slate-800">
                      <div className="text-xs text-slate-400">Heading Font</div>
                      <div className="text-base font-semibold text-sky-300 mt-1">
                        {report.recommendedFonts.heading}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#090F1C] border border-slate-800">
                      <div className="text-xs text-slate-400">Body Font</div>
                      <div className="text-base font-semibold text-emerald-300 mt-1">
                        {report.recommendedFonts.body}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'css' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-sky-400">upgrade.css</span>
                    <button
                      type="button"
                      onClick={() => copyText('css_tab', report.upgradeCss)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-md cursor-pointer"
                    >
                      {copiedKey === 'css_tab' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-sky-400" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-4 rounded-lg bg-[#050911] border border-slate-800 text-emerald-300 text-xs overflow-x-auto leading-relaxed max-h-[460px]">
                    <code>{report.upgradeCss || '/* Empty */'}</code>
                  </pre>
                </div>
              )}

              {activeTab === 'preview' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-end">
                    <div className="flex items-center gap-1 p-1 bg-[#080E1A] border border-slate-800 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setPreviewViewport('desktop')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          previewViewport === 'desktop'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        Desktop
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewViewport('mobile')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          previewViewport === 'mobile'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        Mobile (390px)
                      </button>
                    </div>
                  </div>
                  <div className="bg-[#080E1A] border border-slate-800 rounded-xl p-4 flex justify-center">
                    <iframe
                      title="Upgraded Site Preview"
                      sandbox="allow-scripts"
                      srcDoc={previewDoc}
                      className={`bg-white border border-slate-700 rounded-lg h-[440px] transition-all ${
                        previewViewport === 'mobile' ? 'w-[390px]' : 'w-full'
                      }`}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
