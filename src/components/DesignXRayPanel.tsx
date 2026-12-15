import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileText,
  Gauge,
  Layers,
  Loader2,
  Palette,
  ScanSearch,
} from 'lucide-react';
import { DESIGN_PRESETS } from '../data/presets';
import type {
  CodeOutputFormat,
  DesignAnalysisResult,
  LiveCodeLine,
  LiveFeedEntry,
  LiveStepItem,
} from '../types/bot';
import {
  buildCssTokensFile,
  buildDesignReportMarkdown,
  buildExportFilename,
  validatePortalUrl,
} from '../utils/botHelpers';
import { consumePostSse } from '../utils/sseClient';
import { LiveOperationConsole } from './LiveOperationConsole';
import { VoiceCommandButton } from './VoiceCommandButton';

type XRayTab = 'tech' | 'logic' | 'design' | 'seo' | 'code' | 'preview';

function createInitialXRaySteps(): LiveStepItem[] {
  return [
    { id: 'fetch', label: 'Load Desktop & Mobile DOM', status: 'pending' },
    { id: 'xray', label: 'Scan Scripts, CSS & SVGs', status: 'pending' },
    { id: 'seo', label: 'SEO & Speed Audit', status: 'pending' },
    { id: 'codegen', label: 'Build Code & ZIP Kit', status: 'pending' },
  ];
}

interface DesignXRayPanelProps {
  initialUrl?: string;
  autoRunNonce?: number;
}

