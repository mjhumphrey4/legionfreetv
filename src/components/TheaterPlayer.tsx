import Hls from 'hls.js';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildStreamPlan, formatQualityLabel, STORAGE } from '../data/catalog';
import { channelTier, orderStreams, TIER, type ReachContext } from '../data/reach';
import type { Channel, ChannelEpg, Country, StreamAttempt } from '../types/tv';
import { ChannelLogoStage, getProgramProgress } from './ChannelCard';

interface TheaterPlayerProps {
  channel: Channel;
  country?: Country;
  categoryMap: Map<string, string>;
  epg?: ChannelEpg;
  epgMap: Record<string, ChannelEpg>;
  recommendations: Channel[];
  countryMap: Map<string, Country>;
  isFavorite: boolean;
  onToggleFavorite: (channelId: string) => void;
  onSelectChannel: (channel: Channel) => void;
  onStepChannel: (direction: -1 | 1) => void;
  onClose: () => void;
  proxyEnabled: boolean;
  badHosts: Set<string>;
  onMarkBadHost: (host: string) => void;
  reach: ReachContext;
  onReport: (results: Array<[string, 1 | -1]>) => void;
}

interface QualityLevelOption {
  index: number;
  label: string;
}

const MAX_FAILOVER_TRIES = 5;

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function TheaterPlayer({
  channel,
  country,
  categoryMap,
  epg,
  epgMap,
  recommendations,
  countryMap,
  isFavorite,
  onToggleFavorite,
  onSelectChannel,
  onStepChannel,
  onClose,
  proxyEnabled,
  badHosts,
  onMarkBadHost,
  reach,
  onReport,
}: TheaterPlayerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const sessionRef = useRef(0);
  const startTimerRef = useRef<number>(0);
  const waitSinceRef = useRef<number>(0);
  const idleTimerRef = useRef<number>(0);
  const triesRef = useRef(0);
  const netRetryRef = useRef(0);
  const mediaRetryRef = useRef(0);
  const failedRef = useRef<Set<number>>(new Set());
  const reportedRef = useRef<Set<string>>(new Set());

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState<number>(() => STORAGE.get('vol', 1));
  const [statusKind, setStatusKind] = useState<'loading' | 'ready' | 'error'>('loading');
  const [statusMessage, setStatusMessage] = useState('Tuning in...');
  const [behindLive, setBehindLive] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [theaterWide, setTheaterWide] = useState(false);
  const [qualityLevels, setQualityLevels] = useState<QualityLevelOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<number>(-1);
  const [activeAttemptIndex, setActiveAttemptIndex] = useState<number>(0);

  // Sources ordered for this viewer: ones that work from their country first, region-locked/offline last.
  const sources = useMemo(() => orderStreams(channel, reach), [channel, reach]);

  const plan = useMemo(() => {
    const savedRoutes = STORAGE.get<Record<string, string>>('route2', {});
    return buildStreamPlan(sources, badHosts, savedRoutes[channel.i], proxyEnabled);
  }, [channel.i, sources, badHosts, proxyEnabled]);

  const planRef = useRef<StreamAttempt[]>(plan);
  planRef.current = plan;

  const failureMessage = useCallback(
    () =>
      channelTier(channel, reach) === TIER.GEO
        ? 'This channel is not available in your region right now.'
      : channel.s.some((s) => s[3] === 2)
        ? 'This channel appears regionally restricted or temporarily offline.'
        : 'Stream unavailable right now. It may be offline.',
    [channel, reach]
  );

  // Sources whose every route (direct and proxy) failed are reported as unplayable for this viewer.
  const reportExhausted = useCallback(() => {
    const bad: Array<[string, 1 | -1]> = [];
    for (const sid of new Set(planRef.current.map((a) => a.sid))) {
      const idxs = planRef.current.flatMap((a, i) => (a.sid === sid ? [i] : []));
      if (idxs.every((i) => failedRef.current.has(i))) bad.push([sid, -1]);
    }
    onReport(bad);
  }, [onReport]);

  const teardown = useCallback(() => {
    window.clearTimeout(startTimerRef.current);
    waitSinceRef.current = 0;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const v = videoRef.current;
    if (v) {
      v.removeAttribute('src');
      v.load();
    }
  }, []);

  const attemptPlay = useCallback(
    (attemptIdx: number) => {
      const mySession = ++sessionRef.current;
      teardown();
      setQualityLevels([]);
      setSelectedQuality(-1);
      setBehindLive(false);

      const currentPlan = planRef.current;
      const attempt = currentPlan[attemptIdx];
      if (!attempt) {
        setStatusKind('error');
        reportExhausted();
        setStatusMessage(failureMessage());
        return;
      }

      setActiveAttemptIndex(attemptIdx);
      setStatusKind('loading');
      setStatusMessage(
        triesRef.current > 0
          ? `Switching source (${triesRef.current + 1}/${Math.min(MAX_FAILOVER_TRIES, currentPlan.length)})...`
          : 'Connecting to broadcast...'
      );

      const failAttempt = (reason: string) => {
        if (mySession !== sessionRef.current) return;
        const failed = currentPlan[attemptIdx];
        failedRef.current.add(attemptIdx);
        const nextIdx = attemptIdx + 1;
        const nextAttempt = currentPlan[nextIdx];
        if (
          failed &&
          nextAttempt &&
          failed.mode === 'direct' &&
          nextAttempt.mode === 'proxy' &&
          nextAttempt.sourceIndex === failed.sourceIndex
        ) {
          nextAttempt.directFailedHost = failed.host;
        }
        console.debug('[TheaterPlayer] source failed:', reason);
        if (nextAttempt && ++triesRef.current < MAX_FAILOVER_TRIES) {
          attemptPlay(nextIdx);
        } else {
          ++sessionRef.current;
          teardown();
          setStatusKind('error');
          reportExhausted();
          setStatusMessage(failureMessage());
        }
      };

      const armTimeout = (ms: number) => {
        window.clearTimeout(startTimerRef.current);
        startTimerRef.current = window.setTimeout(() => {
          if (mySession === sessionRef.current) failAttempt('timeout');
        }, ms);
      };

      armTimeout(attempt.mode === 'direct' ? 6500 : 9500);

      const video = videoRef.current;
      if (!video) return;

      const startPlayback = () => {
        const playPromise = video.play();
        if (playPromise) {
          playPromise.catch(() => {
            video.muted = true;
            setIsMuted(true);
            video.play().catch(() => {});
          });
        }
      };

      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          capLevelToPlayerSize: false,
          abrEwmaDefaultEstimate: 6e6,
          startFragPrefetch: true,
          manifestLoadingTimeOut: attempt.mode === 'direct' ? 5500 : 8500,
          manifestLoadingMaxRetry: 1,
          levelLoadingTimeOut: 8000,
          levelLoadingMaxRetry: 2,
          fragLoadingTimeOut: 12000,
          fragLoadingMaxRetry: 3,
        });
        hlsRef.current = hls;
        netRetryRef.current = 0;
        mediaRetryRef.current = 0;

        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          if (mySession !== sessionRef.current) return;
          if (data.levels && data.levels.length > 1) {
            const opts = data.levels
              .map((lvl, idx) => ({
                index: idx,
                sortVal: lvl.height || Math.round(lvl.bitrate / 1000),
                label: lvl.height ? `${lvl.height}p` : `${Math.round(lvl.bitrate / 1000)} kbps`,
              }))
              .sort((a, b) => b.sortVal - a.sortVal)
              .map(({ index, label }) => ({ index, label }));
            setQualityLevels(opts);
          }
          armTimeout(12000);
          startPlayback();
        });

        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          netRetryRef.current = 0;
          mediaRetryRef.current = 0;
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (mySession !== sessionRef.current || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            const isManifest = /manifest/i.test(data.details);
            if (!isManifest && netRetryRef.current++ < 3) {
              hls.startLoad();
              return;
            }
            failAttempt(data.details);
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetryRef.current++ < 2) {
            hls.recoverMediaError();
            return;
          }
          failAttempt(data.details);
        });

        hls.loadSource(attempt.url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = attempt.url;
        startPlayback();
      } else {
        setStatusKind('error');
        setStatusMessage('This browser does not support HLS live playback.');
      }
    },
    [channel, teardown, failureMessage, reportExhausted]
  );

  useEffect(() => {
    triesRef.current = 0;
    failedRef.current.clear();
    reportedRef.current.clear();
    attemptPlay(0);
    stageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    return () => {
      ++sessionRef.current;
      teardown();
    };
  }, [channel.i, attemptPlay, teardown]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.volume = volume;
    video.muted = isMuted;

    const onPlaying = () => {
      window.clearTimeout(startTimerRef.current);
      waitSinceRef.current = 0;
      setStatusKind('ready');
      setIsPlaying(true);

      const attempt = planRef.current[activeAttemptIndex];
      if (attempt) {
        const routes = STORAGE.get<Record<string, string>>('route2', {});
        if (routes[channel.i] !== attempt.sid) {
          routes[channel.i] = attempt.sid;
          const keys = Object.keys(routes);
          if (keys.length > 400) delete routes[keys[0]];
          STORAGE.set('route2', routes);
        }
        if (!reportedRef.current.has(attempt.sid)) {
          reportedRef.current.add(attempt.sid);
          onReport([[attempt.sid, 1]]);
        }
        if (attempt.directFailedHost) {
          onMarkBadHost(attempt.directFailedHost);
          attempt.directFailedHost = null;
        }
      }
    };

    const onPause = () => setIsPlaying(false);

    const onWaiting = () => {
      waitSinceRef.current = waitSinceRef.current || Date.now();
      window.setTimeout(() => {
        if (waitSinceRef.current && !video.paused) {
          setStatusKind('loading');
          setStatusMessage('Buffering...');
        }
      }, 700);
    };

    const onCanPlay = () => {
      waitSinceRef.current = 0;
      setStatusKind((prev) => (prev === 'loading' ? 'ready' : prev));
    };

    const onTimeUpdate = () => {
      waitSinceRef.current = 0;
      setStatusKind((prev) => (prev === 'loading' ? 'ready' : prev));
      const hls = hlsRef.current;
      if (hls && hls.liveSyncPosition) {
        setBehindLive(hls.liveSyncPosition - video.currentTime > 12);
      } else {
        setBehindLive(false);
      }
    };

    const onError = () => {
      if (video.src && !hlsRef.current) {
        if (activeAttemptIndex + 1 < planRef.current.length && triesRef.current < MAX_FAILOVER_TRIES) {
          triesRef.current++;
          failedRef.current.add(activeAttemptIndex);
          attemptPlay(activeAttemptIndex + 1);
        } else {
          setStatusKind('error');
          setStatusMessage('Stream unavailable right now.');
        }
      }
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('error', onError);

    const watchdog = window.setInterval(() => {
      if (waitSinceRef.current && !video.paused && Date.now() - waitSinceRef.current > 20000) {
        waitSinceRef.current = 0;
        if (activeAttemptIndex + 1 < planRef.current.length && triesRef.current < MAX_FAILOVER_TRIES) {
          triesRef.current++;
          attemptPlay(activeAttemptIndex + 1);
        } else {
          setStatusKind('error');
          setStatusMessage('Stream stalled. Try another source or channel.');
        }
      }
    }, 2000);

    return () => {
      window.clearInterval(watchdog);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('error', onError);
    };
  }, [activeAttemptIndex, attemptPlay, channel.i, isMuted, onMarkBadHost, onReport, volume]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const nextMuted = !v.muted;
    v.muted = nextMuted;
    setIsMuted(nextMuted);
  }, []);

  const handleVolumeChange = (nextVol: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = false;
    v.volume = nextVol;
    setIsMuted(false);
    setVolume(nextVol);
    STORAGE.set('vol', nextVol);
  };

  const toggleFullscreen = useCallback(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!stage) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (stage.requestFullscreen) {
      stage.requestFullscreen().catch(() => {});
    } else if (video && 'webkitEnterFullscreen' in video) {
      (video as HTMLVideoElement & { webkitEnterFullscreen: () => void }).webkitEnterFullscreen();
    }
  }, []);

  const togglePiP = () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else {
      v.requestPictureInPicture().catch(() => {});
    }
  };

  const jumpToLive = () => {
    const hls = hlsRef.current;
    const v = videoRef.current;
    if (hls && v && hls.liveSyncPosition) {
      v.currentTime = hls.liveSyncPosition;
    }
  };

  const wakeControls = () => {
    setControlsVisible(true);
    window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
      }
    }, 2800);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'f') toggleFullscreen();
      else if (e.key === 'm') toggleMute();
      else if (e.key === '[') onStepChannel(-1);
      else if (e.key === ']') onStepChannel(1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onStepChannel, toggleFullscreen, toggleMute]);

  const categoriesText = channel.g
    .map((id) => categoryMap.get(id))
    .filter(Boolean)
    .join(', ');
  const qualityText = formatQualityLabel(channel.q);
  const metaItems = [
    country ? `${country.flag ? `${country.flag} ` : ''}${country.name}` : 'Worldwide',
    categoriesText || 'General',
    qualityText || '',
  ].filter(Boolean);

  const nowProg = epg?.now;
  const nextProg = epg?.next;
  const nowProgress = nowProg ? getProgramProgress(nowProg.start, nowProg.stop) : 0;

  return (
    <section
      aria-label={`Live stream player: ${channel.n}`}
      className="green-surface-grad rounded-2xl border border-[#63F4CC]/20 p-4 sm:p-5"
    >
      <div className={`grid grid-cols-1 gap-5 ${theaterWide ? '' : 'xl:grid-cols-12'}`}>
        {/* Main Video Stage + Now Playing Strip */}
        <div className={theaterWide ? 'w-full' : 'xl:col-span-8'}>
          <div
            ref={stageRef}
            onPointerMove={wakeControls}
            onPointerDown={wakeControls}
            className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/[0.1] bg-black shadow-[0_20px_60px_rgba(0,0,0,0.65)]"
          >
            <video
              ref={videoRef}
              playsInline
              autoPlay
              onClick={togglePlay}
              onDoubleClick={toggleFullscreen}
              className="h-full w-full bg-black object-contain"
            />

            {/* Loading / Error State Overlay */}
            {statusKind !== 'ready' && (
              <div
                className={`absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 p-6 text-center ${
                  statusKind === 'error' ? 'bg-[#080C12]/92' : 'bg-[#080C12]/60'
                }`}
              >
                {statusKind === 'loading' && (
                  <div
                    aria-hidden="true"
                    className="h-10 w-10 animate-spin rounded-full border-2 border-[#63F4CC]/20 border-t-[#63F4CC]"
                  />
                )}
                <p className="max-w-md text-[14px] text-[#E2E8F0]">{statusMessage}</p>
                {statusKind === 'error' && (
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        triesRef.current = 0;
                        failedRef.current.clear();
                        attemptPlay(0);
                      }}
                      className="green-grad green-grad-hover inline-flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold text-[#042419]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry Stream</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepChannel(1)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-4 py-2 text-[13px] font-medium text-[#F3F7FF] transition-colors hover:bg-white/[0.12]"
                    >
                      <span>Next Channel</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Player Controls */}
            <div
              className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pb-3 pt-10 transition-opacity duration-200 ${
                controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white transition-all hover:bg-[#63F4CC] hover:text-[#042419]"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current ml-0.5" />
                  )}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
                    className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    aria-label="Volume"
                    className="hidden w-20 accent-[#63F4CC] sm:block"
                  />
                </div>

                <button
                  type="button"
                  onClick={jumpToLive}
                  title={behindLive ? 'Jump to live broadcast edge' : 'At live edge'}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold tracking-wide transition-colors ${
                    behindLive
                      ? 'bg-white/10 text-[#CBD5E1] hover:bg-white/20'
                      : 'bg-[#EF4444]/20 text-[#FCA5A5]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      behindLive ? 'bg-[#94A3B8]' : 'bg-[#EF4444]'
                    }`}
                  />
                  <span>{behindLive ? 'BEHIND LIVE' : 'LIVE'}</span>
                </button>

                <div className="flex-1" />

                {sources.length > 1 && (
                  <select
                    aria-label="Stream source"
                    value={plan[activeAttemptIndex]?.sourceIndex ?? 0}
                    onChange={(e) => {
                      const sourceIdx = Number(e.target.value);
                      const nextIdx = plan.findIndex((a) => a.sourceIndex === sourceIdx);
                      if (nextIdx >= 0) {
                        triesRef.current = 0;
                        attemptPlay(nextIdx);
                      }
                    }}
                    className="rounded-lg border border-white/15 bg-[#101824]/90 px-2.5 py-1.5 text-[12px] text-[#E2E8F0] outline-none focus:border-[#63F4CC]"
                  >
                    {sources.map((src, idx) => (
                      <option key={`${src[0]}-${idx}`} value={idx}>
                        Source {idx + 1}
                        {src[1] ? ` (${src[1]}p)` : ''}
                      </option>
                    ))}
                  </select>
                )}

                {qualityLevels.length > 1 && (
                  <select
                    aria-label="Video quality"
                    value={selectedQuality}
                    onChange={(e) => {
                      const lvl = Number(e.target.value);
                      setSelectedQuality(lvl);
                      if (hlsRef.current) hlsRef.current.currentLevel = lvl;
                    }}
                    className="rounded-lg border border-white/15 bg-[#101824]/90 px-2.5 py-1.5 text-[12px] text-[#E2E8F0] outline-none focus:border-[#63F4CC]"
                  >
                    <option value={-1}>Auto</option>
                    {qualityLevels.map((lvl) => (
                      <option key={lvl.index} value={lvl.index}>
                        {lvl.label}
                      </option>
                    ))}
                  </select>
                )}

                {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                  <button
                    type="button"
                    onClick={togglePiP}
                    aria-label="Picture in Picture"
                    title="Picture in Picture"
                    className="hidden h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20 sm:flex"
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setTheaterWide((w) => !w)}
                  aria-label={theaterWide ? 'Show Up Next queue' : 'Expand theater width'}
                  title={theaterWide ? 'Show Up Next queue' : 'Expand theater width'}
                  className="hidden h-9 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-[12px] font-medium text-white transition-colors hover:bg-white/20 xl:inline-flex"
                >
                  <span>{theaterWide ? 'Show Queue' : 'Theater'}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label="Toggle fullscreen"
                  title="Fullscreen (f)"
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
                >
                  {document.fullscreenElement ? (
                    <Minimize className="h-4 w-4" />
                  ) : (
                    <Maximize className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Now Playing Info & Channel Controls */}
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-white/[0.08]">
                <ChannelLogoStage channel={channel} compact />
              </div>
              <div className="min-w-0">
                <h2 className="truncate font-display text-[20px] font-bold tracking-tight text-[#F3F7FF]">
                  {channel.n}
                </h2>
                <p className="truncate text-[13px] text-[#94A3B8] tabular-nums">
                  {metaItems.join(' · ')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onToggleFavorite(channel.i)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-all whitespace-nowrap shrink-0 ${
                  isFavorite
                    ? 'green-grad border-transparent text-[#042419] font-semibold'
                    : 'border-white/[0.1] bg-[#101824] text-[#E2E8F0] hover:border-[#63F4CC]/40'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                <span>{isFavorite ? 'Saved' : 'Favorite'}</span>
              </button>

              <button
                type="button"
                onClick={() => onStepChannel(-1)}
                title="Previous channel ([)"
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#101824] px-3 py-2 text-[13px] font-medium text-[#E2E8F0] transition-colors hover:border-[#63F4CC]/40 whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Prev</span>
              </button>

              <button
                type="button"
                onClick={() => onStepChannel(1)}
                title="Next channel (])"
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#101824] px-3 py-2 text-[13px] font-medium text-[#E2E8F0] transition-colors hover:border-[#63F4CC]/40 whitespace-nowrap shrink-0"
              >
                <span>Next</span>
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close player"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] bg-[#101824] text-[#94A3B8] transition-colors hover:border-white/25 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Live Program Guide Card (when EPG matches) */}
          {(nowProg || nextProg) && (
            <div className="mt-4 rounded-xl border border-[#63F4CC]/15 bg-[#0B121C]/80 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                {nowProg && (
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[12px] font-medium text-[#63F4CC]">
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>On Air Now</span>
                      <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                        {formatClock(nowProg.start)} – {formatClock(nowProg.stop)}
                      </span>
                    </div>
                    <div className="mt-1 text-[15px] font-semibold text-[#F3F7FF]">
                      {nowProg.title}
                    </div>
                    {nowProg.desc && (
                      <p className="mt-1 line-clamp-2 text-[13px] text-[#94A3B8]">
                        {nowProg.desc}
                      </p>
                    )}
                    <div className="mt-2.5 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-white/10">
                      <div
                        className="green-grad h-full transition-all duration-500"
                        style={{ width: `${nowProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {nextProg && (
                  <div className="shrink-0 sm:max-w-[240px] sm:border-l sm:border-white/[0.08] sm:pl-4">
                    <div className="text-[11px] font-medium text-[#64748B]">
                      Up Next ·{' '}
                      <span className="font-mono tabular-nums">{formatClock(nextProg.start)}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[13px] font-medium text-[#CBD5E1]">
                      {nextProg.title}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Integrated Up Next & Similar Channels Queue */}
        {!theaterWide && (
          <aside
            aria-label="Similar channels queue"
            className="flex flex-col rounded-xl border border-white/[0.07] bg-[#0D141F] xl:col-span-4"
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
              <h3 className="font-display text-[14px] font-semibold text-[#F3F7FF]">
                Up Next & Similar
              </h3>
              <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                {recommendations.length} channels
              </span>
            </div>

            <div className="rail-scroll max-h-[380px] divide-y divide-white/[0.05] overflow-y-auto xl:max-h-[480px]">
              {recommendations.map((rec) => {
                const recCountry = countryMap.get(rec.c);
                const recCat = rec.g[0] ? categoryMap.get(rec.g[0]) : '';
                const recQuality = formatQualityLabel(rec.q);
                const recNow = epgMap[rec.i]?.now?.title;
                const sub = [
                  recCountry ? `${recCountry.flag ? `${recCountry.flag} ` : ''}${recCountry.name}` : 'Global',
                  recCat,
                  recQuality,
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <button
                    key={rec.i}
                    type="button"
                    onClick={() => onSelectChannel(rec)}
                    className="group flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
                  >
                    <div className="h-10 w-16 shrink-0 overflow-hidden rounded-md border border-white/[0.08]">
                      <ChannelLogoStage channel={rec} compact />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-[#F3F7FF] group-hover:text-[#63F4CC]">
                        {rec.n}
                      </div>
                      <div className="truncate text-[11px] text-[#64748B] tabular-nums">
                        {recNow ? <span className="text-[#63F4CC]/85">{recNow}</span> : sub}
                      </div>
                    </div>
                    <Play
                      className="h-3.5 w-3.5 shrink-0 text-[#475569] opacity-0 transition-opacity group-hover:text-[#63F4CC] group-hover:opacity-100"
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
