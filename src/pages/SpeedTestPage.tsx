import { useEffect, useRef, useState } from 'react';
import SpeedTest, { type BandwidthPoint, type Results } from '@cloudflare/speedtest';
import { Activity, AlertCircle, ChevronDown, ChevronUp, Play, RotateCcw, Square } from 'lucide-react';

interface SpeedMetrics {
  downloadMbps: number | null;
  uploadMbps: number | null;
  unloadedLatencyMs: number | null;
  unloadedJitterMs: number | null;
  downLoadedLatencyMs: number | null;
  downLoadedJitterMs: number | null;
  upLoadedLatencyMs: number | null;
  upLoadedJitterMs: number | null;
  totalDurationMs: number | null;
  downloadPoints: BandwidthPoint[];
  uploadPoints: BandwidthPoint[];
  latencyPoints: number[];
}

const EMPTY_METRICS: SpeedMetrics = {
  downloadMbps: null,
  uploadMbps: null,
  unloadedLatencyMs: null,
  unloadedJitterMs: null,
  downLoadedLatencyMs: null,
  downLoadedJitterMs: null,
  upLoadedLatencyMs: null,
  upLoadedJitterMs: null,
  totalDurationMs: null,
  downloadPoints: [],
  uploadPoints: [],
  latencyPoints: [],
};

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function bpsToMbps(bps: unknown): number | null {
  const num = finiteOrNull(bps);
  return num !== null ? num / 1_000_000 : null;
}

function extractMetrics(results: Results): SpeedMetrics {
  return {
    downloadMbps: bpsToMbps(results.getDownloadBandwidth()),
    uploadMbps: bpsToMbps(results.getUploadBandwidth()),
    unloadedLatencyMs: finiteOrNull(results.getUnloadedLatency()),
    unloadedJitterMs: finiteOrNull(results.getUnloadedJitter()),
    downLoadedLatencyMs: finiteOrNull(results.getDownLoadedLatency()),
    downLoadedJitterMs: finiteOrNull(results.getDownLoadedJitter()),
    upLoadedLatencyMs: finiteOrNull(results.getUpLoadedLatency()),
    upLoadedJitterMs: finiteOrNull(results.getUpLoadedJitter()),
    totalDurationMs: finiteOrNull(results.getTotalDurationMs()),
    downloadPoints: results.getDownloadBandwidthPoints() ?? [],
    uploadPoints: results.getUploadBandwidthPoints() ?? [],
    latencyPoints: results.getUnloadedLatencyPoints() ?? [],
  };
}

function formatMetric(value: number | null, decimals: number, unit: string): string {
  if (value === null) return 'Not available';
  return `${value.toFixed(decimals)} ${unit}`;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return 'Not available';
  return `${(ms / 1000).toFixed(1)} s`;
}

