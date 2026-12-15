import { useEffect, useMemo, useState, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileText,
  History,
  Loader2,
  Play,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { EXTRACTOR_PRESETS } from '../data/presets';
import type {
  DataExtractResponse,
  ExtractionCheckpoint,
  LiveCodeLine,
  LiveFeedEntry,
  LiveStepItem,
  SavedPortalProfile,
} from '../types/bot';
import {
  buildExportFilename,
  buildTsvText,
  filterExtractedRows,
  sanitizeSheetName,
  validatePortalUrl,
} from '../utils/botHelpers';
import { consumePostSse } from '../utils/sseClient';
import { LiveOperationConsole } from './LiveOperationConsole';
import { VoiceCommandButton } from './VoiceCommandButton';

const PROFILES_KEY = 'pcs_saved_portal_profiles_v1';
const CHECKPOINT_KEY = 'pcs_last_extraction_checkpoint_v1';

function createInitialExtractorSteps(): LiveStepItem[] {
  return [
    { id: 'connect', label: 'Connect Portal', status: 'pending' },
    { id: 'sniff', label: 'Scan JSON & Tables', status: 'pending' },
    { id: 'capture', label: 'Capture Rows', status: 'pending' },
    { id: 'hygiene', label: 'Validate & Build Excel', status: 'pending' },
  ];
}

export function DataExtractorPanel() {
  const [url, setUrl] = useState('');
  const [command, setCommand] = useState(
    'Extract school names, UDISE codes, and mobile numbers from all blocks and clusters',
  );
  const [usePersistentSession, setUsePersistentSession] = useState(true);
  const [enableJsonSniffer, setEnableJsonSniffer] = useState(true);
  const [maxPages, setMaxPages] = useState(5);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<DataExtractResponse | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [showConsole, setShowConsole] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [liveSteps, setLiveSteps] = useState<LiveStepItem[]>(createInitialExtractorSteps);
  const [liveCodeLines, setLiveCodeLines] = useState<LiveCodeLine[]>([]);
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);

  const [profiles, setProfiles] = useState<SavedPortalProfile[]>([]);
  const [showProfileSaver, setShowProfileSaver] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [savedCheckpoint, setSavedCheckpoint] = useState<ExtractionCheckpoint | null>(null);

  const [tsvCopied, setTsvCopied] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookStatus, setWebhookStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pushingSheet, setPushingSheet] = useState(false);

  useEffect(() => {
    try {
      const rawProfiles = localStorage.getItem(PROFILES_KEY);
      if (rawProfiles) {
        const parsed = JSON.parse(rawProfiles);
        if (Array.isArray(parsed)) setProfiles(parsed);
      }
      const rawCp = localStorage.getItem(CHECKPOINT_KEY);
      if (rawCp) {
        const parsedCp = JSON.parse(rawCp) as ExtractionCheckpoint;
        if (parsedCp?.response?.rows?.length) setSavedCheckpoint(parsedCp);
      }
    } catch {
      // Ignore storage read errors
    }
  }, []);

  const filteredRows = useMemo(() => {
    if (!result) return [];
    return filterExtractedRows(result.rows, searchQuery);
  }, [result, searchQuery]);

  function persistProfiles(next: SavedPortalProfile[]) {
    setProfiles(next);
    try {
      localStorage.setItem(PROFILES_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }

  function handleSaveProfile() {
    const cleanName = profileName.trim();
    if (!cleanName || !url.trim()) return;
    const newProfile: SavedPortalProfile = {
      id: `${Date.now()}`,
      name: cleanName,
      url: url.trim(),
      command: command.trim(),
      usePersistentSession,
      maxPages,
    };
    const next = [newProfile, ...profiles.filter((p) => p.name !== cleanName)];
    persistProfiles(next);
    setProfileName('');
    setShowProfileSaver(false);
  }

  function handleLoadProfile(profileId: string) {
    const found = profiles.find((p) => p.id === profileId);
    if (!found) return;
    setUrl(found.url);
    setCommand(found.command);
    setUsePersistentSession(found.usePersistentSession);
    setMaxPages(found.maxPages);
  }

  function handleDeleteProfile(profileId: string) {
    persistProfiles(profiles.filter((p) => p.id !== profileId));
  }

  function saveRunCheckpoint(targetUrl: string, targetCmd: string, data: DataExtractResponse) {
    const cp: ExtractionCheckpoint = {
      url: targetUrl,
      command: targetCmd,
      savedAt: new Date().toLocaleString('en-IN'),
      response: data,
    };
    setSavedCheckpoint(cp);
    try {
      localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(cp));
    } catch {
      // Ignore storage quota errors
    }
  }

  function handleRestoreCheckpoint() {
    if (!savedCheckpoint) return;
    setUrl(savedCheckpoint.url);
    setCommand(savedCheckpoint.command);
    setResult(savedCheckpoint.response);
    setErrorMsg(null);
  }

  function handleClearCheckpoint() {
    setSavedCheckpoint(null);
    try {
      localStorage.removeItem(CHECKPOINT_KEY);
    } catch {
      // Ignore
    }
  }

  async function runExtraction(opts?: {
    demoPresetId?: string;
    overrideUrl?: string;
    overrideCommand?: string;
  }) {
    const targetUrl = opts?.overrideUrl ?? url;
    const targetCommand = opts?.overrideCommand ?? command;

    if (!opts?.demoPresetId) {
      const check = validatePortalUrl(targetUrl);
      if (!check.valid) {
        setErrorMsg(check.error || 'Enter a valid URL.');
        return;
      }
    }

    setErrorMsg(null);
    setWebhookStatus(null);
    setLoading(true);
    setShowConsole(true);
    setProgressPct(5);
    setLiveSteps(createInitialExtractorSteps());
    setLiveCodeLines([]);
    setLiveFeed([]);

    let lineCounter = 0;
    let feedCounter = 0;

    try {
      const typed = await consumePostSse<DataExtractResponse>(
        '/api/extract-stream',
        {
          url: targetUrl,
          command: targetCommand,
          usePersistentSession,
          enableJsonSniffer,
          maxPages,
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
              { id: `code-${currentNo}`, lineNo: currentNo, code: ev.code, tone: ev.tone },
            ]);
          },
          onFeed: (ev) => {
            feedCounter += 1;
            const currentId = feedCounter;
            setLiveFeed((prev) => [
              ...prev,
              {
                id: `feed-${currentId}`,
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
        setSearchQuery('');
        saveRunCheckpoint(targetUrl, targetCommand, typed);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Server connection error.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    runExtraction();
  }

  function handlePresetClick(presetId: string) {
    const found = EXTRACTOR_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setUrl(found.url);
    setCommand(found.command);
    runExtraction({
      demoPresetId: found.id,
      overrideUrl: found.url,
      overrideCommand: found.command,
    });
  }

  function handleDownloadMultiSheetExcel() {
    if (!result || filteredRows.length === 0) return;
    const workbook = XLSX.utils.book_new();
    const usedSheetNames = new Set<string>();

    const summaryData = [
      { Metric: 'Raw Rows', Value: result.hygiene.totalRaw },
      { Metric: 'Duplicates Removed', Value: result.hygiene.duplicatesRemoved },
      { Metric: 'Valid Rows', Value: filteredRows.length },
      { Metric: 'Invalid UDISE', Value: result.hygiene.invalidUdise },
      { Metric: 'Invalid Mobile', Value: result.hygiene.invalidMobile },
      { Metric: 'Source URL', Value: result.sourceUrl },
    ];
    const summaryWs = XLSX.utils.json_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(
      workbook,
      summaryWs,
      sanitizeSheetName('Summary', usedSheetNames),
    );

    const allWs = XLSX.utils.json_to_sheet(filteredRows);
    XLSX.utils.book_append_sheet(
      workbook,
      allWs,
      sanitizeSheetName('All_Data', usedSheetNames),
    );

    const groupCol = ['Taluka', 'Department', 'District', 'तालुका', 'विभाग', 'जिल्हा'].find((col) =>
      result.columns.includes(col),
    );
    if (groupCol) {
      const grouped = new Map<string, Record<string, string>[]>();
      for (const row of filteredRows) {
        const key = row[groupCol] || 'Other';
        const bucket = grouped.get(key) || [];
        bucket.push(row);
        grouped.set(key, bucket);
      }
      for (const [groupName, groupRows] of grouped.entries()) {
        if (usedSheetNames.size >= 20) break;
        const grpWs = XLSX.utils.json_to_sheet(groupRows);
        XLSX.utils.book_append_sheet(
          workbook,
          grpWs,
          sanitizeSheetName(groupName, usedSheetNames),
        );
      }
    }

    const filename = buildExportFilename('pcs_multisheet_data', 'xlsx');
    XLSX.writeFile(workbook, filename);
  }

  async function handleCopyForGoogleSheets() {
    if (!result || filteredRows.length === 0) return;
    const tsv = buildTsvText(result.columns, filteredRows);
    try {
      await navigator.clipboard.writeText(tsv);
      setTsvCopied(true);
      setTimeout(() => setTsvCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  async function handlePushToGoogleSheets() {
    if (!result || filteredRows.length === 0 || !webhookUrl.trim()) return;
    setPushingSheet(true);
    setWebhookStatus(null);
    try {
      const res = await fetch('/api/google-sheets-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl,
          columns: result.columns,
          rows: filteredRows,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      setWebhookStatus({ ok: true, msg: 'Uploaded to Google Sheets.' });
    } catch (err) {
      setWebhookStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Google Sheets upload failed.',
      });
    } finally {
      setPushingSheet(false);
    }
  }

  return (
    <section aria-label="Data & Excel Extractor" className="space-y-6">
      {savedCheckpoint && !result && (
        <div className="bg-[#0F172A] border border-sky-500/40 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs font-mono">
            <History className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span className="text-slate-200 font-sans font-semibold">Saved Checkpoint:</span>
            <span className="text-sky-400 truncate max-w-xs">{savedCheckpoint.url}</span>
            <span className="text-emerald-400">({savedCheckpoint.response.rows.length} rows)</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRestoreCheckpoint}
              className="px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg cursor-pointer"
            >
              Resume
            </button>
            <button
              type="button"
              onClick={handleClearCheckpoint}
              className="px-3 py-1 text-xs font-medium text-rose-300 bg-rose-950/50 border border-rose-500/40 hover:bg-rose-950 rounded-lg cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-3.5">
          <h2 className="text-lg font-semibold text-slate-100">Data & Excel Extractor</h2>
          <div className="flex flex-wrap items-center gap-2">
            {EXTRACTOR_PRESETS.map((preset) => (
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

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#090F1C] border border-slate-800 rounded-lg px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="saved-profiles-select" className="text-xs font-semibold text-sky-400">
              Profiles:
            </label>
            {profiles.length === 0 ? (
              <span className="text-xs text-slate-500">None</span>
            ) : (
              <div className="flex items-center gap-1.5">
                <select
                  id="saved-profiles-select"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) handleLoadProfile(e.target.value);
                  }}
                  className="px-2.5 py-1 text-xs bg-[#080E1A] border border-slate-700 rounded-md text-slate-100 cursor-pointer"
                >
                  <option value="">Select Profile</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {profiles.map((p) =>
                  p.url === url ? (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleDeleteProfile(p.id)}
                      aria-label={`Delete ${p.name}`}
                      className="p-1 text-rose-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  ) : null,
                )}
              </div>
            )}
          </div>

          {!showProfileSaver ? (
            <button
              type="button"
              onClick={() => setShowProfileSaver(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer self-start sm:self-auto"
            >
              <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Profile</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Profile name"
                className="px-2.5 py-1 text-xs bg-[#080E1A] border border-slate-700 text-slate-100 rounded-md"
              />
              <button
                type="button"
                onClick={handleSaveProfile}
                className="px-3 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-md cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowProfileSaver(false)}
                className="px-2 py-1 text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2">
              <label
                htmlFor="extractor-url"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Portal URL / JSON API
              </label>
              <input
                id="extractor-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://src.udiseplus.gov.in/"
                className="w-full px-3.5 py-2 text-sm font-mono bg-[#080E1A] border border-slate-700 rounded-lg text-sky-300 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
              />
            </div>

            <div>
              <label
                htmlFor="extractor-max-pages"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Max Pages
              </label>
              <input
                id="extractor-max-pages"
                type="number"
                min={1}
                max={50}
                value={maxPages}
                onChange={(e) => setMaxPages(Number(e.target.value) || 1)}
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#080E1A] border border-slate-700 rounded-lg text-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="extractor-command"
                className="block text-xs font-medium text-slate-300"
              >
                Command
              </label>
              <VoiceCommandButton onTranscript={(spoken) => setCommand(spoken)} />
            </div>
            <textarea
              id="extractor-command"
              rows={2}
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Enter fields to extract..."
              className="w-full px-3.5 py-2 text-sm bg-[#080E1A] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-5">
              <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={usePersistentSession}
                  onChange={(e) => setUsePersistentSession(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-600 bg-slate-900 accent-emerald-500"
                />
                <span>Save Login Session</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enableJsonSniffer}
                  onChange={(e) => setEnableJsonSniffer(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-600 bg-slate-900 accent-sky-500"
                />
                <span>JSON Sniffer</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Extracting...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" aria-hidden="true" />
                  <span>Extract Data</span>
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
          title="DATA EXTRACTOR TERMINAL"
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
              <div className="text-xs text-slate-400">Valid Rows</div>
              <div className="text-2xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
                {result.hygiene.validRows}
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Duplicates Removed</div>
              <div className="text-2xl font-bold text-sky-400 font-mono tabular-nums mt-1">
                {result.hygiene.duplicatesRemoved}
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Invalid UDISE</div>
              <div
                className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
                  result.hygiene.invalidUdise > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {result.hygiene.invalidUdise}
              </div>
            </div>
            <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Invalid Mobile</div>
              <div
                className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
                  result.hygiene.invalidMobile > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {result.hygiene.invalidMobile}
              </div>
            </div>
          </div>

          <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-emerald-400 font-mono tabular-nums">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    {filteredRows.length} / {result.rows.length} Rows
                  </span>
                </div>
                <span className="text-xs font-mono text-sky-400 truncate max-w-sm">
                  {result.sourceUrl}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Search table"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-[#080E1A] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 w-44"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleCopyForGoogleSheets}
                  disabled={filteredRows.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-300 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  {tsvCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copy Sheets</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadMultiSheetExcel}
                  disabled={filteredRows.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Excel (.xlsx)</span>
                </button>
              </div>
            </div>

            {filteredRows.length === 0 ? (
              <div className="p-6 text-center text-sm text-rose-400">No matching rows.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-[#090F1C] border-b border-slate-800">
                      <th className="py-2.5 px-4 font-semibold text-sky-400 tabular-nums w-12">
                        #
                      </th>
                      {result.columns.map((col) => (
                        <th
                          key={col}
                          className="py-2.5 px-4 font-semibold text-slate-300 whitespace-nowrap"
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-800/50 transition-colors">
                        <td className="py-2.5 px-4 text-sky-400 font-mono tabular-nums text-xs">
                          {idx + 1}
                        </td>
                        {result.columns.map((col) => {
                          const val = row[col] ?? '';
                          const isNumericLike = /^[0-9+\-\s]{3,}$/.test(val);
                          const isStatusCol = col === 'Status';
                          const isInvalidStatus = isStatusCol && val !== 'Valid';
                          const isValidStatus = isStatusCol && val === 'Valid';
                          return (
                            <td
                              key={col}
                              className={`py-2.5 px-4 ${
                                isInvalidStatus
                                  ? 'text-rose-400 font-semibold'
                                  : isValidStatus
                                  ? 'text-emerald-400 font-semibold'
                                  : isNumericLike
                                  ? 'text-sky-300 font-mono tabular-nums'
                                  : 'text-slate-200'
                              }`}
                            >
                              {val}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="px-5 py-3.5 bg-[#090F1C] border-t border-slate-800 flex flex-wrap items-center gap-6">
              <details>
                <summary className="text-xs font-semibold text-sky-400 cursor-pointer select-none">
                  Google Sheets Webhook
                </summary>
                <div className="mt-2.5 flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-72 sm:w-96 px-3 py-1.5 text-xs font-mono bg-[#080E1A] border border-slate-700 text-sky-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={handlePushToGoogleSheets}
                    disabled={pushingSheet || !webhookUrl.trim()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{pushingSheet ? 'Sending...' : 'Push'}</span>
                  </button>
                </div>
                {webhookStatus && (
                  <p
                    className={`mt-2 text-xs ${
                      webhookStatus.ok ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {webhookStatus.msg}
                  </p>
                )}
              </details>

              {result.pdfLinks.length > 0 && (
                <details>
                  <summary className="text-xs font-semibold text-emerald-400 cursor-pointer select-none">
                    PDF Links ({result.pdfLinks.length})
                  </summary>
                  <ul className="mt-2 space-y-1 text-xs font-mono text-sky-400">
                    {result.pdfLinks.map((pdf) => (
                      <li key={pdf} className="flex items-center gap-1.5 break-all">
                        <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{pdf}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
