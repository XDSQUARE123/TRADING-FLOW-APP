import { formatPrice } from '../../utils/format';
import type { ChartCoordBridge } from './ProChartDrawingOverlay';
import type { VpvrConfig, VpvrResult } from './proChartTypes';

interface VpvrOverlayProps {
  vpvr: VpvrResult | null;
  config: VpvrConfig;
  coordBridge: ChartCoordBridge;
  plotWidth: number;
  plotHeight: number;
  isDark: boolean;
  /** Render tick forces coordinate remapping on zoom/pan/resize */
  renderTick: number;
}

export function VpvrOverlay({
  vpvr,
  config,
  coordBridge,
  plotWidth,
  plotHeight,
  isDark,
  renderTick,
}: VpvrOverlayProps) {
  void renderTick;
  if (!config.enabled || !vpvr || vpvr.maxBinVolume <= 0 || plotWidth < 120 || plotHeight < 80) {
    return null;
  }

  // Cap profile width at ~24% of chart plot width so candles stay completely unobstructed
  const maxBarWidth = Math.max(44, Math.min(180, plotWidth * 0.23));
  const isRight = config.placement === 'right';

  const pocY = coordBridge.priceToY(vpvr.pocPrice);
  const vahY = coordBridge.priceToY(vpvr.vahPrice);
  const valY = coordBridge.priceToY(vpvr.valPrice);

  const upInVa = isDark ? 'rgba(16, 185, 129, 0.42)' : 'rgba(5, 150, 105, 0.36)';
  const downInVa = isDark ? 'rgba(244, 63, 94, 0.42)' : 'rgba(225, 29, 72, 0.34)';
  const upOutVa = isDark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(5, 150, 105, 0.14)';
  const downOutVa = isDark ? 'rgba(244, 63, 94, 0.16)' : 'rgba(225, 29, 72, 0.14)';
  const monoInVa = isDark ? 'rgba(75, 123, 255, 0.40)' : 'rgba(37, 99, 235, 0.32)';
  const monoOutVa = isDark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(100, 116, 139, 0.16)';

  const pocColor = isDark ? '#F59E0B' : '#D97706';
  const vaLineColor = isDark ? 'rgba(148, 163, 184, 0.55)' : 'rgba(71, 85, 105, 0.5)';
  const vaTagBg = isDark ? 'rgba(30, 41, 59, 0.92)' : 'rgba(241, 245, 249, 0.94)';
  const vaTagText = isDark ? '#CBD5E1' : '#334155';

  return (
    <svg
      data-testid="prochart-vpvr-overlay"
      width={plotWidth}
      height={plotHeight}
      className="pointer-events-none absolute left-0 top-0 z-[5]"
    >
      {/* 1. Stacked Horizontal Volume Histogram Bins */}
      {vpvr.bins.map((bin) => {
        if (bin.totalVolume <= 0) return null;
        const yTopRaw = coordBridge.priceToY(bin.high);
        const yBotRaw = coordBridge.priceToY(bin.low);
        if (yTopRaw === null || yBotRaw === null) return null;

        const yTop = Math.min(yTopRaw, yBotRaw);
        const yBot = Math.max(yTopRaw, yBotRaw);
        if (yBot < 0 || yTop > plotHeight) return null;

        const rawH = Math.max(1.5, yBot - yTop);
        const barH = Math.max(1.2, rawH - (rawH > 3 ? 0.8 : 0));
        const totalW = Math.max(1.5, (bin.totalVolume / vpvr.maxBinVolume) * maxBarWidth);

        if (!config.upDownSplit) {
          const x = isRight ? plotWidth - totalW : 0;
          return (
            <rect
              key={`vpvr-bin-${bin.index}`}
              x={x}
              y={yTop}
              width={totalW}
              height={barH}
              rx={1}
              fill={bin.inValueArea ? monoInVa : monoOutVa}
            />
          );
        }

        const upW = totalW * (bin.upVolume / bin.totalVolume);
        const downW = Math.max(0, totalW - upW);

        // Anchor stacked segments cleanly to the chosen edge
        const upX = isRight ? plotWidth - upW : 0;
        const downX = isRight ? plotWidth - totalW : upW;

        return (
          <g key={`vpvr-bin-${bin.index}`}>
            {downW > 0.25 && (
              <rect
                x={downX}
                y={yTop}
                width={downW}
                height={barH}
                fill={bin.inValueArea ? downInVa : downOutVa}
              />
            )}
            {upW > 0.25 && (
              <rect
                x={upX}
                y={yTop}
                width={upW}
                height={barH}
                fill={bin.inValueArea ? upInVa : upOutVa}
              />
            )}
          </g>
        );
      })}

      {/* 2. Value Area High (VAH) & Value Area Low (VAL) Dashed Lines */}
      {config.showValueAreaLines && vahY !== null && vahY >= 2 && vahY <= plotHeight - 2 && (
        <g data-testid="prochart-vpvr-vah">
          <line
            x1={0}
            y1={vahY}
            x2={plotWidth}
            y2={vahY}
            stroke={vaLineColor}
            strokeWidth={1}
            strokeDasharray="4 4"
          />
          <rect
            x={isRight ? plotWidth - 88 : 6}
            y={Math.max(2, vahY - 15)}
            width={82}
            height={14}
            rx={3}
            fill={vaTagBg}
            stroke={vaLineColor}
            strokeWidth={0.7}
          />
          <text
            x={isRight ? plotWidth - 47 : 47}
            y={Math.max(12, vahY - 5)}
            textAnchor="middle"
            fill={vaTagText}
            fontSize="9"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="700"
          >
            VAH ${formatPrice(vpvr.vahPrice)}
          </text>
        </g>
      )}

      {config.showValueAreaLines && valY !== null && valY >= 2 && valY <= plotHeight - 2 && (
        <g data-testid="prochart-vpvr-val">
          <line
            x1={0}
            y1={valY}
            x2={plotWidth}
            y2={valY}
            stroke={vaLineColor}
            strokeWidth={1}
            strokeDasharray="4 4"
          />
          <rect
            x={isRight ? plotWidth - 88 : 6}
            y={Math.min(plotHeight - 16, valY + 2)}
            width={82}
            height={14}
            rx={3}
            fill={vaTagBg}
            stroke={vaLineColor}
            strokeWidth={0.7}
          />
          <text
            x={isRight ? plotWidth - 47 : 47}
            y={Math.min(plotHeight - 6, valY + 12)}
            textAnchor="middle"
            fill={vaTagText}
            fontSize="9"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="700"
          >
            VAL ${formatPrice(vpvr.valPrice)}
          </text>
        </g>
      )}

      {/* 3. Point of Control (POC) Amber/Gold Line + Tag */}
      {config.showPocLine && pocY !== null && pocY >= 2 && pocY <= plotHeight - 2 && (
        <g data-testid="prochart-vpvr-poc">
          <line
            x1={0}
            y1={pocY}
            x2={plotWidth}
            y2={pocY}
            stroke={pocColor}
            strokeWidth={1.6}
          />
          <rect
            x={isRight ? plotWidth - 86 : 6}
            y={Math.max(2, Math.min(plotHeight - 18, pocY - 8.5))}
            width={80}
            height={17}
            rx={4}
            fill={pocColor}
          />
          <text
            x={isRight ? plotWidth - 46 : 46}
            y={Math.max(13, Math.min(plotHeight - 6, pocY + 3.5))}
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="9.5"
            fontFamily="JetBrains Mono, monospace"
            fontWeight="800"
          >
            POC ${formatPrice(vpvr.pocPrice)}
          </text>
        </g>
      )}
    </svg>
  );
}