export default function SpeedTestPage() {
  const engineRef = useRef<SpeedTest | null>(null);
  const [status, setStatus] = useState<'idle' | 'running' | 'complete' | 'stopped'>('idle');
  const [phaseLabel, setPhaseLabel] = useState<string>('Ready to test');
  const [phaseIndex, setPhaseIndex] = useState<number>(0);
  const [metrics, setMetrics] = useState<SpeedMetrics>(EMPTY_METRICS);
  const [warning, setWarning] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  const TOTAL_DEFAULT_PHASES = 14;

  function startTest() {
    if (status === 'running') return;
    engineRef.current?.pause();
    setMetrics(EMPTY_METRICS);
    setWarning(null);
    setPhaseIndex(0);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setPhaseLabel('Offline — no internet connection detected');
      setWarning(
        'Your browser appears to be offline. Reconnect to the internet and try running the speed test again.',
      );
      setStatus('stopped');
      return;
    }

    setPhaseLabel('Connecting to Cloudflare edge...');
    setStatus('running');

    const engine = new SpeedTest({
      autoStart: false,
      measureDownloadLoadedLatency: true,
      measureUploadLoadedLatency: true,
      abortRequestDuration: 15_000,
      abortTestDuration: 90_000,
    });
    engineRef.current = engine;

    engine.onPhaseChange = ({ measurementId, measurement }) => {
      setPhaseIndex(measurementId + 1);
      if (measurement.type === 'latency') {
        setPhaseLabel(`Measuring idle latency (${measurement.numPackets} probes)...`);
      } else if (measurement.type === 'download') {
        const sizeLabel =
          measurement.bytes >= 1_000_000
            ? `${(measurement.bytes / 1_000_000).toFixed(1)} MB`
            : `${Math.round(measurement.bytes / 1000)} KB`;
        setPhaseLabel(`Testing download throughput (${sizeLabel})...`);
      } else if (measurement.type === 'upload') {
        const sizeLabel =
          measurement.bytes >= 1_000_000
            ? `${(measurement.bytes / 1_000_000).toFixed(1)} MB`
            : `${Math.round(measurement.bytes / 1000)} KB`;
        setPhaseLabel(`Testing upload throughput (${sizeLabel})...`);
      }
    };

    engine.onResultsChange = () => {
      setMetrics(extractMetrics(engine.results));
    };

    engine.onError = (message, httpStatus) => {
      const text = httpStatus ? `${message} (HTTP ${httpStatus})` : message;
      setWarning(
        `Cloudflare measurement reported an issue: ${text}. Results may be incomplete if your browser, ad-blocker, firewall, or network blocked speed.cloudflare.com.`,
      );
    };

    engine.onFinish = (results) => {
      const extracted = extractMetrics(results);
      setMetrics(extracted);

      const allPrimaryMissing =
        extracted.downloadMbps === null &&
        extracted.uploadMbps === null &&
        extracted.unloadedLatencyMs === null;

      if (allPrimaryMissing) {
        setPhaseLabel('Measurement blocked or incomplete');
        setWarning(
          'No speed measurements succeeded. Check your connection, VPN, or browser blocker permissions for speed.cloudflare.com and try again.',
        );
        setStatus('stopped');
      } else {
        setPhaseLabel('Speed test complete');
        setStatus('complete');
      }
    };

    engine.play();
  }

  function stopTest() {
    engineRef.current?.pause();
    setPhaseLabel('Test stopped by user');
    setStatus('stopped');
  }

  useEffect(() => {
    return () => {
      engineRef.current?.pause();
    };
  }, []);

  const progressPct =
    status === 'complete'
      ? 100
      : status === 'running'
        ? Math.min(95, Math.round((phaseIndex / TOTAL_DEFAULT_PHASES) * 100))
        : 0;

  return (
    <div className="space-y-6">
      <header className="space-y-2 border-b border-zinc-200 pb-5 dark:border-zinc-800">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <span>@cloudflare/speedtest</span>
          <span aria-hidden="true">·</span>
          <span>Browser-side measurement</span>
          <span aria-hidden="true">·</span>
          <span>No API key required</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
          Internet Speed Test
        </h1>
        <p className="max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
          Measures download bandwidth, upload bandwidth, latency, and jitter between your browser
          and Cloudflare&apos;s edge network without any Cloudflare account key or login.
        </p>
      </header>

      {/* Primary Action & Progress Card */}
      <section
        aria-label="Speed test controls"
        className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
              <Activity size={17} aria-hidden="true" />
              <span aria-live="polite">{phaseLabel}</span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {status === 'running'
                ? `Phase ${Math.max(1, phaseIndex)} of ~${TOTAL_DEFAULT_PHASES} (early stop applies once bandwidth stabilizes)`
                : 'Click Start Test to run a real measurement sequence.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {status === 'running' ? (
              <button
                type="button"
                onClick={stopTest}
                className="inline-flex h-12 items-center gap-2 rounded-lg bg-red-600 px-6 text-sm font-medium text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-red-600 whitespace-nowrap"
              >
                <Square size={15} aria-hidden="true" />
                <span>Stop Test</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={startTest}
                className="inline-flex h-12 items-center gap-2 rounded-lg bg-blue-600 px-6 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600 whitespace-nowrap"
              >
                {status === 'complete' || status === 'stopped' ? (
                  <RotateCcw size={16} aria-hidden="true" />
                ) : (
                  <Play size={16} aria-hidden="true" />
                )}
                <span>{status === 'complete' || status === 'stopped' ? 'Run Again' : 'Start Test'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Speed test progress"
            style={{ width: `${progressPct}%` }}
            className="h-full bg-blue-600 transition-[width] duration-300"
          />
        </div>

        {warning && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{warning}</span>
          </div>
        )}
      </section>

      {/* Primary Results Grid */}
      <section aria-label="Measured results" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Download</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-zinc-950 tabular-nums dark:text-white">
            {metrics.downloadMbps !== null ? `${metrics.downloadMbps.toFixed(2)} Mbps` : '—'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {metrics.downloadMbps === null && status === 'complete' ? 'Not available' : '90th percentile'}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Upload</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-zinc-950 tabular-nums dark:text-white">
            {metrics.uploadMbps !== null ? `${metrics.uploadMbps.toFixed(2)} Mbps` : '—'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {metrics.uploadMbps === null && status === 'complete' ? 'Not available' : '90th percentile'}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Unloaded Latency</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-zinc-950 tabular-nums dark:text-white">
            {metrics.unloadedLatencyMs !== null ? `${metrics.unloadedLatencyMs.toFixed(1)} ms` : '—'}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Jitter:{' '}
            <span className="font-mono tabular-nums">
              {metrics.unloadedJitterMs !== null ? `${metrics.unloadedJitterMs.toFixed(1)} ms` : 'Not available'}
            </span>
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Packet Loss</p>
          <p className="mt-2 text-lg font-semibold text-zinc-950 dark:text-white">
            Not configured
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Requires a configured WebRTC TURN server
          </p>
        </div>
      </section>

      {/* Secondary Loaded Latency & Duration Table */}
      <section
        aria-label="Additional latency and duration metrics"
        className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="border-b border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Loaded Latency &amp; Test Summary
          </h2>
        </div>
        <div className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-zinc-600 dark:text-zinc-400">Download-Loaded Latency</span>
            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
              {formatMetric(metrics.downLoadedLatencyMs, 1, 'ms')}
            </span>
          </div>
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-zinc-600 dark:text-zinc-400">Download-Loaded Jitter</span>
            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
              {formatMetric(metrics.downLoadedJitterMs, 1, 'ms')}
            </span>
          </div>
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-zinc-600 dark:text-zinc-400">Upload-Loaded Latency</span>
            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
              {formatMetric(metrics.upLoadedLatencyMs, 1, 'ms')}
            </span>
          </div>
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-zinc-600 dark:text-zinc-400">Upload-Loaded Jitter</span>
            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
              {formatMetric(metrics.upLoadedJitterMs, 1, 'ms')}
            </span>
          </div>
          <div className="flex items-center justify-between px-5 py-3">
            <span className="text-zinc-600 dark:text-zinc-400">Total Test Duration</span>
            <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
              {formatDuration(metrics.totalDurationMs)}
            </span>
          </div>
        </div>
      </section>

      {/* Expandable Individual Sample Points */}
      {(metrics.downloadPoints.length > 0 || metrics.uploadPoints.length > 0) && (
        <section className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left text-sm font-semibold text-zinc-900 hover:bg-zinc-50 dark:text-zinc-100 dark:hover:bg-zinc-800/50"
          >
            <span>
              Individual Measurement Samples ({metrics.downloadPoints.length} download,{' '}
              {metrics.uploadPoints.length} upload, {metrics.latencyPoints.length} latency)
            </span>
            {showDetails ? (
              <ChevronUp size={17} aria-hidden="true" />
            ) : (
              <ChevronDown size={17} aria-hidden="true" />
            )}
          </button>

          {showDetails && (
            <div className="border-t border-zinc-200 p-5 dark:border-zinc-800">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-zinc-200 text-xs dark:divide-zinc-800">
                  <thead>
                    <tr className="text-left text-zinc-500 dark:text-zinc-400">
                      <th className="py-2 pr-4 font-medium">Direction</th>
                      <th className="py-2 pr-4 font-medium text-right">Payload</th>
                      <th className="py-2 pr-4 font-medium text-right">Throughput</th>
                      <th className="py-2 pr-4 font-medium text-right">Duration</th>
                      <th className="py-2 font-medium text-right">TTFB Ping</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono tabular-nums dark:divide-zinc-800/70">
                    {metrics.downloadPoints.map((pt, idx) => (
                      <tr key={`dl-${idx}`}>
                        <td className="py-2 pr-4 font-sans text-zinc-700 dark:text-zinc-300">
                          Download
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {pt.bytes >= 1_000_000
                            ? `${(pt.bytes / 1_000_000).toFixed(1)} MB`
                            : `${Math.round(pt.bytes / 1000)} KB`}
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {(pt.bps / 1_000_000).toFixed(2)} Mbps
                        </td>
                        <td className="py-2 pr-4 text-right">{pt.duration.toFixed(0)} ms</td>
                        <td className="py-2 text-right">{pt.ping.toFixed(1)} ms</td>
                      </tr>
                    ))}
                    {metrics.uploadPoints.map((pt, idx) => (
                      <tr key={`ul-${idx}`}>
                        <td className="py-2 pr-4 font-sans text-zinc-700 dark:text-zinc-300">
                          Upload
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {pt.bytes >= 1_000_000
                            ? `${(pt.bytes / 1_000_000).toFixed(1)} MB`
                            : `${Math.round(pt.bytes / 1000)} KB`}
                        </td>
                        <td className="py-2 pr-4 text-right">
                          {(pt.bps / 1_000_000).toFixed(2)} Mbps
                        </td>
                        <td className="py-2 pr-4 text-right">{pt.duration.toFixed(0)} ms</td>
                        <td className="py-2 text-right">{pt.ping.toFixed(1)} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Honest Estimation & Privacy Notice */}
      <footer className="rounded-xl border border-zinc-200 bg-white p-4 text-xs leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
        Results are estimates and vary with Wi-Fi signal, device CPU load, browser overhead, VPNs,
        and network congestion. Per Cloudflare&apos;s @cloudflare/speedtest documentation, test
        measurements are sent to Cloudflare to compute aggregated Internet quality insights.
      </footer>
    </div>
  );
}