export function DesignXRayPanel({ initialUrl, autoRunNonce }: DesignXRayPanelProps) {
  const [url, setUrl] = useState(initialUrl || '');
  const [codeFormat, setCodeFormat] = useState<CodeOutputFormat>('html_css_js');
  const [command, setCommand] = useState(
    'Analyze tech stack, JS logic, API calls, CSS animations, and extract header code',
  );
  const lastHandledNonce = useRef<number>(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<DesignAnalysisResult | null>(null);
  const [activeTab, setActiveTab] = useState<XRayTab>('tech');
  const [copiedPart, setCopiedPart] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile' | 'split'>('desktop');
  const [zipping, setZipping] = useState(false);

  const [showConsole, setShowConsole] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [liveSteps, setLiveSteps] = useState<LiveStepItem[]>(createInitialXRaySteps);
  const [liveCodeLines, setLiveCodeLines] = useState<LiveCodeLine[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);

  const combinedPreviewDoc = useMemo(() => {
    if (!analysis) return '';
    const tailwindCdn =
      analysis.codeFormat === 'tailwind'
        ? '<script src="https://cdn.tailwindcss.com"></script>'
        : '';
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${tailwindCdn}
  <style>${analysis.reusableCode.css}</style>
</head>
<body>
  ${analysis.reusableCode.html}
  <script>${analysis.reusableCode.js}</script>
</body>
</html>`;
  }, [analysis]);

  async function runAnalysis(opts?: {
    demoPresetId?: string;
    overrideUrl?: string;
    overrideCommand?: string;
  }) {
    const targetUrl = opts?.overrideUrl ?? url;
    const targetCommand = opts?.overrideCommand ?? command;

    if (!opts?.demoPresetId) {
      const check = validatePortalUrl(targetUrl);
      if (!check.valid) {
        setErrorMsg(check.error || 'Enter a valid website URL.');
        return;
      }
    }

    setErrorMsg(null);
    setLoading(true);
    setShowConsole(true);
    setProgressPct(5);
    setLiveSteps(createInitialXRaySteps());
    setLiveCodeLines([]);
    setLiveFeed([]);

    let lineCounter = 0;
    let feedCounter = 0;

    try {
      const typed = await consumePostSse<DesignAnalysisResult>(
        '/api/analyze-design-stream',
        {
          url: targetUrl,
          command: targetCommand,
          codeFormat,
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
              { id: `xcode-${currentNo}`, lineNo: currentNo, code: ev.code, tone: ev.tone },
            ]);
          },
          onFeed: (ev) => {
            feedCounter += 1;
            const currentId = feedCounter;
            setLiveFeed((prev) => [
              ...prev,
              {
                id: `xfeed-${currentId}`,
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
        setAnalysis(typed);
        setActiveTab('tech');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialUrl && autoRunNonce && autoRunNonce !== lastHandledNonce.current) {
      lastHandledNonce.current = autoRunNonce;
      setUrl(initialUrl);
      runAnalysis({ overrideUrl: initialUrl });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialUrl, autoRunNonce]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    runAnalysis();
  }

  function handlePresetClick(presetId: string) {
    const preset = DESIGN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setUrl(preset.url);
    setCommand(preset.command);
    runAnalysis({
      demoPresetId: preset.id,
      overrideUrl: preset.url,
      overrideCommand: preset.command,
    });
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPart(label);
      setTimeout(() => setCopiedPart(null), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  function downloadBlob(blob: Blob, filename: string) {
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
  }

  async function handleDownloadZipBundle() {
    if (!analysis) return;
    setZipping(true);
    try {
      const zip = new JSZip();
      zip.file('index.html', combinedPreviewDoc);
      zip.file('tokens.css', buildCssTokensFile(analysis.colors, analysis.fonts));
      zip.file('styles.css', analysis.reusableCode.css);
      zip.file('script.js', analysis.reusableCode.js);
      zip.file('xray_report.md', buildDesignReportMarkdown(analysis));

      if (analysis.svgs.length > 0) {
        const assetsFolder = zip.folder('assets');
        analysis.svgs.forEach((svg, idx) => {
          assetsFolder?.file(`icon_${idx + 1}.svg`, svg);
        });
      }

      const content = await zip.generateAsync({ type: 'blob' });
      downloadBlob(content, buildExportFilename('pcs_design_kit', 'zip'));
    } finally {
      setZipping(false);
    }
  }

  const tabs: Array<{ id: XRayTab; label: string; icon: typeof Layers }> = [
    { id: 'tech', label: 'Tech Stack', icon: Layers },
    { id: 'logic', label: 'JS & API', icon: FileText },
    { id: 'design', label: 'Design', icon: Palette },
    { id: 'seo', label: 'SEO', icon: Gauge },
    { id: 'code', label: 'Code', icon: Code2 },
    { id: 'preview', label: 'Preview', icon: Eye },
  ];

  return (
    <section aria-label="Tech & Design X-Ray" className="space-y-6">
      <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-3.5">
          <h2 className="text-lg font-semibold text-slate-100">Tech & Design X-Ray</h2>
          <div className="flex flex-wrap items-center gap-2">
            {DESIGN_PRESETS.map((preset) => (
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
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2">
              <label
                htmlFor="xray-url"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Website URL
              </label>
              <input
                id="xray-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#080E1A] border border-slate-700 rounded-lg text-sky-300 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
              />
            </div>

            <div>
              <label
                htmlFor="xray-code-format"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Code Format
              </label>
              <select
                id="xray-code-format"
                value={codeFormat}
                onChange={(e) => setCodeFormat(e.target.value as CodeOutputFormat)}
                className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-emerald-300 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500 cursor-pointer"
              >
                <option value="html_css_js">HTML + CSS + JS</option>
                <option value="tailwind">Tailwind CSS</option>
                <option value="react_tsx">React (.tsx)</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="xray-command"
                className="block text-xs font-medium text-slate-300"
              >
                Command
              </label>
              <VoiceCommandButton onTranscript={(spoken) => setCommand(spoken)} />
            </div>
            <textarea
              id="xray-command"
              rows={2}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="What to inspect or extract..."
              className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Scanning...</span>
                </>
              ) : (
                <>
                  <ScanSearch className="w-4 h-4" aria-hidden="true" />
                  <span>Run X-Ray</span>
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
          title="DESIGN X-RAY TERMINAL"
          running={loading}
          progress={progressPct}
          steps={liveSteps}
          codeLines={liveCodeLines}
          feed={liveFeed}
        />
      )}

      {!loading && analysis && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Title / H1</div>
              <div className="text-xl font-bold text-emerald-400 font-mono tabular-nums mt-1 whitespace-nowrap">
                {analysis.seoMetrics.titleLength} ch · {analysis.seoMetrics.h1Count} H1
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Scripts / CSS</div>
              <div className="text-xl font-bold text-sky-400 font-mono tabular-nums mt-1 whitespace-nowrap">
                {analysis.seoMetrics.totalScripts} JS · {analysis.seoMetrics.totalStylesheets} CSS
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Missing Alt</div>
              <div
                className={`text-xl font-bold font-mono tabular-nums mt-1 whitespace-nowrap ${
                  analysis.seoMetrics.missingAltCount > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {analysis.seoMetrics.missingAltCount} / {analysis.seoMetrics.totalImages}
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">SVG / Media</div>
              <div className="text-xl font-bold text-sky-400 font-mono tabular-nums mt-1 whitespace-nowrap">
                {analysis.svgs.length} SVG · {analysis.mediaQueries.length} @media
              </div>
            </div>
          </div>

          <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-800 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base font-semibold text-slate-100">{analysis.pageTitle}</h3>
                  <div className="text-xs flex flex-wrap items-center gap-2 font-mono">
                    <span className="text-sky-400">{analysis.sourceUrl}</span>
                    <span className="text-slate-600">·</span>
                    <span className="text-emerald-400">
                      {analysis.codeFormat === 'tailwind'
                        ? 'Tailwind CSS'
                        : analysis.codeFormat === 'react_tsx'
                        ? 'React TSX'
                        : 'HTML + CSS + JS'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        new Blob([buildDesignReportMarkdown(analysis)], {
                          type: 'text/markdown;charset=utf-8',
                        }),
                        buildExportFilename('pcs_xray_report', 'md'),
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-300 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Report (.md)</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadZipBundle}
                    disabled={zipping}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <FileArchive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{zipping ? 'Building...' : 'Design Kit (.zip)'}</span>
                  </button>
                </div>
              </div>

              <div
                role="tablist"
                aria-label="X-Ray Tabs"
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
              {activeTab === 'tech' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-[#090F1C] border-b border-slate-800">
                        <th className="py-2.5 px-4 font-semibold text-sky-400">Technology</th>
                        <th className="py-2.5 px-4 font-semibold text-emerald-400">Category</th>
                        <th className="py-2.5 px-4 font-semibold text-slate-300">Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {analysis.techStack.map((item, idx) => (
                        <tr key={idx} className="hover:bg-slate-800/40">
                          <td className="py-2.5 px-4 font-semibold text-sky-300 whitespace-nowrap">
                            {item.technology}
                          </td>
                          <td className="py-2.5 px-4 text-emerald-400 font-mono text-xs whitespace-nowrap">
                            {item.category}
                          </td>
                          <td className="py-2.5 px-4 text-slate-300">{item.roleMarathi}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {activeTab === 'logic' && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xs font-semibold text-sky-400 uppercase tracking-wide mb-1.5">
                      JavaScript Logic
                    </h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                      {analysis.jsLogicMarathi}
                    </p>
                  </div>

                  <div className="border-t border-slate-800 pt-4">
                    <h4 className="text-xs font-semibold text-emerald-400 uppercase tracking-wide mb-1.5">
                      Network & API
                    </h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                      {analysis.apiNetworkMarathi}
                    </p>
                  </div>

                  {analysis.networkCalls.length > 0 && (
                    <div className="border-t border-slate-800 pt-4">
                      <div className="overflow-x-auto border border-slate-800 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-[#090F1C] border-b border-slate-800">
                              <th className="py-2 px-3 font-semibold text-sky-400">Type</th>
                              <th className="py-2 px-3 font-semibold text-slate-300">Endpoint</th>
                              <th className="py-2 px-3 font-semibold text-emerald-400">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/70 font-mono">
                            {analysis.networkCalls.map((call, idx) => (
                              <tr key={idx}>
                                <td className="py-2 px-3 text-sky-300">{call.type}</td>
                                <td className="py-2 px-3 text-slate-200 break-all">{call.url}</td>
                                <td
                                  className={`py-2 px-3 tabular-nums ${
                                    call.status.startsWith('2') ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {call.status}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'design' && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xs font-semibold text-sky-400 uppercase tracking-wide mb-1.5">
                      CSS & Animations
                    </h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                      {analysis.cssAnimationMarathi}
                    </p>
                  </div>

                  <div className="border-t border-slate-800 pt-4">
                    <h4 className="text-xs font-semibold text-emerald-400 uppercase tracking-wide mb-1.5">
                      Desktop vs Mobile
                    </h4>
                    <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                      {analysis.responsiveMobileMarathi}
                    </p>
                  </div>

                  {analysis.colors.length > 0 && (
                    <div className="border-t border-slate-800 pt-4">
                      <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wide mb-2.5">
                        Colors
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                        {analysis.colors.map((c, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-2.5 p-2.5 border border-slate-800 rounded-lg bg-[#090F1C]"
                          >
                            <span
                              className="w-5 h-5 rounded border border-slate-600 shrink-0"
                              style={{ backgroundColor: c.color }}
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-mono text-slate-100 truncate">{c.color}</div>
                              <div className="text-[11px] text-sky-400 font-mono tabular-nums">
                                {c.count}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {analysis.keyframes.length > 0 && (
                    <div className="border-t border-slate-800 pt-4">
                      <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wide mb-2">
                        @keyframes
                      </h4>
                      <pre className="p-3.5 rounded-lg bg-[#050911] border border-slate-800 text-emerald-400 text-xs overflow-x-auto">
                        {analysis.keyframes.join('\n\n')}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'seo' && (
                <div className="space-y-4">
                  <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                    {analysis.seoPerformanceMarathi}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                    <div className="p-3.5 rounded-lg bg-[#090F1C] border border-slate-800 space-y-1">
                      <div className="font-semibold text-sky-400">Meta Description</div>
                      <div
                        className={
                          analysis.seoMetrics.metaDescription ? 'text-emerald-300' : 'text-rose-400'
                        }
                      >
                        {analysis.seoMetrics.metaDescription || 'Missing'}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-lg bg-[#090F1C] border border-slate-800 space-y-1">
                      <div className="font-semibold text-sky-400">Viewport & OpenGraph</div>
                      <div className="text-slate-300 font-mono">
                        viewport:{' '}
                        <span className="text-emerald-400">
                          {analysis.seoMetrics.viewportMeta || 'None'}
                        </span>{' '}
                        | og:title:{' '}
                        <span className="text-sky-300">
                          {analysis.seoMetrics.ogTitle || 'None'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'code' && (
                <div className="space-y-5">
                  {(
                    [
                      { key: 'html', title: 'HTML / Component', code: analysis.reusableCode.html, color: 'text-sky-300' },
                      { key: 'css', title: 'CSS', code: analysis.reusableCode.css, color: 'text-emerald-300' },
                      { key: 'js', title: 'JavaScript', code: analysis.reusableCode.js, color: 'text-slate-200' },
                    ] as const
                  ).map((block) => (
                    <div key={block.key} className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wide">
                          {block.title}
                        </h4>
                        <button
                          type="button"
                          onClick={() => copyText(block.key, block.code)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                        >
                          {copiedPart === block.key ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                              <span className="text-emerald-400">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre
                        className={`p-3.5 rounded-lg bg-[#050911] border border-slate-800 ${block.color} text-xs overflow-x-auto leading-relaxed`}
                      >
                        <code>{block.code || '// Empty'}</code>
                      </pre>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === 'preview' && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-end">
                    <div className="flex items-center gap-1 p-1 bg-[#080E1A] border border-slate-800 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setPreviewMode('desktop')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          previewMode === 'desktop'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        Desktop
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('mobile')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          previewMode === 'mobile'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        Mobile (390px)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode('split')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          previewMode === 'split'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        Split
                      </button>
                    </div>
                  </div>

                  {analysis.codeFormat === 'react_tsx' ? (
                    <div className="p-4 rounded-xl bg-[#090F1C] border border-slate-800 text-xs text-slate-300 font-mono">
                      Switch Code Format to HTML + CSS + JS or Tailwind CSS for live preview.
                    </div>
                  ) : previewMode === 'split' ? (
                    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 bg-[#080E1A] border border-slate-800 rounded-xl p-4">
                      <div className="xl:col-span-2 space-y-2">
                        <div className="text-xs font-mono text-sky-400">Desktop (1440px)</div>
                        <iframe
                          title="Desktop Preview"
                          sandbox="allow-scripts"
                          srcDoc={combinedPreviewDoc}
                          className="bg-[#0B1120] border border-slate-700 rounded-lg h-[420px] w-full"
                        />
                      </div>
                      <div className="space-y-2 flex flex-col items-center">
                        <div className="text-xs font-mono text-emerald-400 self-start">Mobile (390px)</div>
                        <iframe
                          title="Mobile Preview"
                          sandbox="allow-scripts"
                          srcDoc={combinedPreviewDoc}
                          className="bg-[#0B1120] border border-slate-700 rounded-lg h-[420px] w-full max-w-[390px]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="bg-[#080E1A] border border-slate-800 rounded-xl p-4 flex justify-center">
                      <iframe
                        title="Live Preview"
                        sandbox="allow-scripts"
                        srcDoc={combinedPreviewDoc}
                        className={`bg-[#0B1120] border border-slate-700 rounded-lg h-[420px] transition-all ${
                          previewMode === 'mobile' ? 'w-[390px]' : 'w-full'
                        }`}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
