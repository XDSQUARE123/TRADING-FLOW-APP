import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Copy,
  Edit3,
  FlaskConical,
  Layers,
  PauseCircle,
  PieChart,
  Plus,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  TrendingUp,
  Wallet,
  Zap,
} from 'lucide-react';
import type {
  CompoundingPoint,
  DrawdownHealth,
  FullTradeSignal,
  MarginMode,
  MarketMode,
  MarketPair,
  MoneyManagementPlan,
  MoneyPlanId,
  MoneyPlanTpTarget,
  PaperPortfolioSettings,
  PaperPortfolioStats,
  RiskSizingMode,
  StreakAutomationRules,
  TpStopLossAction,
  TpTriggerMode,
  TradeDirection,
} from '../types/market';
import {
  autoBalanceTpTargets,
  buildAutomationFlowPreview,
  calculateSmartPositionSizing,
  createCustomMoneyPlan,
  DEFAULT_STREAK_RULES,
  getEffectivePlanTpTargets,
  MONEY_MANAGEMENT_PLANS,
  simulateCompoundingProjection,
  validateTpTargetsTotal,
} from '../utils/moneyManagement';
import { formatPrice, stripUsdt } from '../utils/format';
import { CoinIcon } from './CoinIcon';
import { useTheme } from '../hooks/useTheme';

interface MoneyPlansPageProps {
  activePlan: MoneyManagementPlan;
  activePlanId: MoneyPlanId;
  customPlan: MoneyManagementPlan;
  customPlans?: MoneyManagementPlan[];
  allPlans?: MoneyManagementPlan[];
  settings: PaperPortfolioSettings;
  stats: PaperPortfolioStats;
  drawdownHealth: DrawdownHealth;
  selectedSymbol: string;
  liveSelectedPrice: number;
  marketMode: MarketMode;
  pairs: MarketPair[];
  signals: FullTradeSignal[];
  onSelectPlan: (planId: MoneyPlanId) => void;
  onUpdateCustomPlan: (patch: Partial<MoneyManagementPlan>) => void;
  onSaveUserPlan?: (plan: MoneyManagementPlan, activate?: boolean) => MoneyManagementPlan;
  onDuplicatePlan?: (sourcePlanId: MoneyPlanId) => MoneyManagementPlan | null;
  onDeleteUserPlan?: (planId: MoneyPlanId) => void;
  onUpdateSettings: (patch: Partial<PaperPortfolioSettings>) => void;
  onResetCircuitBreaker: () => void;
  onOpenPaperLab: () => void;
}

const PRESET_IDS = new Set(['PLAN_A', 'PLAN_B', 'PLAN_C', 'PLAN_D', 'PLAN_E']);

function formatUsd(val: number): string {
  return `$${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function CompoundingSvgChart({
  points,
  startingEquity,
  isDark,
}: {
  points: CompoundingPoint[];
  startingEquity: number;
  isDark: boolean;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const width = 640;
  const height = 215;
  const padX = 18;
  const padTop = 20;
  const padBottom = 26;

  const allValues = points.flatMap((p) => [
    p.conservativeEquity,
    p.expectedEquity,
    p.aggressiveEquity,
  ]);
  const minVal = Math.min(startingEquity * 0.9, ...allValues);
  const maxVal = Math.max(startingEquity * 1.1, ...allValues);
  const range = Math.max(1, maxVal - minVal);

  const toX = (idx: number) =>
    points.length <= 1
      ? width / 2
      : padX + (idx / (points.length - 1)) * (width - padX * 2);
  const toY = (val: number) =>
    padTop + ((maxVal - val) / range) * (height - padTop - padBottom);

  const buildPath = (picker: (p: CompoundingPoint) => number) =>
    points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(picker(p)).toFixed(1)}`)
      .join(' ');

  const expectedPath = buildPath((p) => p.expectedEquity);
  const conservativePath = buildPath((p) => p.conservativeEquity);
  const aggressivePath = buildPath((p) => p.aggressiveEquity);

  const expectedArea =
    points.length >= 2
      ? `${expectedPath} L ${toX(points.length - 1).toFixed(1)} ${(height - padBottom).toFixed(
          1
        )} L ${toX(0).toFixed(1)} ${(height - padBottom).toFixed(1)} Z`
      : '';

  const baselineY = toY(startingEquity);
  const activePt = hoverIdx !== null ? points[hoverIdx] : points[points.length - 1];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
        <span className="text-slate-600 dark:text-[#8B90A2]">
          Trade #{activePt?.tradeIndex ?? 0} Projection
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-amber-700 dark:text-amber-300">
            Cons {formatUsd(activePt?.conservativeEquity ?? startingEquity)}
          </span>
          <span className="font-bold text-blue-700 dark:text-[#9EB8FF]">
            Exp {formatUsd(activePt?.expectedEquity ?? startingEquity)}
          </span>
          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
            Aggr {formatUsd(activePt?.aggressiveEquity ?? startingEquity)}
          </span>
        </div>
      </div>

      <div className="w-full overflow-hidden rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0D0F15] p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[200px] w-full select-none"
          role="img"
          aria-label="Compounding equity projection chart"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="compoundExpGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4B7BFF" stopOpacity={isDark ? '0.34' : '0.22'} />
              <stop offset="100%" stopColor="#4B7BFF" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          <line
            x1={padX}
            y1={baselineY}
            x2={width - padX}
            y2={baselineY}
            stroke={isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.18)'}
            strokeDasharray="4 4"
            strokeWidth="1"
          />

          {expectedArea && <path d={expectedArea} fill="url(#compoundExpGrad)" />}

          <path
            d={aggressivePath}
            fill="none"
            stroke={isDark ? '#34D399' : '#059669'}
            strokeWidth="1.5"
            strokeDasharray="4 3"
            opacity="0.85"
          />

          <path
            d={conservativePath}
            fill="none"
            stroke={isDark ? '#FBBF24' : '#D97706'}
            strokeWidth="1.5"
            strokeDasharray="4 3"
            opacity="0.85"
          />

          <path
            d={expectedPath}
            fill="none"
            stroke={isDark ? '#4B7BFF' : '#2563EB'}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {points.map((pt, idx) => {
            const step = Math.max(1, Math.floor(points.length / 25));
            if (idx % step !== 0 && idx !== points.length - 1) return null;
            const cx = toX(idx);
            const cy = toY(pt.expectedEquity);
            return (
              <g key={pt.tradeIndex}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={hoverIdx === idx || idx === points.length - 1 ? 4 : 2}
                  fill={hoverIdx === idx ? (isDark ? '#FFFFFF' : '#0F172A') : '#4B7BFF'}
                  stroke={isDark ? '#0D0F15' : '#F8FAFC'}
                  strokeWidth="1.5"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r="14"
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              </g>
            );
          })}

          <text
            x={padX}
            y={13}
            fill={isDark ? '#7D8294' : '#475569'}
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            Peak ${maxVal.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </text>
          <text
            x={padX}
            y={height - 6}
            fill={isDark ? '#7D8294' : '#475569'}
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            Floor ${minVal.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </text>
          <text
            x={width - padX}
            y={Math.max(14, baselineY - 5)}
            textAnchor="end"
            fill={isDark ? '#8B90A2' : '#475569'}
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            Start ${startingEquity.toLocaleString('en-US', { maximumFractionDigits: 0 })}
          </text>
        </svg>
      </div>
    </div>
  );
}

