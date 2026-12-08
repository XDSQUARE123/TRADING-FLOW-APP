import { CheckCircle2, Download, Monitor, PlusSquare, Share, Smartphone, X } from 'lucide-react';

interface PwaInstallModalProps {
  isOpen: boolean;
  isIos: boolean;
  isStandalone: boolean;
  hasNativePrompt: boolean;
  onTriggerNativePrompt: () => Promise<void>;
  onClose: () => void;
}

export function PwaInstallModal({
  isOpen,
  isIos,
  isStandalone,
  hasNativePrompt,
  onTriggerNativePrompt,
  onClose,
}: PwaInstallModalProps) {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Install DepthFlow App"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-black/75 p-4 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="glass-surface w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#12141C]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/[0.07] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/15 text-[#4B7BFF]">
              <Download className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Install DepthFlow App
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#848899]">
                Native standalone window on Windows, Mac, Android &amp; iPhone
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close install dialog"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-[#9CA2B4] hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isStandalone ? (
            <div className="flex items-center gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/12 p-4 text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>DepthFlow is already running in installed standalone app mode!</span>
            </div>
          ) : (
            <>
              {hasNativePrompt && (
                <button
                  type="button"
                  onClick={() => void onTriggerNativePrompt()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#4B7BFF] px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#3B6BEF]"
                >
                  <Download className="h-4 w-4" />
                  <span>Install Now (One-Click Browser Prompt)</span>
                </button>
              )}

              <div
                className={`rounded-2xl border p-4 space-y-3 ${
                  isIos
                    ? 'border-[#4B7BFF]/45 bg-blue-500/10'
                    : 'border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141C]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                    <Smartphone className="h-4 w-4 text-[#4B7BFF]" />
                    <span>iPhone &amp; iPad (Safari 2-Step Install)</span>
                  </span>
                  {isIos && (
                    <span className="rounded-md bg-[#4B7BFF] px-2 py-0.5 text-[10px] font-bold text-white">
                      DETECTED
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0E1016] p-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 text-[#4B7BFF]">
                      <Share className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">1. Tap Share</div>
                      <div className="text-[11px] text-slate-500 dark:text-[#848899]">
                        Tap Safari&apos;s Share icon in the bottom toolbar
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0E1016] p-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                      <PlusSquare className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        2. Add to Home Screen
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-[#848899]">
                        Scroll down &amp; tap &ldquo;Add to Home Screen&rdquo;
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#12141C] p-4 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  <Monitor className="h-4 w-4 text-[#C65BF7]" />
                  <span>Windows / Mac PC &amp; Android (Chrome / Edge / Brave)</span>
                </div>
                <p className="text-slate-600 dark:text-[#9CA2B4] leading-relaxed">
                  Click the <strong>Install DepthFlow</strong> icon on the right side of your browser address bar (or open Browser Menu <strong>⋮ → Install DepthFlow</strong>) to launch a dedicated frameless desktop/mobile app window.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
