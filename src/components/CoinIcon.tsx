import { memo, useEffect, useMemo, useState } from 'react';

export type CoinIconSize = 'xs' | 'sm' | 'md' | 'lg' | number;

interface CoinIconProps {
  symbol: string;
  size?: CoinIconSize;
  className?: string;
}

const QUOTE_SUFFIXES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'BTC', 'ETH', 'BNB'] as const;

const MULTIPLIER_PREFIXES = ['1000000', '100000', '10000', '1000', '1M'] as const;

/**
 * Accurately normalizes any Binance Spot or USD-M Futures symbol to its clean base asset ticker:
 * - Strips exchange prefixes / perp suffixes (`BINANCE:1000PEPEUSDT.P` -> `PEPE`)
 * - Strips quote suffixes (`BTCUSDT` -> `BTC`, `ETHUSDC` -> `ETH`)
 * - Strips Futures multiplier prefixes (`1000PEPE` -> `PEPE`, `1000SHIB` -> `SHIB`, `1MBABYDOGE` -> `BABYDOGE`)
 */
export function normalizeCoinTicker(rawSymbol: string): string {
  let clean = (rawSymbol || '')
    .toUpperCase()
    .replace(/^BINANCE:/, '')
    .replace(/\.P$/, '')
    .replace(/[^A-Z0-9]/g, '');

  if (!clean) return 'COIN';

  for (const suffix of QUOTE_SUFFIXES) {
    if (clean.length > suffix.length && clean.endsWith(suffix)) {
      const candidate = clean.slice(0, -suffix.length);
      if (candidate.length >= 2) {
        clean = candidate;
        break;
      }
    }
  }

  for (const prefix of MULTIPLIER_PREFIXES) {
    if (clean.length > prefix.length + 1 && clean.startsWith(prefix)) {
      clean = clean.slice(prefix.length);
      break;
    }
  }

  if (clean === 'BTCDOM') return 'BTC';
  return clean || 'COIN';
}

export function buildCoinIconCandidates(ticker: string): string[] {
  const lower = ticker.toLowerCase();
  return [
    `https://assets.coincap.io/assets/icons/${lower}@2x.png`,
    `https://cdn.jsdelivr.net/npm/cryptocurrency-icons@0.18.1/svg/color/${lower}.svg`,
    `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${lower}.png`,
    `https://raw.githubusercontent.com/ErikThiart/cryptocurrency-icons/master/128/${lower}.png`,
  ];
}

// Module-level verified cache prevents re-probing or broken <img> icons during 60 FPS WebSocket ticks
const resolvedCache = new Map<string, string | 'FALLBACK'>();
const inflightProbeCache = new Map<string, Promise<string | 'FALLBACK'>>();

function probeCoinIconUrl(ticker: string): Promise<string | 'FALLBACK'> {
  const cached = resolvedCache.get(ticker);
  if (cached) return Promise.resolve(cached);

  const existing = inflightProbeCache.get(ticker);
  if (existing) return existing;

  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve('FALLBACK');
  }

  const candidates = buildCoinIconCandidates(ticker);
  const promise = new Promise<string | 'FALLBACK'>((resolve) => {
    let idx = 0;

    const tryNext = () => {
      if (idx >= candidates.length) {
        resolvedCache.set(ticker, 'FALLBACK');
        inflightProbeCache.delete(ticker);
        resolve('FALLBACK');
        return;
      }

      const url = candidates[idx++];
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolvedCache.set(ticker, url);
          inflightProbeCache.delete(ticker);
          resolve(url);
        } else {
          tryNext();
        }
      };
      img.onerror = () => {
        tryNext();
      };
      img.src = url;
    };

    tryNext();
  });

  inflightProbeCache.set(ticker, promise);
  return promise;
}

const MONOGRAM_GRADIENTS = [
  'from-[#FF8E5B] to-[#EE4D33]',
  'from-[#D65BF5] to-[#8C34D6]',
  'from-[#5B8EFF] to-[#3B5CE0]',
  'from-[#2CD3A2] to-[#129972]',
  'from-[#F5A524] to-[#D97706]',
  'from-[#38BDF8] to-[#0284C7]',
];

function getGradientForTicker(ticker: string): string {
  let hash = 0;
  for (let i = 0; i < ticker.length; i++) {
    hash = (hash * 31 + ticker.charCodeAt(i)) % MONOGRAM_GRADIENTS.length;
  }
  return MONOGRAM_GRADIENTS[hash];
}

function resolvePixelSize(size: CoinIconSize): number {
  if (typeof size === 'number') return size;
  switch (size) {
    case 'xs':
      return 18;
    case 'sm':
      return 22;
    case 'lg':
      return 36;
    case 'md':
    default:
      return 28;
  }
}

export const CoinIcon = memo(function CoinIcon({
  symbol,
  size = 'md',
  className = '',
}: CoinIconProps) {
  const ticker = useMemo(() => normalizeCoinTicker(symbol), [symbol]);
  const px = resolvePixelSize(size);

  const [verifiedUrl, setVerifiedUrl] = useState<string | null>(() => {
    const cached = resolvedCache.get(ticker);
    return cached && cached !== 'FALLBACK' ? cached : null;
  });

  useEffect(() => {
    let cancelled = false;
    const cached = resolvedCache.get(ticker);
    if (cached) {
      setVerifiedUrl(cached === 'FALLBACK' ? null : cached);
      return;
    }
    setVerifiedUrl(null);
    void probeCoinIconUrl(ticker).then((res) => {
      if (!cancelled) {
        setVerifiedUrl(res === 'FALLBACK' ? null : res);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  const fontSizePx = px <= 18 ? 7.5 : px <= 22 ? 9 : px <= 28 ? 10 : 11.5;

  if (!verifiedUrl) {
    return (
      <span
        aria-hidden="true"
        data-testid={`coin-monogram-${ticker}`}
        style={{ width: px, height: px, fontSize: fontSizePx }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${getGradientForTicker(
          ticker
        )} font-mono font-extrabold leading-none text-white shadow-sm select-none ${className}`}
      >
        {ticker.slice(0, 4)}
      </span>
    );
  }

  return (
    <img
      src={verifiedUrl}
      alt={`${ticker} logo`}
      width={px}
      height={px}
      decoding="async"
      onError={() => {
        resolvedCache.set(ticker, 'FALLBACK');
        setVerifiedUrl(null);
      }}
      style={{ width: px, height: px }}
      className={`inline-block shrink-0 rounded-full bg-slate-200/70 dark:bg-white/[0.06] object-cover select-none ${className}`}
    />
  );
});