export function MoneyPlansPage({
  activePlan,
  activePlanId,
  customPlan,
  customPlans = [],
  allPlans: allPlansProp,
  settings,
  stats,
  drawdownHealth,
  selectedSymbol,
  liveSelectedPrice,
  marketMode,
  pairs,
  signals,
  onSelectPlan,
  onUpdateCustomPlan,
  onSaveUserPlan,
  onDuplicatePlan,
  onDeleteUserPlan,
  onUpdateSettings,
  onResetCircuitBreaker,
  onOpenPaperLab,
}: MoneyPlansPageProps) {
  const { isDark } = useTheme();

  const resolvedAllPlans = useMemo<MoneyManagementPlan[]>(() => {
    if (allPlansProp && allPlansProp.length > 0) return allPlansProp;
    return [
      MONEY_MANAGEMENT_PLANS.PLAN_A,
      MONEY_MANAGEMENT_PLANS.PLAN_B,
      MONEY_MANAGEMENT_PLANS.PLAN_C,
      MONEY_MANAGEMENT_PLANS.PLAN_D,
      customPlan,
      ...customPlans,
    ];
  }, [allPlansProp, customPlan, customPlans]);

  // Which plan is currently loaded in the Full-Control Custom Plan Builder
  const [editingPlanId, setEditingPlanId] = useState<MoneyPlanId>(() =>
    !PRESET_IDS.has(activePlanId) || activePlanId === 'PLAN_E' ? activePlanId : 'PLAN_E'
  );
  const [builderExpanded, setBuilderExpanded] = useState<boolean>(
    activePlanId === 'PLAN_E' || !PRESET_IDS.has(activePlanId)
  );
  const [draftPlan, setDraftPlan] = useState<MoneyManagementPlan>(() => {
    const found = resolvedAllPlans.find((p) => p.id === editingPlanId) ?? customPlan;
    return {
      ...found,
      tpTargets: getEffectivePlanTpTargets(found),
      streakRules: found.streakRules ?? { ...DEFAULT_STREAK_RULES },
    };
  });
  const [saveBanner, setSaveBanner] = useState<string | null>(null);

  // Sync draft when user switches editingPlanId
  useEffect(() => {
    const found = resolvedAllPlans.find((p) => p.id === editingPlanId);
    if (found) {
      setDraftPlan({
        ...found,
        tpTargets: getEffectivePlanTpTargets(found),
        streakRules: found.streakRules ?? { ...DEFAULT_STREAK_RULES },
      });
    }
  }, [editingPlanId, resolvedAllPlans]);

  // Position Sizing Calculator State
  const [calcDirection, setCalcDirection] = useState<TradeDirection>('LONG');
  const [calcEquity, setCalcEquity] = useState<number>(Math.round(stats.equityUsd));
  const [calcRiskPct, setCalcRiskPct] = useState<number>(drawdownHealth.effectiveRiskPct);
  const [calcLeverage, setCalcLeverage] = useState<number>(
    marketMode === 'spot' ? 1 : Math.min(activePlan.maxLeverageCap, 10)
  );
  const [calcMarginMode, setCalcMarginMode] = useState<MarginMode>(activePlan.preferredMarginMode);
  const [calcEntry, setCalcEntry] = useState<string>('');
  const [calcSl, setCalcSl] = useState<string>('');
  const [calcTp1, setCalcTp1] = useState<string>('');
  const [calcTp2, setCalcTp2] = useState<string>('');
  const [calcTp3, setCalcTp3] = useState<string>('');

  // Compounding Simulator State
  const [simTrades, setSimTrades] = useState<30 | 60 | 100>(60);
  const [useLiveStats, setUseLiveStats] = useState<boolean>(false);
  const [simWinRate, setSimWinRate] = useState<number>(56);
  const [simAvgRR, setSimAvgRR] = useState<number>(2.1);
  const [simRiskPct, setSimRiskPct] = useState<number>(activePlan.riskPerTradePct);
  const [simCompounding, setSimCompounding] = useState<boolean>(activePlan.compoundingEnabled);

  useEffect(() => {
    setCalcEquity(Math.round(stats.equityUsd));
  }, [stats.equityUsd]);

  useEffect(() => {
    setCalcRiskPct(drawdownHealth.effectiveRiskPct);
    setCalcMarginMode(marketMode === 'spot' ? 'ISOLATED' : activePlan.preferredMarginMode);
    if (marketMode === 'spot') {
      setCalcDirection('LONG');
      setCalcLeverage(1);
    }
    setSimRiskPct(activePlan.riskPerTradePct);
    setSimCompounding(activePlan.compoundingEnabled);
  }, [activePlan, activePlanId, drawdownHealth.effectiveRiskPct, marketMode]);

  // Seed calculator prices from selected symbol live price
  useEffect(() => {
    const px =
      liveSelectedPrice > 0
        ? liveSelectedPrice
        : pairs.find((p) => p.symbol === selectedSymbol)?.price ?? 0;
    if (px <= 0) return;
    const digits = px >= 1000 ? 2 : px >= 1 ? 4 : 6;
    setCalcEntry(px.toFixed(digits));
    if (calcDirection === 'LONG') {
      setCalcSl((px * 0.985).toFixed(digits));
      setCalcTp1((px * 1.018).toFixed(digits));
      setCalcTp2((px * 1.032).toFixed(digits));
      setCalcTp3((px * 1.05).toFixed(digits));
    } else {
      setCalcSl((px * 1.015).toFixed(digits));
      setCalcTp1((px * 0.982).toFixed(digits));
      setCalcTp2((px * 0.968).toFixed(digits));
      setCalcTp3((px * 0.95).toFixed(digits));
    }
  }, [selectedSymbol, liveSelectedPrice > 0, calcDirection]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadSignalIntoCalculator = (sig: FullTradeSignal) => {
    const digits = sig.entryPrice >= 1000 ? 2 : sig.entryPrice >= 1 ? 4 : 6;
    setCalcDirection(marketMode === 'spot' ? 'LONG' : sig.direction);
    setCalcEntry(sig.entryPrice.toFixed(digits));
    setCalcSl(sig.stopLoss.toFixed(digits));
    setCalcTp1(sig.tp1.toFixed(digits));
    setCalcTp2(sig.tp2.toFixed(digits));
    setCalcTp3(sig.tp3.toFixed(digits));
    setCalcLeverage(marketMode === 'spot' ? 1 : sig.recommendedLeverage);
    setCalcMarginMode(marketMode === 'spot' ? 'ISOLATED' : sig.recommendedMarginMode);
  };

  const sizingCalc = useMemo(() => {
    const entryVal = Number(calcEntry) || 0;
    const fallbackTp1 = calcDirection === 'LONG' ? entryVal * 1.015 : entryVal * 0.985;
    const fallbackTp2 = calcDirection === 'LONG' ? entryVal * 1.03 : entryVal * 0.97;
    const fallbackTp3 = calcDirection === 'LONG' ? entryVal * 1.05 : entryVal * 0.95;
    return calculateSmartPositionSizing({
      accountEquityUsd: Math.max(100, calcEquity),
      riskPct: Math.max(0.1, calcRiskPct),
      entryPrice: entryVal,
      stopLoss: Number(calcSl) || 0,
      tp1: Number(calcTp1) || fallbackTp1,
      tp2: Number(calcTp2) || fallbackTp2,
      tp3: Number(calcTp3) || fallbackTp3,
      direction: calcDirection,
      leverage: marketMode === 'spot' ? 1 : Math.max(1, Math.min(125, calcLeverage)),
      marginMode: marketMode === 'spot' ? 'ISOLATED' : calcMarginMode,
      marketMode,
      tpSplits: activePlan.tpSplits,
    });
  }, [
    calcEquity,
    calcRiskPct,
    calcEntry,
    calcSl,
    calcTp1,
    calcTp2,
    calcTp3,
    calcDirection,
    calcLeverage,
    calcMarginMode,
    marketMode,
    activePlan.tpSplits,
  ]);

  const effectiveSimWinRate =
    useLiveStats && stats.wins + stats.losses >= 3 ? stats.winRatePct : simWinRate;
  const effectiveSimRR =
    useLiveStats && stats.closedCount >= 3 && stats.avgAchievedRR > 0.2
      ? stats.avgAchievedRR
      : simAvgRR;

  const compoundingResult = useMemo(() => {
    return simulateCompoundingProjection({
      startingCapitalUsd: Math.max(100, stats.equityUsd),
      numTrades: simTrades,
      winRatePct: effectiveSimWinRate,
      avgRewardToRisk: effectiveSimRR,
      riskPerTradePct: simRiskPct,
      compounding: simCompounding,
    });
  }, [stats.equityUsd, simTrades, effectiveSimWinRate, effectiveSimRR, simRiskPct, simCompounding]);

  const slVsLiqBarPct = useMemo(() => {
    if (sizingCalc.slDistancePct <= 0 || sizingCalc.liqDistancePct <= 0) return 20;
    const ratio = (sizingCalc.slDistancePct / sizingCalc.liqDistancePct) * 100;
    return Math.max(6, Math.min(100, ratio));
  }, [sizingCalc.slDistancePct, sizingCalc.liqDistancePct]);

  const selectedBase = stripUsdt(selectedSymbol);

  const draftTargets = useMemo(() => getEffectivePlanTpTargets(draftPlan), [draftPlan]);
  const tpValidation = useMemo(() => validateTpTargetsTotal(draftTargets), [draftTargets]);
  const flowPreviewSteps = useMemo(() => buildAutomationFlowPreview(draftTargets), [draftTargets]);

  const commitDraftPlan = (nextDraft: MoneyManagementPlan, activate = false) => {
    setDraftPlan(nextDraft);
    const validTargets = validateTpTargetsTotal(getEffectivePlanTpTargets(nextDraft));
    const normalizedTargets = validTargets.valid
      ? getEffectivePlanTpTargets(nextDraft)
      : activate
        ? autoBalanceTpTargets(getEffectivePlanTpTargets(nextDraft))
        : getEffectivePlanTpTargets(nextDraft);

    const s1 = normalizedTargets[0]?.closePct ?? 100;
    const s2 = normalizedTargets[1]?.closePct ?? 0;
    const s3 = Math.max(0, 100 - s1 - s2);
    const finalized: MoneyManagementPlan = {
      ...nextDraft,
      tpTargets: normalizedTargets,
      tpSplits: [s1, s2, s3],
      autoBreakevenOnTp1: normalizedTargets[0]?.slAction !== 'KEEP_CURRENT_SL',
      compoundingEnabled: (nextDraft.riskSizingMode ?? 'COMPOUNDING_PCT') === 'COMPOUNDING_PCT',
    };

    if (finalized.id === 'PLAN_E') {
      if (validTargets.valid || activate) {
        onUpdateCustomPlan(finalized);
        if (activate) onSelectPlan('PLAN_E');
      }
    } else if (onSaveUserPlan && (validTargets.valid || activate)) {
      onSaveUserPlan(finalized, activate);
    }
  };

  const handlePatchDraft = (patch: Partial<MoneyManagementPlan>) => {
    const merged: MoneyManagementPlan = { ...draftPlan, ...patch };
    commitDraftPlan(merged, false);
  };

  const handlePatchStreak = (patch: Partial<StreakAutomationRules>) => {
    const current = draftPlan.streakRules ?? { ...DEFAULT_STREAK_RULES };
    handlePatchDraft({ streakRules: { ...current, ...patch } });
  };

  const handleUpdateTpRow = (idx: number, patch: Partial<MoneyPlanTpTarget>) => {
    const nextTargets = draftTargets.map((t, i) => (i === idx ? { ...t, ...patch } : t));
    setDraftPlan((prev) => ({ ...prev, tpTargets: nextTargets }));
    if (validateTpTargetsTotal(nextTargets).valid) {
      commitDraftPlan({ ...draftPlan, tpTargets: nextTargets }, false);
    }
  };

  const handleAddTpLevel = () => {
    if (draftTargets.length >= 5) return;
    const nextLevel = (draftTargets.length + 1) as 1 | 2 | 3 | 4 | 5;
    const prevLast = draftTargets[draftTargets.length - 1];
    const nextTriggerVal =
      (prevLast?.triggerMode ?? 'RR_MULTIPLE') === 'RR_MULTIPLE'
        ? Number(((prevLast?.triggerValue ?? 2) + 1.2).toFixed(1))
        : Number(((prevLast?.triggerValue ?? 2) + 1.5).toFixed(2));
    const appended: MoneyPlanTpTarget[] = autoBalanceTpTargets([
      ...draftTargets,
      {
        level: nextLevel,
        triggerMode: prevLast?.triggerMode ?? 'RR_MULTIPLE',
        triggerValue: nextTriggerVal,
        closePct: 15,
        slAction: nextLevel >= 3 ? 'ACTIVATE_TRAILING_STOP' : 'MOVE_TO_PREV_TP',
        slBufferPct: 0.15,
        trailingCallbackPct: 0.6,
      },
    ]);
    commitDraftPlan({ ...draftPlan, tpTargets: appended }, false);
  };

  const handleRemoveTpLevel = (idx: number) => {
    if (draftTargets.length <= 1) return;
    const filtered = draftTargets
      .filter((_, i) => i !== idx)
      .map((t, i) => ({ ...t, level: (i + 1) as 1 | 2 | 3 | 4 | 5 }));
    const rebalanced = autoBalanceTpTargets(filtered);
    commitDraftPlan({ ...draftPlan, tpTargets: rebalanced }, false);
  };

  const handleAutoBalanceTp = () => {
    const balanced = autoBalanceTpTargets(draftTargets);
    commitDraftPlan({ ...draftPlan, tpTargets: balanced }, false);
  };

  const handleCreateNewPlan = () => {
    const count = customPlans.length + 1;
    const fresh = createCustomMoneyPlan({
      code: `Custom ${count}`,
      name: `Automated Plan #${count}`,
      badge: 'USER PLAN',
    });
    if (onSaveUserPlan) {
      const saved = onSaveUserPlan(fresh, true);
      setEditingPlanId(saved.id);
      setDraftPlan(saved);
    } else {
      setEditingPlanId('PLAN_E');
    }
    setBuilderExpanded(true);
    setSaveBanner('Created new custom Money Management Plan.');
    setTimeout(() => setSaveBanner(null), 3000);
  };

  const handleDuplicate = (planId: MoneyPlanId) => {
    if (onDuplicatePlan) {
      const copy = onDuplicatePlan(planId);
      if (copy) {
        setEditingPlanId(copy.id);
        setDraftPlan(copy);
        setBuilderExpanded(true);
        setSaveBanner(`Duplicated into "${copy.name}".`);
        setTimeout(() => setSaveBanner(null), 3000);
      }
    }
  };

  const handleSaveAndActivateDraft = () => {
    commitDraftPlan(draftPlan, true);
    setSaveBanner(`Saved & activated "${draftPlan.name}" across Paper Lab.`);
    setTimeout(() => setSaveBanner(null), 3200);
  };

  const streakRules = draftPlan.streakRules ?? DEFAULT_STREAK_RULES;
  const sizingMode: RiskSizingMode = draftPlan.riskSizingMode ?? 'COMPOUNDING_PCT';

  return (
    <section
      aria-label="Money Management Plans and Automated Risk Hub"
      className="space-y-5"
      data-testid="money-plans-page"
    >
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[19px] sm:text-[22px] font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
              <Wallet className="h-5 w-5 text-[#4B7BFF]" />
              <span>Automated Money Management</span>
            </h2>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/35 bg-blue-500/12 dark:bg-[#4B7BFF]/18 px-2.5 py-0.5 font-mono text-[10.5px] font-bold text-blue-700 dark:text-[#B3C8FF]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#4B7BFF]" />
              {activePlan.code} ACTIVE · {activePlan.name}
            </span>
            <span
              data-testid="money-plans-wallet-badge"
              className={`inline-flex items-center rounded-lg border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                marketMode === 'spot'
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-purple-500/35 bg-purple-500/12 text-purple-700 dark:text-[#E0A3FF]'
              }`}
            >
              {marketMode === 'spot' ? 'SPOT PAPER WALLET (1x)' : 'USD-M FUTURES WALLET'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-[#7D8294]">
            {marketMode === 'spot'
              ? 'Automated 1–5 TP partial profit banking, dynamic stop-loss progression, circuit breakers, and 1x Spot sizing'
              : 'Automated 1–5 TP partial profit banking, dynamic stop-loss progression, streak guardrails, and Futures liquidation safety'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCreateNewPlan}
            data-testid="create-custom-money-plan-btn"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#4B7BFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#3B6BEF] shadow-sm transition-colors whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create Custom Plan</span>
          </button>
          <button
            type="button"
            onClick={onOpenPaperLab}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-blue-500/35 bg-blue-500/10 dark:bg-[#4B7BFF]/15 px-3.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-[#A4BFFF] hover:bg-blue-500/20 transition-colors whitespace-nowrap"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            <span>Open Paper Lab</span>
          </button>
        </div>
      </div>

      {saveBanner && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            {saveBanner}
          </span>
        </div>
      )}

      {/* Live Risk Health Monitor & Circuit Breakers */}
      <div
        className="grid grid-cols-1 md:grid-cols-3 gap-3.5"
        data-testid="risk-health-monitor"
      >
        {/* Daily Drawdown Gauge */}
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
              Daily Loss Circuit Breaker
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.circuitBreakerEnabled}
              onClick={() =>
                onUpdateSettings({ circuitBreakerEnabled: !settings.circuitBreakerEnabled })
              }
              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                settings.circuitBreakerEnabled
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-300 dark:border-white/[0.1] bg-slate-100 dark:bg-white/[0.04] text-slate-600 dark:text-[#8B90A2]'
              }`}
            >
              {settings.circuitBreakerEnabled ? 'GUARD ON' : 'GUARD OFF'}
            </button>
          </div>
          <div className="flex items-baseline justify-between font-mono tabular-nums">
            <span
              className={`text-lg font-extrabold ${
                drawdownHealth.dailyLimitBreached
                  ? 'text-rose-600 dark:text-rose-400'
                  : drawdownHealth.dailyUtilizationPct >= 65
                    ? 'text-amber-600 dark:text-amber-300'
                    : 'text-slate-900 dark:text-white'
              }`}
            >
              -{drawdownHealth.dailyDrawdownPct.toFixed(2)}%
            </span>
            <span className="text-xs text-slate-500 dark:text-[#7D8294]">
              Limit -{drawdownHealth.dailyLimitPct.toFixed(1)}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#1C1F2B] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                drawdownHealth.dailyLimitBreached
                  ? 'bg-rose-500'
                  : drawdownHealth.dailyUtilizationPct >= 65
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.min(100, drawdownHealth.dailyUtilizationPct)}%` }}
            />
          </div>
          {settings.circuitBreakerTripped && (
            <button
              type="button"
              onClick={onResetCircuitBreaker}
              className="w-full rounded-lg bg-rose-500/15 dark:bg-rose-500/25 border border-rose-500/45 py-1.5 text-[11px] font-bold text-rose-700 dark:text-rose-200 hover:bg-rose-500/25"
            >
              {settings.circuitBreakerReason ?? 'Circuit Breaker Tripped'} · Click to Unlock
            </button>
          )}
        </div>

        {/* Overall Drawdown Gauge */}
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
              Overall Account Drawdown
            </span>
            <span className="font-mono text-[10px] font-semibold text-slate-500 dark:text-[#8B90A2]">
              Max -{drawdownHealth.overallLimitPct.toFixed(1)}%
            </span>
          </div>
          <div className="flex items-baseline justify-between font-mono tabular-nums">
            <span
              className={`text-lg font-extrabold ${
                drawdownHealth.overallLimitBreached
                  ? 'text-rose-600 dark:text-rose-400'
                  : drawdownHealth.overallUtilizationPct >= 65
                    ? 'text-amber-600 dark:text-amber-300'
                    : 'text-slate-900 dark:text-white'
              }`}
            >
              -{drawdownHealth.overallDrawdownPct.toFixed(2)}%
            </span>
            <span className="text-xs text-slate-500 dark:text-[#7D8294]">
              {drawdownHealth.overallUtilizationPct.toFixed(0)}% used
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#1C1F2B] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                drawdownHealth.overallLimitBreached
                  ? 'bg-rose-500'
                  : drawdownHealth.overallUtilizationPct >= 65
                    ? 'bg-amber-500'
                    : 'bg-[#4B7BFF]'
              }`}
              style={{ width: `${Math.min(100, drawdownHealth.overallUtilizationPct)}%` }}
            />
          </div>
          <div className="font-mono text-[10.5px] text-slate-600 dark:text-[#7D8294] tabular-nums">
            Equity {formatUsd(stats.equityUsd)} · Start {formatUsd(settings.startingBalance)}
          </div>
        </div>

        {/* Daily / Weekly Profit Goal & Streak Guardrail */}
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
              Profit Target &amp; Streak Engine
            </span>
            <span className="font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {settings.dailyProfitAutoPauseEnabled
                ? `Daily Lock +${(drawdownHealth.dailyProfitTargetPct ?? 6).toFixed(1)}%`
                : `Weekly +${drawdownHealth.weeklyTargetPct.toFixed(1)}%`}
            </span>
          </div>
          <div className="flex items-baseline justify-between font-mono tabular-nums">
            <span
              className={`text-lg font-extrabold ${
                drawdownHealth.weeklyPnlPct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {drawdownHealth.weeklyPnlPct >= 0 ? '+' : ''}
              {drawdownHealth.weeklyPnlPct.toFixed(2)}%
            </span>
            <span className="text-xs font-semibold text-blue-700 dark:text-[#9EB8FF]">
              {settings.sizingMode === 'fixed_risk_usd'
                ? `$${(settings.fixedRiskUsd ?? 100).toFixed(0)} / trade`
                : `Risk ${drawdownHealth.effectiveRiskPct.toFixed(2)}% / trade`}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#1C1F2B] overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.min(100, drawdownHealth.weeklyProgressPct)}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-600 dark:text-[#8B90A2] truncate">
            <span className="truncate">
              {drawdownHealth.antiMartingaleNote ??
                `Streak: ${stats.currentWinStreak}W / ${stats.currentLossStreak}L · Cap ${activePlan.maxLeverageCap}x`}
            </span>
            {drawdownHealth.dailyProfitTargetReached && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-bold shrink-0">
                <PauseCircle className="h-3 w-3" /> Target Locked
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Institutional Presets + User Custom Money Plans Library */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#4B7BFF]" />
            <span>Money Management Library ({resolvedAllPlans.length} Plans)</span>
          </h3>
          <button
            type="button"
            onClick={() => setBuilderExpanded((v) => !v)}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-[#CBD0DF] hover:bg-slate-100 dark:hover:bg-white/[0.09] transition-colors"
          >
            <Sliders className="h-3.5 w-3.5 text-[#C65BF7]" />
            <span>
              {builderExpanded ? 'Hide Automation Rule Builder' : 'Open Automation Rule Builder'}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5" data-testid="money-plans-grid">
          {resolvedAllPlans.map((plan) => {
            const isActive = activePlanId === plan.id;
            const isEditable = plan.id === 'PLAN_E' || Boolean(plan.isCustom) || !PRESET_IDS.has(plan.id);
            const isDeletable = !PRESET_IDS.has(plan.id);
            const planTargets = getEffectivePlanTpTargets(plan);
            const planFlow = buildAutomationFlowPreview(planTargets);

            return (
              <div
                key={plan.id}
                data-testid={`money-plan-card-${plan.id}`}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-all ${
                  isActive
                    ? 'border-[#4B7BFF] bg-blue-50/70 dark:bg-gradient-to-br dark:from-[#4B7BFF]/18 dark:via-[#151825] dark:to-[#12141C] shadow-sm'
                    : 'glass-surface border-slate-200 dark:border-white/[0.06] hover:border-slate-300 dark:hover:border-white/[0.14]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-blue-500/15 dark:bg-[#4B7BFF]/20 px-2 py-0.5 font-mono text-[10.5px] font-bold text-blue-700 dark:text-[#A5BFFF]">
                          {plan.code}
                        </span>
                        <span className="rounded-md border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-[#C8CDDC]">
                          {plan.badge}
                        </span>
                        <span className="rounded-md border border-purple-500/25 bg-purple-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-700 dark:text-[#E0A3FF]">
                          {planTargets.length} TP {planTargets.length === 1 ? 'LEVEL' : 'LEVELS'}
                        </span>
                      </div>
                      <h4 className="mt-1.5 text-[15px] font-bold text-slate-900 dark:text-white">
                        {plan.name}
                      </h4>
                    </div>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 dark:bg-emerald-500/20 border border-emerald-500/35 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                        <CheckCircle2 className="h-3 w-3" />
                        ACTIVE
                      </span>
                    )}
                  </div>

                  <p className="text-xs leading-relaxed text-slate-600 dark:text-[#969CB0]">
                    {plan.subtitle}
                  </p>
                </div>

                {/* Key Plan Parameters Strip */}
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#101219] p-2.5 font-mono text-[11px] tabular-nums">
                  <div>
                    <span className="block font-sans text-[9.5px] text-slate-500 dark:text-[#7D8294]">
                      Risk / Trade
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {plan.riskSizingMode === 'FIXED_USD'
                        ? `$${(plan.fixedRiskUsd ?? 100).toFixed(0)} Fixed`
                        : plan.antiMartingaleEnabled
                          ? `${plan.minRiskPct}%–${plan.maxRiskPct}%`
                          : `${plan.riskPerTradePct}% Eq`}
                    </span>
                  </div>
                  <div>
                    <span className="block font-sans text-[9.5px] text-slate-500 dark:text-[#7D8294]">
                      {marketMode === 'spot' ? 'Spot / Fut Cap' : 'Max Lev / Mode'}
                    </span>
                    <span className="font-bold text-blue-700 dark:text-[#9EB8FF]">
                      {marketMode === 'spot'
                        ? `1x Cash (Fut ${plan.maxLeverageCap}x)`
                        : `${plan.maxLeverageCap}x · ${plan.preferredMarginMode === 'ISOLATED' ? 'ISO' : 'CROSS'}`}
                    </span>
                  </div>
                  <div>
                    <span className="block font-sans text-[9.5px] text-slate-500 dark:text-[#7D8294]">
                      Daily / Total Cap
                    </span>
                    <span className="font-bold text-amber-700 dark:text-amber-300">
                      -{plan.dailyLossLimitPct}% / -{plan.overallDrawdownLimitPct}%
                    </span>
                  </div>
                </div>

                {/* Compact TP Automation Preview */}
                <div className="rounded-lg border border-slate-200/80 dark:border-white/[0.05] bg-slate-100/70 dark:bg-white/[0.02] px-2.5 py-1.5 font-mono text-[10px] text-slate-600 dark:text-[#9CA2B4] truncate">
                  {planFlow.join(' → ')}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isEditable && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPlanId(plan.id);
                          setBuilderExpanded(true);
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#CBD0DF] hover:bg-slate-100 dark:hover:bg-white/[0.1]"
                      >
                        <Edit3 className="h-3 w-3 text-[#C65BF7]" />
                        <span>Edit Rules</span>
                      </button>
                    )}
                    {onDuplicatePlan && (
                      <button
                        type="button"
                        onClick={() => handleDuplicate(plan.id)}
                        title="Duplicate plan as editable custom plan"
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-white/[0.04] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-[#CBD0DF] hover:bg-slate-100 dark:hover:bg-white/[0.1]"
                      >
                        <Copy className="h-3 w-3" />
                        <span>Duplicate</span>
                      </button>
                    )}
                    {isDeletable && onDeleteUserPlan && (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteUserPlan(plan.id);
                          if (editingPlanId === plan.id) setEditingPlanId('PLAN_E');
                        }}
                        title="Delete custom plan"
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onSelectPlan(plan.id);
                      if (isEditable) {
                        setEditingPlanId(plan.id);
                      }
                    }}
                    className={`min-h-[34px] rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      isActive
                        ? 'bg-emerald-500/15 dark:bg-emerald-500/20 border border-emerald-500/35 text-emerald-800 dark:text-emerald-200'
                        : 'bg-[#4B7BFF] text-white hover:bg-[#3B6BEF] shadow-sm'
                    }`}
                  >
                    {isActive ? 'Synced to Paper Lab' : `Activate ${plan.code}`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Full-Control Automated Trade & Risk Management Builder */}
      {builderExpanded && (
        <div
          data-testid="custom-plan-builder"
          className="glass-surface rounded-2xl border border-purple-500/35 dark:border-[#C65BF7]/35 p-4 sm:p-5 space-y-5"
        >
          {/* Builder Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/[0.06] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-[#C65BF7]" />
                  <span>Automated Trade &amp; Risk Rule Builder</span>
                </h3>
                <select
                  aria-label="Select custom plan to edit"
                  value={editingPlanId}
                  onChange={(e) => setEditingPlanId(e.target.value)}
                  className="h-8 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#14161E] px-2.5 text-xs font-bold text-slate-800 dark:text-white"
                >
                  <option value="PLAN_E">Plan E — {customPlan.name}</option>
                  {customPlans.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.code} — {cp.name}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-0.5 text-[11.5px] text-slate-600 dark:text-[#848899]">
                Configure 1–5 partial Take Profits, automated Stop-Loss shifts on each TP hit, compounding vs. fixed-$ sizing, and streak guardrails.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCreateNewPlan}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Blank Plan</span>
              </button>
              <button
                type="button"
                onClick={handleSaveAndActivateDraft}
                data-testid="save-activate-custom-plan-btn"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#C65BF7] px-3.5 py-1 text-xs font-bold text-white hover:bg-[#B44AE6] shadow-sm"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {activePlanId === draftPlan.id ? 'Save Rules' : `Save & Activate ${draftPlan.code}`}
                </span>
              </button>
            </div>
          </div>

          {/* Section 1: Plan Identity + Capital & Sizing Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Plan Name
              </span>
              <input
                type="text"
                value={draftPlan.name}
                onChange={(e) => handlePatchDraft({ name: e.target.value })}
                placeholder="e.g. Scalp 4-Step Trail"
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Account Capital (USDT)
              </span>
              <input
                type="number"
                min={100}
                max={1000000}
                step={500}
                value={settings.startingBalance}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 100) onUpdateSettings({ startingBalance: v });
                }}
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>

            {/* Risk Sizing Mode Toggle */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Position Risk Sizing Mode
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#14161E] p-1">
                <button
                  type="button"
                  onClick={() => handlePatchDraft({ riskSizingMode: 'COMPOUNDING_PCT' })}
                  className={`min-h-[30px] rounded-lg px-2 text-[11px] font-bold transition-colors ${
                    sizingMode === 'COMPOUNDING_PCT'
                      ? 'bg-[#4B7BFF] text-white'
                      : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  % Equity (Compound)
                </button>
                <button
                  type="button"
                  onClick={() => handlePatchDraft({ riskSizingMode: 'FIXED_USD' })}
                  className={`min-h-[30px] rounded-lg px-2 text-[11px] font-bold transition-colors ${
                    sizingMode === 'FIXED_USD'
                      ? 'bg-[#4B7BFF] text-white'
                      : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Fixed Dollar ($)
                </button>
              </div>
            </div>

            {sizingMode === 'COMPOUNDING_PCT' ? (
              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                  Risk per Trade ({draftPlan.riskPerTradePct.toFixed(2)}% Equity)
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0.25}
                    max={5}
                    step={0.25}
                    value={draftPlan.riskPerTradePct}
                    onChange={(e) =>
                      handlePatchDraft({ riskPerTradePct: Number(e.target.value) })
                    }
                    className="w-full accent-[#C65BF7]"
                  />
                  <input
                    type="number"
                    min={0.1}
                    max={10}
                    step={0.25}
                    value={draftPlan.riskPerTradePct}
                    onChange={(e) =>
                      handlePatchDraft({
                        riskPerTradePct: Math.max(0.1, Math.min(10, Number(e.target.value) || 1)),
                      })
                    }
                    className="h-10 w-20 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-2 text-center font-mono text-xs font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </label>
            ) : (
              <label className="block space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                  Fixed Dollar Risk per Trade ($)
                </span>
                <input
                  type="number"
                  min={5}
                  max={50000}
                  step={10}
                  value={draftPlan.fixedRiskUsd ?? 150}
                  onChange={(e) =>
                    handlePatchDraft({
                      fixedRiskUsd: Math.max(5, Number(e.target.value) || 50),
                    })
                  }
                  className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-bold text-slate-900 dark:text-white"
                />
              </label>
            )}

            {/* Leverage & Margin Mode (Futures) vs Spot Lock */}
            {marketMode === 'futures' ? (
              <>
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                    Max Leverage Cap ({draftPlan.maxLeverageCap}x)
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={125}
                    step={1}
                    value={draftPlan.maxLeverageCap}
                    onChange={(e) =>
                      handlePatchDraft({ maxLeverageCap: Number(e.target.value) })
                    }
                    className="w-full accent-[#4B7BFF] mt-2"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                    Preferred Margin Mode
                  </span>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#14161E] p-1">
                    {(['ISOLATED', 'CROSS'] as MarginMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => handlePatchDraft({ preferredMarginMode: m })}
                        className={`min-h-[30px] rounded-lg text-[11px] font-semibold ${
                          draftPlan.preferredMarginMode === m
                            ? 'bg-[#4B7BFF] text-white'
                            : 'text-slate-600 dark:text-[#848899] hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="sm:col-span-2 flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-emerald-800 dark:text-emerald-200">
                  Spot Wallet Execution Rules Locked
                </span>
                <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  1x Cash · No Shorting · No Liquidation
                </span>
              </div>
            )}

            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Max Concurrent Trades
              </span>
              <input
                type="number"
                min={1}
                max={25}
                value={draftPlan.maxConcurrentTrades}
                onChange={(e) =>
                  handlePatchDraft({
                    maxConcurrentTrades: Math.max(1, Math.min(25, Number(e.target.value) || 1)),
                  })
                }
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Daily Max Loss Breaker (%)
              </span>
              <input
                type="number"
                min={0.5}
                max={30}
                step={0.5}
                value={draftPlan.dailyLossLimitPct}
                onChange={(e) =>
                  handlePatchDraft({
                    dailyLossLimitPct: Math.max(0.5, Number(e.target.value) || 4),
                  })
                }
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Max Overall Drawdown Lock (%)
              </span>
              <input
                type="number"
                min={1}
                max={50}
                step={0.5}
                value={draftPlan.overallDrawdownLimitPct}
                onChange={(e) =>
                  handlePatchDraft({
                    overallDrawdownLimitPct: Math.max(1, Number(e.target.value) || 10),
                  })
                }
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>

            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                  Daily Profit Target Auto-Pause (%)
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <input
                    type="checkbox"
                    checked={Boolean(draftPlan.dailyProfitAutoPauseEnabled)}
                    onChange={(e) =>
                      handlePatchDraft({ dailyProfitAutoPauseEnabled: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-emerald-500"
                  />
                  <span>Auto-Pause New Entries on Target Hit</span>
                </label>
              </div>
              <input
                type="number"
                min={0.5}
                max={50}
                step={0.5}
                value={draftPlan.dailyProfitTargetPct ?? 6}
                onChange={(e) =>
                  handlePatchDraft({
                    dailyProfitTargetPct: Math.max(0.5, Number(e.target.value) || 5),
                  })
                }
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-[#A6ACBE]">
                Weekly Profit Goal (%)
              </span>
              <input
                type="number"
                min={1}
                max={100}
                step={0.5}
                value={draftPlan.weeklyProfitTargetPct}
                onChange={(e) =>
                  handlePatchDraft({
                    weeklyProfitTargetPct: Math.max(1, Number(e.target.value) || 8),
                  })
                }
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-3 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>
          </div>

          {/* Section 2: Streak Automation Rules */}
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50/80 dark:bg-[#10121A] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-500" />
                <span>Automated Win / Loss Streak Risk Scaling</span>
              </h4>
              <span className="font-mono text-[10.5px] text-slate-500 dark:text-[#848899]">
                Protects drawdown on cold streaks · Capped boost on hot streaks
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Loss Streak Rule */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#14161E] p-3 space-y-2">
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-800 dark:text-white">
                  <input
                    type="checkbox"
                    checked={streakRules.reduceAfterLossesEnabled}
                    onChange={(e) =>
                      handlePatchStreak({ reduceAfterLossesEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-rose-500"
                  />
                  <span>Auto-Cut Risk After Consecutive Losses</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] text-slate-600 dark:text-[#9CA2B4]">
                      Loss Streak Trigger (N)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      disabled={!streakRules.reduceAfterLossesEnabled}
                      value={streakRules.lossStreakTrigger}
                      onChange={(e) =>
                        handlePatchStreak({
                          lossStreakTrigger: Math.max(1, Math.min(10, Number(e.target.value) || 2)),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-white disabled:opacity-50"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] text-slate-600 dark:text-[#9CA2B4]">
                      Cut Risk By (%)
                    </span>
                    <input
                      type="number"
                      min={10}
                      max={85}
                      step={5}
                      disabled={!streakRules.reduceAfterLossesEnabled}
                      value={streakRules.lossRiskCutPct}
                      onChange={(e) =>
                        handlePatchStreak({
                          lossRiskCutPct: Math.max(10, Math.min(85, Number(e.target.value) || 40)),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2.5 font-mono text-xs font-semibold text-rose-600 dark:text-rose-300 disabled:opacity-50"
                    />
                  </label>
                </div>
              </div>

              {/* Win Streak Rule */}
              <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#14161E] p-3 space-y-2">
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-800 dark:text-white">
                  <input
                    type="checkbox"
                    checked={streakRules.boostAfterWinsEnabled}
                    onChange={(e) =>
                      handlePatchStreak({ boostAfterWinsEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-emerald-500"
                  />
                  <span>Capped Risk Boost After Consecutive Wins</span>
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[10.5px] text-slate-600 dark:text-[#9CA2B4]">
                      Win Streak (N)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      disabled={!streakRules.boostAfterWinsEnabled}
                      value={streakRules.winStreakTrigger}
                      onChange={(e) =>
                        handlePatchStreak({
                          winStreakTrigger: Math.max(1, Math.min(10, Number(e.target.value) || 3)),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2 font-mono text-xs font-semibold text-slate-900 dark:text-white disabled:opacity-50"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] text-slate-600 dark:text-[#9CA2B4]">
                      Boost (%)
                    </span>
                    <input
                      type="number"
                      min={5}
                      max={100}
                      step={5}
                      disabled={!streakRules.boostAfterWinsEnabled}
                      value={streakRules.winRiskBoostPct}
                      onChange={(e) =>
                        handlePatchStreak({
                          winRiskBoostPct: Math.max(5, Math.min(100, Number(e.target.value) || 25)),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2 font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-300 disabled:opacity-50"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10.5px] text-slate-600 dark:text-[#9CA2B4]">
                      Max Risk Cap %
                    </span>
                    <input
                      type="number"
                      min={0.5}
                      max={10}
                      step={0.25}
                      disabled={!streakRules.boostAfterWinsEnabled}
                      value={streakRules.maxRiskCapPct}
                      onChange={(e) =>
                        handlePatchStreak({
                          maxRiskCapPct: Math.max(0.5, Math.min(10, Number(e.target.value) || 2.5)),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2 font-mono text-xs font-semibold text-blue-600 dark:text-[#9EB8FF] disabled:opacity-50"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Dynamic 1–5 Take Profit & Stop-Loss Automation Chain Builder */}
          <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-50/90 dark:bg-[#0E1017] p-3.5 sm:p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[#4B7BFF]" />
                  <span>Multi-Target Take Profit (TP1 – TP5) &amp; Automated Stop-Loss Chain</span>
                </h4>
                <p className="text-[11px] text-slate-600 dark:text-[#848899]">
                  Define 1 to 5 Take Profit milestones, partial close %, and exact Stop-Loss automation when each TP fills.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="tp-allocation-validator"
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold tabular-nums ${
                    tpValidation.valid
                      ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/45 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {tpValidation.valid ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  Total: {tpValidation.totalPct}% {tpValidation.valid ? '✓' : '(Must = 100%)'}
                </span>

                <button
                  type="button"
                  onClick={handleAutoBalanceTp}
                  data-testid="auto-balance-tp-btn"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-blue-500/35 bg-blue-500/12 px-2.5 py-1 text-[11px] font-bold text-blue-700 dark:text-[#A5BFFF] hover:bg-blue-500/20"
                >
                  <Scale className="h-3.5 w-3.5" />
                  <span>Auto-Balance to 100%</span>
                </button>

                <button
                  type="button"
                  disabled={draftTargets.length >= 5}
                  onClick={handleAddTpLevel}
                  data-testid="add-tp-level-btn"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#4B7BFF] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#3B6BEF] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add TP{Math.min(5, draftTargets.length + 1)}</span>
                </button>
              </div>
            </div>

            {/* TP Rows */}
            <div className="space-y-2.5" data-testid="tp-chain-rows">
              {draftTargets.map((tp, idx) => (
                <div
                  key={tp.level}
                  data-testid={`tp-row-${tp.level}`}
                  className="grid grid-cols-1 sm:grid-cols-12 items-end gap-2.5 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-white dark:bg-[#14161E] p-3"
                >
                  {/* Level Pill */}
                  <div className="sm:col-span-1 flex items-center justify-between sm:justify-start">
                    <span className="inline-flex h-9 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-2.5 font-mono text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                      TP{tp.level}
                    </span>
                    {draftTargets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveTpLevel(idx)}
                        className="sm:hidden inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300"
                        aria-label={`Remove TP${tp.level}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Trigger Mode */}
                  <label className="block sm:col-span-3 space-y-1">
                    <span className="text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                      Target Trigger Mode
                    </span>
                    <select
                      value={tp.triggerMode}
                      onChange={(e) =>
                        handleUpdateTpRow(idx, { triggerMode: e.target.value as TpTriggerMode })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      <option value="RR_MULTIPLE">Risk:Reward Ratio (R)</option>
                      <option value="FIXED_PCT">Fixed % Move (+%)</option>
                    </select>
                  </label>

                  {/* Trigger Value */}
                  <label className="block sm:col-span-2 space-y-1">
                    <span className="text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                      {tp.triggerMode === 'RR_MULTIPLE' ? 'Target Multiple (R)' : 'Target Move (%)'}
                    </span>
                    <input
                      type="number"
                      min={0.1}
                      max={50}
                      step={0.1}
                      value={tp.triggerValue}
                      onChange={(e) =>
                        handleUpdateTpRow(idx, {
                          triggerValue: Math.max(0.1, Number(e.target.value) || 1),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2.5 font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums"
                    />
                  </label>

                  {/* Partial Close % */}
                  <label className="block sm:col-span-2 space-y-1">
                    <span className="text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                      Collect Profit (%)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      step={1}
                      aria-label={`TP${tp.level} collect percent`}
                      value={tp.closePct}
                      onChange={(e) =>
                        handleUpdateTpRow(idx, {
                          closePct: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 0))),
                        })
                      }
                      className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2.5 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300 tabular-nums"
                    />
                  </label>

                  {/* Automated SL Action */}
                  <div className="sm:col-span-3 space-y-1">
                    <span className="text-[10px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                      Automated SL Action on Hit
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={tp.slAction}
                        onChange={(e) =>
                          handleUpdateTpRow(idx, { slAction: e.target.value as TpStopLossAction })
                        }
                        className="h-9 w-full rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-[#0E1017] px-2 text-xs font-semibold text-slate-900 dark:text-white"
                      >
                        <option value="KEEP_CURRENT_SL">Keep Current SL</option>
                        <option value="MOVE_TO_BREAKEVEN">Move SL to Entry (Breakeven)</option>
                        <option value="MOVE_TO_ENTRY_BUFFER">Move SL to Entry + Buffer %</option>
                        <option value="MOVE_TO_PREV_TP">
                          {tp.level > 1 ? `Lock SL at TP${tp.level - 1} Price` : 'Move SL to Breakeven'}
                        </option>
                        <option value="ACTIVATE_TRAILING_STOP">Activate Trailing Stop (%)</option>
                      </select>

                      {tp.slAction === 'MOVE_TO_ENTRY_BUFFER' && (
                        <input
                          type="number"
                          min={0.02}
                          max={5}
                          step={0.05}
                          title="Fee buffer % above/below entry"
                          value={tp.slBufferPct ?? 0.15}
                          onChange={(e) =>
                            handleUpdateTpRow(idx, {
                              slBufferPct: Math.max(0.02, Number(e.target.value) || 0.15),
                            })
                          }
                          className="h-9 w-16 shrink-0 rounded-lg border border-blue-500/35 bg-slate-50 dark:bg-[#0E1017] px-1.5 text-center font-mono text-[11px] font-bold text-blue-700 dark:text-[#9EB8FF]"
                        />
                      )}

                      {tp.slAction === 'ACTIVATE_TRAILING_STOP' && (
                        <input
                          type="number"
                          min={0.1}
                          max={10}
                          step={0.1}
                          title="Trailing stop callback %"
                          value={tp.trailingCallbackPct ?? 0.5}
                          onChange={(e) =>
                            handleUpdateTpRow(idx, {
                              trailingCallbackPct: Math.max(0.1, Number(e.target.value) || 0.5),
                            })
                          }
                          className="h-9 w-16 shrink-0 rounded-lg border border-purple-500/35 bg-slate-50 dark:bg-[#0E1017] px-1.5 text-center font-mono text-[11px] font-bold text-purple-700 dark:text-[#E0A3FF]"
                        />
                      )}
                    </div>
                  </div>

                  {/* Desktop Delete Button */}
                  <div className="hidden sm:flex sm:col-span-1 justify-end">
                    {draftTargets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveTpLevel(idx)}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-500/20"
                        title={`Remove TP${tp.level}`}
                        aria-label={`Remove TP${tp.level}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Visual Automation Flow Preview */}
            <div
              data-testid="automation-flow-preview"
              className="rounded-xl border border-blue-500/25 bg-blue-500/[0.06] dark:bg-[#4B7BFF]/[0.08] p-3 space-y-2"
            >
              <span className="block text-[10.5px] font-bold uppercase tracking-wider text-blue-700 dark:text-[#9EB8FF]">
                Live Execution Automation Flow Preview
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                <span className="rounded-lg border border-slate-300 dark:border-white/[0.12] bg-white dark:bg-[#14161E] px-2.5 py-1 font-bold text-slate-800 dark:text-white">
                  Entry Fill (100% Qty)
                </span>
                {flowPreviewSteps.map((stepText, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5">
                    <ArrowRight className="h-3.5 w-3.5 text-blue-600 dark:text-[#4B7BFF]" />
                    <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-800 dark:text-emerald-200">
                      {stepText}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Smart Position Sizing & Liquidation Calculator */}
      <div
        data-testid="position-sizing-calculator"
        className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-white/[0.06] pb-3">
          <div className="flex items-center gap-2.5">
            <CoinIcon symbol={selectedSymbol} size={28} />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Calculator className="h-4 w-4 text-[#4B7BFF]" />
                <span>
                  {marketMode === 'spot'
                    ? `Spot 1x Position Sizing Calculator (${selectedBase}/USDT)`
                    : `Smart Position Sizing & Liquidation Calculator (${selectedBase}/USDT)`}
                </span>
              </h3>
              <p className="text-[11.5px] text-slate-600 dark:text-[#848899]">
                {marketMode === 'spot'
                  ? 'Calculates exact unleveraged Spot USDT allocation & coin quantity for your stop-loss distance (0.10% Spot fee, zero liquidation risk).'
                  : 'Verifies your Stop Loss triggers cleanly before Binance Maintenance Margin Liquidation.'}
              </p>
            </div>
          </div>

          {signals.filter((s) => !s.isBearishWarning).length > 0 && (
            <select
              aria-label="Load active trade signal into calculator"
              defaultValue=""
              onChange={(e) => {
                const found = signals.find((s) => s.id === e.target.value);
                if (found && !found.isBearishWarning) loadSignalIntoCalculator(found);
              }}
              className="h-9 rounded-xl border border-blue-500/35 bg-white dark:bg-[#14161E] px-3 text-xs font-semibold text-blue-700 dark:text-[#A5BFFF] focus:border-[#4B7BFF] focus:outline-none"
            >
              <option value="">Load Live Trade Signal...</option>
              {signals
                .filter((s) => !s.isBearishWarning)
                .slice(0, 10)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.baseAsset} {marketMode === 'spot' ? 'BUY' : s.direction} ({s.style}
                    {marketMode === 'futures' ? ` · ${s.recommendedLeverage}x` : ' · 1x'})
                  </option>
                ))}
            </select>
          )}
        </div>

        {/* Inputs Grid */}
        <div
          className={`grid grid-cols-2 sm:grid-cols-3 ${
            marketMode === 'spot' ? 'lg:grid-cols-5' : 'lg:grid-cols-6'
          } gap-2.5`}
        >
          <div className="space-y-1">
            <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA2B4]">Side</span>
            {marketMode === 'spot' ? (
              <div className="flex h-10 items-center justify-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/12 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <ArrowUpRight className="h-3.5 w-3.5" />
                <span>BUY (1x)</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-slate-100 dark:bg-[#14161E] p-1">
                <button
                  type="button"
                  onClick={() => setCalcDirection('LONG')}
                  className={`inline-flex min-h-[30px] items-center justify-center rounded-lg text-[11px] font-bold ${
                    calcDirection === 'LONG'
                      ? 'bg-emerald-500 text-white'
                      : 'text-slate-600 dark:text-[#8B90A2]'
                  }`}
                >
                  <ArrowUpRight className="h-3 w-3" /> L
                </button>
                <button
                  type="button"
                  onClick={() => setCalcDirection('SHORT')}
                  className={`inline-flex min-h-[30px] items-center justify-center rounded-lg text-[11px] font-bold ${
                    calcDirection === 'SHORT'
                      ? 'bg-rose-500 text-white'
                      : 'text-slate-600 dark:text-[#8B90A2]'
                  }`}
                >
                  <ArrowDownRight className="h-3 w-3" /> S
                </button>
              </div>
            )}
          </div>

          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
              Equity ($)
            </span>
            <input
              type="number"
              min={100}
              step={100}
              value={calcEquity}
              onChange={(e) => setCalcEquity(Number(e.target.value) || 0)}
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-white"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
              Risk (%)
            </span>
            <input
              type="number"
              min={0.1}
              max={10}
              step={0.25}
              value={calcRiskPct}
              onChange={(e) => setCalcRiskPct(Number(e.target.value) || 0.25)}
              className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-white"
            />
          </label>

          {marketMode === 'futures' && (
            <label className="block space-y-1">
              <span className="text-[10.5px] font-semibold text-slate-600 dark:text-[#9CA2B4]">
                Leverage ({calcLeverage}x)
              </span>
              <input
                type="number"
                min={1}
                max={125}
                value={calcLeverage}
                onChange={(e) =>
                  setCalcLeverage(Math.max(1, Math.min(125, Number(e.target.value) || 1)))
                }
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#14161E] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-white"
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-blue-700 dark:text-[#9EB8FF]">
              Entry Price
            </span>
            <input
              type="number"
              step="any"
              value={calcEntry}
              onChange={(e) => setCalcEntry(e.target.value)}
              className="h-10 w-full rounded-xl border border-blue-500/35 bg-white dark:bg-[#14161E] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-white"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
              Stop Loss
            </span>
            <input
              type="number"
              step="any"
              value={calcSl}
              onChange={(e) => setCalcSl(e.target.value)}
              className="h-10 w-full rounded-xl border border-rose-500/35 bg-white dark:bg-[#14161E] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-white"
            />
          </label>
        </div>

        {/* Calculated Outputs Grid */}
        {marketMode === 'spot' ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3">
              <span className="block font-sans text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                Dollar Risk
              </span>
              <span className="mt-1 block text-sm font-extrabold text-slate-900 dark:text-white">
                {formatUsd(sizingCalc.dollarRiskUsd)}
              </span>
              <span className="text-[10px] text-slate-600 dark:text-[#9CA2B4]">
                SL -{sizingCalc.slDistancePct.toFixed(2)}%
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#13151E] p-3">
              <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Spot Order Cost
              </span>
              <span className="mt-1 block text-sm font-extrabold text-slate-900 dark:text-white">
                ${Math.min(calcEquity, sizingCalc.notionalUsd).toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </span>
              <span className="text-[10px] text-blue-700 dark:text-[#9EB8FF]">
                {sizingCalc.coinQty.toFixed(sizingCalc.coinQty >= 1 ? 3 : 5)} {selectedBase}
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#13151E] p-3">
              <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Est. Spot Fee (0.10%)
              </span>
              <span className="mt-1 block text-sm font-extrabold text-slate-900 dark:text-white">
                ${(Math.min(calcEquity, sizingCalc.notionalUsd) * 0.001).toFixed(2)}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Standard Binance Spot
              </span>
            </div>

            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] p-3">
              <span className="block font-sans text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Liquidation Risk
              </span>
              <span className="mt-1 block text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                None (Spot 1x)
              </span>
              <span className="text-[10px] text-slate-600 dark:text-[#A6ACBE]">
                Unleveraged asset ownership
              </span>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 font-mono tabular-nums">
              <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3">
                <span className="block font-sans text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                  Dollar Risk
                </span>
                <span className="mt-1 block text-sm font-extrabold text-slate-900 dark:text-white">
                  {formatUsd(sizingCalc.dollarRiskUsd)}
                </span>
                <span className="text-[10px] text-slate-600 dark:text-[#9CA2B4]">
                  SL -{sizingCalc.slDistancePct.toFixed(2)}%
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#13151E] p-3">
                <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                  Position Notional
                </span>
                <span className="mt-1 block text-sm font-extrabold text-slate-900 dark:text-white">
                  ${sizingCalc.notionalUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                </span>
                <span className="text-[10px] text-blue-700 dark:text-[#9EB8FF]">
                  {sizingCalc.coinQty.toFixed(sizingCalc.coinQty >= 1 ? 3 : 5)} {selectedBase}
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#13151E] p-3">
                <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                  Required Margin
                </span>
                <span className="mt-1 block text-sm font-extrabold text-slate-900 dark:text-white">
                  {formatUsd(sizingCalc.requiredMarginUsd)}
                </span>
                <span className="text-[10px] text-slate-500 dark:text-[#8B90A2]">
                  {calcMarginMode} · {(sizingCalc.maintenanceMarginRate * 100).toFixed(2)}% MMR
                </span>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-[#13151E] p-3">
                <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                  Max Safe Leverage
                </span>
                <div className="mt-1 flex items-center justify-between gap-1">
                  <span className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                    {sizingCalc.maxSafeLeverage}x
                  </span>
                  {calcLeverage !== sizingCalc.maxSafeLeverage && (
                    <button
                      type="button"
                      onClick={() => setCalcLeverage(sizingCalc.maxSafeLeverage)}
                      className="rounded-md bg-blue-500/15 px-1.5 py-0.5 font-sans text-[10px] font-bold text-blue-700 dark:text-[#A5BFFF] hover:bg-blue-500/25"
                    >
                      Apply
                    </button>
                  )}
                </div>
                <span className="text-[10px] text-slate-500 dark:text-[#8B90A2]">
                  1.6x SL safety buffer
                </span>
              </div>

              <div
                className={`col-span-2 sm:col-span-1 rounded-xl border p-3 ${
                  sizingCalc.isLeverageSafe
                    ? 'border-emerald-500/25 bg-emerald-500/[0.08]'
                    : 'border-rose-500/50 bg-rose-500/12'
                }`}
              >
                <span className="block font-sans text-[10px] text-slate-600 dark:text-[#C8CDDC]">
                  Est. Liq. Price
                </span>
                <span
                  className={`mt-1 block text-sm font-extrabold ${
                    sizingCalc.isLeverageSafe
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {sizingCalc.estimatedLiqPrice > 0
                    ? `$${formatPrice(sizingCalc.estimatedLiqPrice)}`
                    : 'No Liq (1x)'}
                </span>
                <span className="text-[10px] text-slate-600 dark:text-[#A6ACBE]">
                  {sizingCalc.liqDistancePct > 0
                    ? `${sizingCalc.liqDistancePct.toFixed(2)}% away`
                    : 'Unleveraged 1x'}
                </span>
              </div>
            </div>

            {/* Visual SL vs. Liquidation Safety Bar */}
            <div
              data-testid="sl-vs-liq-safety-bar"
              className={`rounded-xl border p-3 space-y-2 ${
                sizingCalc.isLeverageSafe
                  ? 'border-emerald-500/30 bg-emerald-500/[0.07] dark:bg-[#101514]'
                  : 'border-rose-500/50 bg-rose-500/12'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold">
                  {sizingCalc.isLeverageSafe ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-800 dark:text-emerald-300">
                        SAFE LEVERAGE — Liquidation sits {sizingCalc.safetyMultiple.toFixed(2)}x beyond Stop Loss
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                      <span className="text-rose-800 dark:text-rose-200">
                        UNSAFE LEVERAGE — Position risks Liquidation BEFORE Stop Loss! Reduce leverage to &le;{sizingCalc.maxSafeLeverage}x.
                      </span>
                    </>
                  )}
                </span>
                <span className="font-mono text-[11px] text-slate-600 dark:text-[#C8CDDC] tabular-nums">
                  SL {sizingCalc.slDistancePct.toFixed(2)}% vs Liq {sizingCalc.liqDistancePct.toFixed(2)}%
                </span>
              </div>

              <div className="relative h-2.5 w-full rounded-full bg-slate-200 dark:bg-[#1C1F2B] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    sizingCalc.isLeverageSafe ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                  style={{ width: `${slVsLiqBarPct}%` }}
                />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bottom Analytics Row: Compounding Equity Simulator + Capital Allocation Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.45fr_1fr] gap-4">
        <div
          data-testid="compounding-simulator"
          className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Compounding &amp; Equity Projection Simulator</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                Expected vs. conservative &amp; aggressive Monte Carlo trajectory bands
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              {([30, 60, 100] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setSimTrades(n)}
                  className={`min-h-[30px] rounded-lg px-2.5 font-mono text-[11px] font-bold transition-colors ${
                    simTrades === n
                      ? 'bg-[#4B7BFF] text-white'
                      : 'bg-slate-100 dark:bg-[#14161E] text-slate-600 dark:text-[#8B90A2] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {n}T
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#11131B] p-3">
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-600 dark:text-[#9CA2B4]">Win Rate</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {effectiveSimWinRate.toFixed(0)}%
                </span>
              </div>
              <input
                type="range"
                min={25}
                max={80}
                step={1}
                disabled={useLiveStats && stats.wins + stats.losses >= 3}
                value={effectiveSimWinRate}
                onChange={(e) => setSimWinRate(Number(e.target.value))}
                className="w-full accent-[#4B7BFF]"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-600 dark:text-[#9CA2B4]">Avg R:R</span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                  1 : {effectiveSimRR.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={4.5}
                step={0.1}
                disabled={useLiveStats && stats.closedCount >= 3}
                value={effectiveSimRR}
                onChange={(e) => setSimAvgRR(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px]">
                <span className="text-slate-600 dark:text-[#9CA2B4]">Risk / Trade</span>
                <span className="font-mono font-bold text-blue-700 dark:text-[#9EB8FF]">
                  {simRiskPct.toFixed(2)}%
                </span>
              </div>
              <input
                type="range"
                min={0.25}
                max={5}
                step={0.25}
                value={simRiskPct}
                onChange={(e) => setSimRiskPct(Number(e.target.value))}
                className="w-full accent-[#C65BF7]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-[#C8CDDC]">
                <input
                  type="checkbox"
                  checked={simCompounding}
                  onChange={(e) => setSimCompounding(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#4B7BFF]"
                />
                <span>Dynamic Compounding</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-[#C8CDDC]">
                <input
                  type="checkbox"
                  checked={useLiveStats}
                  onChange={(e) => setUseLiveStats(e.target.checked)}
                  className="h-3.5 w-3.5 accent-emerald-500"
                />
                <span>Use Live Paper Stats</span>
              </label>
            </div>
            <span className="font-mono text-[11px] text-slate-600 dark:text-[#8B90A2] tabular-nums">
              Expectancy {compoundingResult.expectancyPerTradeR >= 0 ? '+' : ''}
              {compoundingResult.expectancyPerTradeR.toFixed(2)}R / trade
            </span>
          </div>

          <CompoundingSvgChart
            points={compoundingResult.points}
            startingEquity={Math.max(100, stats.equityUsd)}
            isDark={isDark}
          />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
            <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#13151E] p-2.5">
              <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Projected Balance
              </span>
              <span className="mt-0.5 block text-xs font-extrabold text-emerald-700 dark:text-emerald-400">
                {formatUsd(compoundingResult.finalExpectedEquity)}
              </span>
              <span className="text-[10px] text-blue-700 dark:text-[#9EB8FF]">
                {compoundingResult.expectedReturnPct >= 0 ? '+' : ''}
                {compoundingResult.expectedReturnPct.toFixed(1)}%
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#13151E] p-2.5">
              <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Max Losing Streak
              </span>
              <span className="mt-0.5 block text-xs font-extrabold text-amber-700 dark:text-amber-300">
                {compoundingResult.expectedMaxLosingStreak} losses
              </span>
              <span className="text-[10px] text-slate-500 dark:text-[#8B90A2]">
                In {simTrades} trades
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#13151E] p-2.5">
              <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Est. Max DD
              </span>
              <span className="mt-0.5 block text-xs font-extrabold text-rose-700 dark:text-rose-300">
                -{compoundingResult.estimatedMaxDrawdownPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-500 dark:text-[#8B90A2]">Streak stress</span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#13151E] p-2.5">
              <span className="block font-sans text-[10px] text-slate-500 dark:text-[#8B90A2]">
                Risk of Ruin
              </span>
              <span
                className={`mt-0.5 block text-xs font-extrabold ${
                  compoundingResult.riskOfRuinPct <= 2
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : compoundingResult.riskOfRuinPct <= 10
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {compoundingResult.riskOfRuinPct.toFixed(1)}%
              </span>
              <span className="text-[10px] text-slate-500 dark:text-[#8B90A2]">
                30% ruin threshold
              </span>
            </div>
          </div>
        </div>

        {/* Capital Allocation Breakdown Card */}
        <div className="glass-surface rounded-2xl border border-slate-200 dark:border-white/[0.06] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <PieChart className="h-4 w-4 text-[#C65BF7]" />
                <span>Capital Allocation Breakdown</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-[#7D8294]">
                Recommended {activePlan.code} sleeve distribution across {formatUsd(stats.equityUsd)} equity
              </p>
            </div>

            <div className="h-4 w-full rounded-full overflow-hidden flex bg-slate-200 dark:bg-[#1B1E2A]">
              <div
                className="bg-[#4B7BFF] transition-all duration-300"
                style={{ width: `${activePlan.capitalAllocation.coreSwingPct}%` }}
                title={`Core Swing: ${activePlan.capitalAllocation.coreSwingPct}%`}
              />
              <div
                className="bg-[#C65BF7] transition-all duration-300"
                style={{ width: `${activePlan.capitalAllocation.intradayScalpPct}%` }}
                title={`Intraday & Scalp: ${activePlan.capitalAllocation.intradayScalpPct}%`}
              />
              <div
                className="bg-emerald-500 transition-all duration-300"
                style={{ width: `${activePlan.capitalAllocation.emergencyReservePct}%` }}
                title={`Emergency Reserve: ${activePlan.capitalAllocation.emergencyReservePct}%`}
              />
            </div>

            <div className="space-y-2.5">
              {[
                {
                  label: 'Core Swing & Breakout Sleeve',
                  pct: activePlan.capitalAllocation.coreSwingPct,
                  color: 'bg-[#4B7BFF]',
                  desc: 'Lower-leverage 4H/1D trend and breakout setups with wide structural stops.',
                },
                {
                  label: 'Intraday & Scalp Active Margin',
                  pct: activePlan.capitalAllocation.intradayScalpPct,
                  color: 'bg-[#C65BF7]',
                  desc: 'Order-book imbalance scalps & 15m/1h intraday pullbacks capped at strict stop rules.',
                },
                {
                  label: 'Emergency USDT Reserve Buffer',
                  pct: activePlan.capitalAllocation.emergencyReservePct,
                  color: 'bg-emerald-500',
                  desc: 'Untouched dry powder protecting Cross margin ratio and black-swan wicks.',
                },
              ].map((sleeve) => (
                <div
                  key={sleeve.label}
                  className="rounded-xl border border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#13151E] p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <span className={`h-2.5 w-2.5 rounded-full ${sleeve.color}`} />
                      {sleeve.label}
                    </span>
                    <span className="font-mono text-xs font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {sleeve.pct}% ·{' '}
                      <span className="text-blue-700 dark:text-[#9EB8FF]">
                        {formatUsd((stats.equityUsd * sleeve.pct) / 100)}
                      </span>
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-[#848899]">{sleeve.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-900 dark:text-amber-200/90">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              Simulated quantitative risk tools for paper-trading discipline &amp; education only — never trade real capital you cannot afford to lose.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
