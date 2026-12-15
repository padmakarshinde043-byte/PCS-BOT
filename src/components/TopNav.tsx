import { Download } from 'lucide-react';
import type { WorkspaceView } from '../types/bot';

interface TopNavProps {
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onDownloadPython: () => void;
  downloadingPython: boolean;
}

export function TopNav({
  activeView,
  onSelectView,
  onDownloadPython,
  downloadingPython,
}: TopNavProps) {
  const navItems: Array<{ id: WorkspaceView; label: string }> = [
    { id: 'workspace', label: 'Workspace' },
    { id: 'python_code', label: 'Python Code' },
    { id: 'setup_guide', label: 'Setup' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-[#0A101F]/95 backdrop-blur border-b border-slate-800">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-3 sm:gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectView('workspace');
          }}
          className="text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 rounded"
        >
          PCS <span className="text-emerald-400">SUPER</span> BOT
        </a>

        <nav
          aria-label="Main Navigation"
          className="flex items-center gap-4 sm:gap-6 overflow-x-auto"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`py-2 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                  isActive
                    ? 'border-sky-400 text-sky-300'
                    : 'border-transparent text-slate-400 hover:text-slate-100 hover:border-slate-700'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="hidden sm:flex items-center shrink-0">
          <button
            type="button"
            onClick={onDownloadPython}
            disabled={downloadingPython}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Download .py</span>
          </button>
        </div>
      </div>
    </header>
  );
}
