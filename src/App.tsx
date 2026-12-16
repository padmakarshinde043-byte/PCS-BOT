import { useEffect, useState } from 'react';
import { TopNav } from './components/TopNav';
import { DataExtractorPanel } from './components/DataExtractorPanel';
import { DesignXRayPanel } from './components/DesignXRayPanel';
import { ReferenceSiteFinderPanel } from './components/ReferenceSiteFinderPanel';
import { DesignAdvisorPanel } from './components/DesignAdvisorPanel';
import { PythonStudioView } from './components/PythonStudioView';
import type { BotMode, PythonBundleResponse, WorkspaceView } from './types/bot';
import bundledPythonCode from '../pcs_super_bot.py?raw';
import bundledRequirementsTxt from '../requirements.txt?raw';
import bundledLauncherBat from '../PCS_SUPER_BOT.bat?raw';

const FALLBACK_PYTHON_BUNDLE: PythonBundleResponse = {
  pythonCode: bundledPythonCode,
  requirementsTxt: bundledRequirementsTxt,
  launcherBat: bundledLauncherBat,
};

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>('workspace');
  const [selectedMode, setSelectedMode] = useState<BotMode>('data_extractor');
  const [pythonBundle, setPythonBundle] = useState<PythonBundleResponse | null>(
    FALLBACK_PYTHON_BUNDLE,
  );
  const [downloadingPython, setDownloadingPython] = useState(false);

  const [xrayTargetUrl, setXrayTargetUrl] = useState<string>('');
  const [xrayAutoRunNonce, setXrayAutoRunNonce] = useState<number>(0);
  const [advisorRefUrl, setAdvisorRefUrl] = useState<string>('');
  const [advisorCategory, setAdvisorCategory] = useState<string>('');

  useEffect(() => {
    let active = true;
    fetch('/api/python-bundle')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PythonBundleResponse | null) => {
        if (active && data?.pythonCode) {
          setPythonBundle(data);
        }
      })
      .catch(() => {
        // Static hosting fallback already loaded
      });
    return () => {
      active = false;
    };
  }, []);

  function triggerDownload(content: string, filename: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function ensureBundleAndDownload(kind: 'python' | 'requirements' | 'launcher') {
    setDownloadingPython(true);
    try {
      let bundle = pythonBundle || FALLBACK_PYTHON_BUNDLE;
      if (!bundle.pythonCode) {
        try {
          const res = await fetch('/api/python-bundle');
          if (res.ok) {
            bundle = (await res.json()) as PythonBundleResponse;
            setPythonBundle(bundle);
          }
        } catch {
          bundle = FALLBACK_PYTHON_BUNDLE;
        }
      }
      if (kind === 'python' && bundle.pythonCode) {
        triggerDownload(bundle.pythonCode, 'pcs_super_bot.py', 'text/x-python;charset=utf-8');
      } else if (kind === 'requirements' && bundle.requirementsTxt) {
        triggerDownload(bundle.requirementsTxt, 'requirements.txt', 'text/plain;charset=utf-8');
      } else if (kind === 'launcher') {
        const batText = (bundle.launcherBat || bundledLauncherBat).replace(/\r?\n/g, '\r\n');
        triggerDownload(batText, 'PCS_SUPER_BOT.bat', 'application/x-bat;charset=utf-8');
      }
    } finally {
      setDownloadingPython(false);
    }
  }

  function handleSendToXRay(url: string) {
    setXrayTargetUrl(url);
    setXrayAutoRunNonce((n) => n + 1);
    setSelectedMode('design_xray');
    setActiveView('workspace');
  }

  function handleSendToAdvisorRef(url: string, category: string) {
    setAdvisorRefUrl(url);
    setAdvisorCategory(category);
    setSelectedMode('design_advisor');
    setActiveView('workspace');
  }

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#070B14] text-slate-100">
      <TopNav
        activeView={activeView}
        onSelectView={setActiveView}
        onDownloadPython={() => ensureBundleAndDownload('python')}
        downloadingPython={downloadingPython}
      />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {activeView === 'workspace' && (
          <>
            <section
              aria-label="Mode Selector"
              className="bg-[#0F172A] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100">
                PCS <span className="text-sky-400">SUPER</span> BOT
              </h1>

              <div className="w-full md:w-[440px] shrink-0 flex flex-col sm:flex-row sm:items-center gap-2">
                <label
                  htmlFor="main-mode-select"
                  className="text-xs font-semibold text-sky-400 whitespace-nowrap"
                >
                  Mode
                </label>
                <select
                  id="main-mode-select"
                  value={selectedMode}
                  onChange={(e) => setSelectedMode(e.target.value as BotMode)}
                  className="w-full px-3 py-2 text-sm font-medium bg-[#080E1A] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-sky-500 cursor-pointer"
                >
                  <option value="data_extractor">1. Data & Excel Extractor</option>
                  <option value="design_xray">2. Tech & Design X-Ray</option>
                  <option value="site_finder">3. Reference Site Finder</option>
                  <option value="design_advisor">4. My Site Design Advisor</option>
                </select>
              </div>
            </section>

            {selectedMode === 'data_extractor' && <DataExtractorPanel />}
            {selectedMode === 'design_xray' && (
              <DesignXRayPanel
                initialUrl={xrayTargetUrl}
                autoRunNonce={xrayAutoRunNonce}
              />
            )}
            {selectedMode === 'site_finder' && (
              <ReferenceSiteFinderPanel
                onSendToXRay={handleSendToXRay}
                onSendToAdvisorRef={handleSendToAdvisorRef}
              />
            )}
            {selectedMode === 'design_advisor' && (
              <DesignAdvisorPanel
                initialReferenceUrl={advisorRefUrl}
                initialCategory={advisorCategory}
              />
            )}
          </>
        )}

        {(activeView === 'python_code' || activeView === 'setup_guide') && (
          <PythonStudioView
            view={activeView}
            bundle={pythonBundle}
            onDownloadPython={() => ensureBundleAndDownload('python')}
            onDownloadRequirements={() => ensureBundleAndDownload('requirements')}
            onDownloadLauncher={() => ensureBundleAndDownload('launcher')}
          />
        )}
      </main>

      <footer className="border-t border-slate-800 bg-[#0A101F] py-4">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-3 text-xs text-slate-400">
          <span>PCS SUPER BOT</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveView('python_code')}
              className="text-sky-400 hover:text-sky-300 cursor-pointer"
            >
              Python Code
            </button>
            <button
              type="button"
              onClick={() => setActiveView('setup_guide')}
              className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              Setup
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
