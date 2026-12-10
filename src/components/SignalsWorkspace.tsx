import { useState } from 'react';
import { Gauge, Layers } from 'lucide-react';
import type {
  BtcMacroBias,
  FullTradeSignal,
  FuturesDerivativesSnapshot,
  MarketMode,
  MarketPair,
  MarketRegimeInfo,
  MoneyManagementPlan,
  PaperTrade,
  TechnicalAnalysisReport,
} from '../types/market';
import type { OnlineBrainState } from '../services/onlineQuantAlgo';
import { FullTradeSignalsView } from './FullTradeSignalsView';
import { TechnicalAnalysisPanel } from './TechnicalAnalysisPanel';
import { stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';

type SignalsMode = 'full_signals' | 'quick_ta';

interface SignalsWorkspaceProps {
  symbol: string;
  marketMode: MarketMode;
  report: TechnicalAnalysisReport | null;
  taLoading: boolean;
  taError: string | null;
  onRefreshTa: () => void;
  onOpenChart: () => void;
  coinSignals: FullTradeSignal[];
  allSignals: FullTradeSignal[];
  regime: MarketRegimeInfo | null;
  btcBias: BtcMacroBias | null;
  derivatives: FuturesDerivativesSnapshot | null;
  strictAPlusOnly: boolean;
  onToggleStrictAPlus: (val: boolean) => void;
  pairs: MarketPair[];
  liveSelectedPrice: number;
  signalsLoading: boolean;
  signalsUpdatedAt: number | null;
  tradeBySignalId: Map<string, PaperTrade>;
  tradeBySymbolStyle: Map<string, PaperTrade>;
  activePlan: MoneyManagementPlan;
  accountEquityUsd: number;
  onRefreshSignals: () => void;
  onViewSignalOnChart: (signal: FullTradeSignal) => void;
  onLoadSignalIntoTicket: (signal: FullTradeSignal) => void;
  onOpenPaperLab: () => void;
  onExecuteOnBinance?: (signal: FullTradeSignal) => void;
  brainState?: OnlineBrainState;
}

export function SignalsWorkspace({
  symbol,
  marketMode,
  report,
  taLoading,
  taError,
  onRefreshTa,
  onOpenChart,
  coinSignals,
  allSignals,
  regime,
  btcBias,
  derivatives,
  strictAPlusOnly,
  onToggleStrictAPlus,
  pairs,
  liveSelectedPrice,
  signalsLoading,
  signalsUpdatedAt,
  tradeBySignalId,
  tradeBySymbolStyle,
  activePlan,
  accountEquityUsd,
  onRefreshSignals,
  onViewSignalOnChart,
  onLoadSignalIntoTicket,
  onOpenPaperLab,
  onExecuteOnBinance,
  brainState,
}: SignalsWorkspaceProps) {
  const [mode, setMode] = useState<SignalsMode>('full_signals');
  const baseAsset = stripUsdt(symbol);

  return (
    <section
      aria-label="Signals and Technical Analysis Workspace"
      className="space-y-4"
      data-testid="signals-workspace"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CoinIcon symbol={symbol} size={32} />
          <div>
            <h2 className="text-[18px] sm:text-[20px] font-bold tracking-tight text-slate-900 dark:text-white">
              {mode === 'full_signals'
                ? 'Full Trade Signal Generator'
                : `${baseAsset}/USDT Technical Confluence`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-[#7D8294]">
              {mode === 'full_signals'
                ? 'Institutional A+ setups (ADX Regime · BTC Correlation · OI/Funding) synced with Paper Lab'
                : 'Live 15m · 1h · 4h indicator breakdown, pivot zones, and confluence gauge'}
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Signals Section Mode"
          className="relative grid grid-cols-2 items-center rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-100 dark:bg-[#14161D] p-1"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg bg-gradient-to-b from-[#5584FF] to-[#3E67E6] shadow-sm transition-transform duration-200 ease-out ${
              mode === 'quick_ta' ? 'translate-x-full' : 'translate-x-0'
            }`}
          />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'full_signals'}
            onClick={() => setMode('full_signals')}
            className={`relative z-10 inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              mode === 'full_signals'
                ? 'text-white'
                : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Full Trade Signals</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'quick_ta'}
            onClick={() => setMode('quick_ta')}
            className={`relative z-10 inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
              mode === 'quick_ta'
                ? 'text-white'
                : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-[#D5D8E2]'
            }`}
          >
            <Gauge className="h-3.5 w-3.5" />
            <span>Quick TA Summary</span>
          </button>
        </div>
      </div>

      {mode === 'full_signals' ? (
        <FullTradeSignalsView
          selectedSymbol={symbol}
          marketMode={marketMode}
          coinSignals={coinSignals}
          allSignals={allSignals}
          regime={regime}
          btcBias={btcBias}
          derivatives={derivatives}
          strictAPlusOnly={strictAPlusOnly}
          onToggleStrictAPlus={onToggleStrictAPlus}
          pairs={pairs}
          liveSelectedPrice={liveSelectedPrice}
          loading={signalsLoading}
          lastUpdatedAt={signalsUpdatedAt}
          tradeBySignalId={tradeBySignalId}
          tradeBySymbolStyle={tradeBySymbolStyle}
          activePlan={activePlan}
          accountEquityUsd={accountEquityUsd}
          onRefresh={onRefreshSignals}
          onViewOnChart={onViewSignalOnChart}
          onLoadInTicket={onLoadSignalIntoTicket}
          onOpenPaperLab={onOpenPaperLab}
          onExecuteOnBinance={onExecuteOnBinance}
          brainState={brainState}
        />
      ) : (
        <TechnicalAnalysisPanel
          symbol={symbol}
          marketMode={marketMode}
          report={report}
          loading={taLoading}
          error={taError}
          onRefresh={onRefreshTa}
          onOpenChart={onOpenChart}
        />
      )}
    </section>
  );
}
