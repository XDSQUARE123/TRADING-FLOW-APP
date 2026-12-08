import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Download, FileJson, Upload, X } from 'lucide-react';
import type { StrategyConfig } from '../types/strategy';
import { exportStrategyToJson, validateStrategyConfigJson } from '../utils/strategyEngine';

interface StrategyImportExportModalProps {
  isOpen: boolean;
  initialMode?: 'import' | 'export';
  exportTarget?: StrategyConfig | null;
  allStrategies: StrategyConfig[];
  onClose: () => void;
  onImportStrategy?: (strategy: StrategyConfig, spawnWindow: boolean) => void;
  onImportStrategies?: (strategies: StrategyConfig[], spawnWindow: boolean) => void;
}

export function StrategyImportExportModal({
  isOpen,
  initialMode = 'import',
  exportTarget = null,
  allStrategies,
  onClose,
  onImportStrategy,
  onImportStrategies,
}: StrategyImportExportModalProps) {
  const [tab, setTab] = useState<'import' | 'export'>(exportTarget ? 'export' : initialMode);
  const [jsonInput, setJsonInput] = useState<string>('');
  const [errors, setErrors] = useState<string[]>([]);
  const [copied, setCopied] = useState<boolean>(false);
  const [spawnAfterImport, setSpawnAfterImport] = useState<boolean>(true);

  useEffect(() => {
    if (isOpen) {
      setTab(exportTarget ? 'export' : initialMode);
      setErrors([]);
    }
  }, [isOpen, exportTarget, initialMode]);

  if (!isOpen) return null;

  const selectedStrategy = exportTarget ?? allStrategies[0] ?? null;
  const exportedJson = selectedStrategy ? exportStrategyToJson(selectedStrategy) : '{}';

  const handleImportSubmit = () => {
    const res = validateStrategyConfigJson(jsonInput);
    const list = res.normalizedList ?? (res.normalized ? [res.normalized] : []);
    if (!res.valid || list.length === 0) {
      setErrors(res.errors);
      return;
    }
    setErrors([]);
    if (onImportStrategies) {
      onImportStrategies(list, spawnAfterImport);
    } else if (onImportStrategy && list[0]) {
      onImportStrategy(list[0], spawnAfterImport);
    }
    setJsonInput('');
    onClose();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setJsonInput(text);
    const res = validateStrategyConfigJson(text);
    setErrors(res.valid ? [] : res.errors);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportedJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadJson = () => {
    if (!selectedStrategy) return;
    const blob = new Blob([exportedJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedStrategy.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-v1.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import or Export StrategyConfig JSON"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/75 p-4 backdrop-blur-sm animate-fade-in"
    >
      <div className="glass-surface flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.09] bg-white dark:bg-[#12141C]">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileJson className="h-5 w-5 text-[#4B7BFF]" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                StrategyConfig v1.0 JSON Hub
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#848899]">
                Import single or batch JSON strategies (Spot &amp; Futures) or export portable v1.0 files
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close JSON modal"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#12141C] p-1">
            <button
              type="button"
              onClick={() => setTab('import')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                tab === 'import'
                  ? 'bg-[#4B7BFF] text-white'
                  : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Import Strategy JSON
            </button>
            <button
              type="button"
              onClick={() => setTab('export')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                tab === 'export'
                  ? 'bg-[#4B7BFF] text-white'
                  : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Export Strategy JSON
            </button>
          </div>

          {tab === 'import' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-[#D6DAE6]">
                  Paste StrategyConfig v1.0 JSON (object or array) or upload .json file
                </span>
                <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.05] px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload .json</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                rows={10}
                value={jsonInput}
                onChange={(e) => {
                  setJsonInput(e.target.value);
                  setErrors([]);
                }}
                placeholder='{"schemaVersion": "1.0", "name": "My Futures Scalp", "marketMode": "futures", ...}'
                className="w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0F1117] p-3.5 font-mono text-xs text-slate-900 dark:text-[#E2E6F3] placeholder-slate-400 dark:placeholder-[#5F6477] focus:border-[#4B7BFF] focus:outline-none"
              />

              {errors.length > 0 && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-200 space-y-1">
                  {errors.map((err, i) => (
                    <p key={i}>• {err}</p>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-[#C8CDDC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={spawnAfterImport}
                    onChange={(e) => setSpawnAfterImport(e.target.checked)}
                    className="h-4 w-4 rounded accent-[#4B7BFF]"
                  />
                  <span>Load &amp; Start in Active Arena immediately</span>
                </label>

                <button
                  type="button"
                  onClick={handleImportSubmit}
                  className="min-h-[42px] rounded-xl bg-[#4B7BFF] px-5 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF]"
                >
                  Validate &amp; Import
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {selectedStrategy ? (
                <>
                  <pre className="max-h-[300px] overflow-auto rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0F1117] p-3.5 font-mono text-[11.5px] text-slate-800 dark:text-[#C8CDDC]">
                    {exportedJson}
                  </pre>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-white/[0.05] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.1]"
                    >
                      {copied ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          <span>Copy JSON</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadJson}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-4 py-2 text-xs font-bold text-white hover:bg-[#3B6BEF]"
                    >
                      <Download className="h-4 w-4" />
                      <span>Download .json</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/[0.08] p-6 text-center text-xs text-slate-500 dark:text-[#848899]">
                  No strategies in library yet — create or import a strategy first to export JSON.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
