import { useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import type { PythonBundleResponse, WorkspaceView } from '../types/bot';

interface PythonStudioViewProps {
  view: Extract<WorkspaceView, 'python_code' | 'setup_guide'>;
  bundle: PythonBundleResponse | null;
  onDownloadPython: () => void;
  onDownloadRequirements: () => void;
  onDownloadLauncher: () => void;
}

const SETUP_STEPS = [
  {
    title: 'Step 1: Create Virtual Environment',
    command: 'mkdir pcs-super-bot && cd pcs-super-bot\npython -m venv venv',
  },
  {
    title: 'Step 2: Activate Environment',
    command: '# Windows\nvenv\\Scripts\\activate\n\n# Mac / Linux\nsource venv/bin/activate',
  },
  {
    title: 'Step 3: Install Dependencies',
    command:
      'pip install --upgrade pip\npip install -r requirements.txt\nplaywright install chromium',
  },
  {
    title: 'Step 4: Set GEMINI_API_KEY',
    command:
      '# Windows PowerShell\n$env:GEMINI_API_KEY="YOUR_GEMINI_API_KEY"\n\n# Mac / Linux\nexport GEMINI_API_KEY="YOUR_GEMINI_API_KEY"',
  },
  {
    title: 'Step 5: Run Bot',
    command: 'streamlit run pcs_super_bot.py',
  },
];

export function PythonStudioView({
  view,
  bundle,
  onDownloadPython,
  onDownloadRequirements,
  onDownloadLauncher,
}: PythonStudioViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function copyValue(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  if (view === 'setup_guide') {
    return (
      <section aria-label="Local Setup" className="space-y-5">
        <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-100">
            Local Setup (Python <span className="font-mono text-sky-400">3.10+</span>)
          </h2>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDownloadLauncher}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-950/60 border border-emerald-700/60 hover:bg-emerald-900/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>1-Click Launcher (.bat)</span>
            </button>
            <button
              type="button"
              onClick={onDownloadRequirements}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-300 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>requirements.txt</span>
            </button>
            <button
              type="button"
              onClick={onDownloadPython}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>pcs_super_bot.py</span>
            </button>
          </div>
        </div>

        <div className="space-y-3.5">
          {SETUP_STEPS.map((step, index) => {
            const copyKey = `step-${index}`;
            return (
              <div
                key={step.title}
                className="bg-[#0F172A] border border-slate-800 rounded-xl p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-4">
                  <h3 className="text-sm font-semibold text-sky-300">{step.title}</h3>
                  <button
                    type="button"
                    onClick={() => copyValue(copyKey, step.command)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg shrink-0 cursor-pointer"
                  >
                    {copiedId === copyKey ? (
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

                <pre className="p-3.5 rounded-lg bg-[#050911] border border-slate-800 text-emerald-400 text-xs overflow-x-auto leading-relaxed">
                  <code>{step.command}</code>
                </pre>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Python Source Code" className="space-y-5">
      <div className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h2 className="text-lg font-semibold text-slate-100">pcs_super_bot.py</h2>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => copyValue('python-full', bundle?.pythonCode || '')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            {copiedId === 'python-full' ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                <span>Copy Code</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onDownloadPython}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download .py</span>
          </button>
        </div>
      </div>

      <div className="bg-[#0F172A] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-2 bg-[#080E1A] text-slate-300 text-xs font-mono flex items-center justify-between border-b border-slate-800">
          <span className="inline-flex items-center gap-2 text-emerald-400">
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>pcs_super_bot.py</span>
          </span>
          <span className="tabular-nums text-sky-400">
            {bundle ? `${bundle.pythonCode.split('\n').length} lines` : 'Loading...'}
          </span>
        </div>
        <pre className="p-4 bg-[#050911] text-slate-200 text-xs overflow-x-auto max-h-[640px] leading-relaxed">
          <code>{bundle?.pythonCode || '# Loading...'}</code>
        </pre>
      </div>
    </section>
  );
}
