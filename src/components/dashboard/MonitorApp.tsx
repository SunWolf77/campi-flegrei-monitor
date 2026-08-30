import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import {
  Activity,
  AlertTriangle,
  Crosshair,
  Database,
  Layers,
  Map as MapIcon,
  RefreshCw,
  Satellite,
  Waves,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { OsmEpicenterMap, type MapColorMode } from "@/components/map/OsmEpicenterMap";
import { fetchStations } from "@/lib/seismic/stationsServer";
import type { SeismicStation } from "@/lib/seismic/stations";
import { DepthProfile } from "@/components/charts/DepthProfile";
import { TimelineCharts } from "@/components/charts/TimelineCharts";
import { SwarmPanel } from "@/components/swarm/SwarmPanel";
import { ObservationLinks } from "@/components/dashboard/ObservationLinks";
import { PulseStrip } from "@/components/dashboard/PulseStrip";
import { SchumannPanel } from "@/components/feeds/SchumannPanel";
import { GeonetVolcanoPanel } from "@/components/feeds/GeonetVolcanoPanel";
import { NotionFramework } from "@/components/feeds/NotionFramework";
import { PacificNodePanel } from "@/components/feeds/PacificNodePanel";
import { EpochLogPanel } from "@/components/feeds/EpochLogPanel";
import { LaicBrief } from "@/components/feeds/LaicBrief";
import { SolfataraNewsPanel } from "@/components/feeds/SolfataraNewsPanel";
import { SwirEoPanel } from "@/components/feeds/SwirEoPanel";
import { SarEoPanel } from "@/components/feeds/SarEoPanel";
import { EventTable } from "@/components/dashboard/EventTable";
import { EventDetailDrawer } from "@/components/dashboard/EventDetailDrawer";
import { SesNetworkBar } from "@/components/dashboard/SesNetworkBar";
import { AlertHonestyStrip } from "@/components/desk/AlertHonestyStrip";
import { OfficialDeskStrip } from "@/components/desk/OfficialDeskStrip";
import { RateStrip } from "@/components/desk/RateStrip";
import { buildContinuumReport } from "@/lib/supt/continuum";
import { learnFromObservation } from "@/lib/supt/epochLog";
import { fetchSchumann } from "@/lib/supt/earthFeedsServer";
import { fetchSpaceWeather } from "@/lib/supt/kpServer";
import type { SchumannSnapshot } from "@/lib/supt/schumann";
import type { SpaceWeatherSnapshot } from "@/lib/supt/spaceWeather";
import { SuptDetective } from "@/components/detective/SuptDetective";
import { StressMapPanel } from "@/components/detective/StressMapPanel";
import { getFocusNode } from "@/lib/seismic/focus-nodes";
import type { FocusNodeId, QuakeEvent, SwarmCluster } from "@/lib/seismic/types";
import { fetchCatalog, type CatalogPayload, type WindowKey } from "@/lib/seismic/server";
import { emptyCatalog, normalizeCatalog } from "@/lib/seismic/catalog";
import {
  loadClientCatalog,
  saveClientCatalog,
} from "@/lib/seismic/clientCatalogCache";
import { getAuthority, isIngvGossipNode } from "@/lib/seismic/authority";
import {
  parseSesHandoff,
  syncBoardLocation,
  sentinelFocusUrl,
} from "@/lib/seismic/ses-handoff";
import {
  documentTitleForNode,
  nodeMonitorSubtitle,
  nodeMonitorTitle,
} from "@/lib/seismic/branding";
import { classifySwarmIntensity } from "@/lib/seismic/intensity";
import {
  getQuietMode,
  setQuietMode,
  getQuietSource,
  getHeaderCollapsedPref,
  setHeaderCollapsedPref,
  type QuietSource,
} from "@/lib/ui/prefs";
import { mapFillHeightPx, preferCollapsedChrome } from "@/lib/ui/breakpoints";
import { useViewport } from "@/lib/ui/useViewport";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { ShareMenu } from "@/components/ui/ShareMenu";
import { detectLocale, setLocale, applyDocumentLang } from "@/lib/i18n/locale";
import { t, type Locale } from "@/lib/i18n/messages";
import { cn, formatDateTime, formatMag, formatRelativeTime, magValue } from "@/lib/utils";

type TabKey =
  | "map"
  | "supt"
  | "depth"
  | "timeline"
  | "swarm"
  | "catalog"
  | "feeds"
  | "links";

const WINDOWS: { key: WindowKey; label: string }[] = [
  { key: "24h", label: "24h" },
  { key: "48h", label: "48h" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "ytd", label: "YTD" },
];

const DEPTH_GATES: { km: number | null; label: string }[] = [
  { km: 8, label: "≤8 km" },
  { km: 5, label: "≤5 km" },
  { km: 3, label: "≤3 km" },
  { km: null, label: "All Z" },
];

function tabDefs(locale: Locale): {
  key: TabKey;
  label: string;
  icon: ComponentType<{ className?: string }>;
}[] {
  return [
    { key: "map", label: t(locale, "tabMap"), icon: MapIcon },
    { key: "supt", label: t(locale, "tabSupt"), icon: Crosshair },
    { key: "depth", label: t(locale, "tabDepth"), icon: Layers },
    { key: "timeline", label: t(locale, "tabTime"), icon: Activity },
    { key: "swarm", label: t(locale, "tabSwarm"), icon: Waves },
    { key: "feeds", label: t(locale, "tabFeeds"), icon: Satellite },
    { key: "catalog", label: t(locale, "tabList"), icon: Database },
    { key: "links", label: t(locale, "tabLinks"), icon: SlidersHorizontal },
  ];
}

type Props = {
  initial?: CatalogPayload | null;
};

export function MonitorApp({ initial }: Props) {
  const safeInitial = useMemo(
    () => normalizeCatalog(initial ?? emptyCatalog()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [data, setData] = useState<CatalogPayload>(safeInitial);
  const handoff = useMemo(() => parseSesHandoff(), []);
  const [locale, setLocaleState] = useState<Locale>(() => {
    const loc = detectLocale();
    applyDocumentLang(loc);
    return loc;
  });
  const [offlineBanner, setOfflineBanner] = useState(false);
  const [fromSes, setFromSes] = useState(handoff.fromSes);
  const [nodeId, setNodeId] = useState<FocusNodeId>(() => {
    if (typeof window !== "undefined") {
      const n = new URLSearchParams(window.location.search).get("node");
      if (n === "tonga" || n === "tk" || n === "tonga-kermadec") return "tonga-kermadec";
      if (n === "ve" || n === "vesuvius" || n === "vesuvio") return "vesuvius";
      if (n === "cf" || n === "campi" || n === "campi-flegrei" || n === "mediterranean")
        return "campi-flegrei";
    }
    return handoff.focusFromQuery ?? safeInitial.nodeId ?? "campi-flegrei";
  });
  const [windowKey, setWindowKey] = useState<WindowKey>(() => {
    if (typeof window !== "undefined") {
      const w = new URLSearchParams(window.location.search).get("window");
      if (w === "1d" || w === "24h") return "24h";
      if (w === "48h" || w === "7d" || w === "30d" || w === "ytd") return w;
    }
    return safeInitial.window?.key ?? "7d";
  });
  const [minMag, setMinMag] = useState(0);
  const [maxDepthKm, setMaxDepthKm] = useState<number | null>(8);
  const [tab, setTab] = useState<TabKey>("map");
  const [colorMode, setColorMode] = useState<MapColorMode>("time");
  const [showStations, setShowStations] = useState(false);
  const [stations, setStations] = useState<SeismicStation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastError, setLastError] = useState<string | null>(safeInitial.error ?? null);
  const [newSincePoll, setNewSincePoll] = useState(0);
  const prevIdsRef = useRef<Set<string>>(new Set());
  const [sw, setSw] = useState<SpaceWeatherSnapshot | null>(null);
  const [schumann, setSchumann] = useState<SchumannSnapshot | null>(null);
  const [quiet, setQuiet] = useState(() => getQuietMode());
  const [quietSource, setQuietSource] = useState<QuietSource>(() => getQuietSource());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const vp = useViewport();
  const [headerCollapsedUser, setHeaderCollapsedUser] = useState<boolean | null>(
    () => getHeaderCollapsedPref(),
  );
  const headerRef = useRef<HTMLElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [chromeH, setChromeH] = useState(96);
  const [tabsH, setTabsH] = useState(40);

  useEffect(() => {
    setQuiet(getQuietMode());
    setQuietSource(getQuietSource());
    setHeaderCollapsedUser(getHeaderCollapsedPref());
    const loc = detectLocale();
    setLocaleState(loc);
    applyDocumentLang(loc);
  }, []);

  const tabs = useMemo(() => tabDefs(locale), [locale]);

  const toggleLang = useCallback(() => {
    const next: Locale = locale === "it" ? "en" : "it";
    setLocale(next);
    setLocaleState(next);
    applyDocumentLang(next);
  }, [locale]);

  const node = useMemo(() => getFocusNode(nodeId), [nodeId]);
  const authority = useMemo(() => getAuthority(nodeId), [nodeId]);

  const load = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const result = await fetchCatalog({
          data: {
            nodeId,
            window: windowKey,
            minMagnitude: minMag > 0 ? minMag : undefined,
            maxDepthKm: isIngvGossipNode(nodeId)
              ? maxDepthKm == null
                ? 0
                : maxDepthKm
              : undefined,
            forceProvider: isIngvGossipNode(nodeId)
              ? "gossip"
              : nodeId === "tonga-kermadec"
                ? "usgs"
                : undefined,
          },
        });
        const normalized = normalizeCatalog(result);
        if (normalized.events.length > 0) {
          saveClientCatalog(nodeId, windowKey, normalized);
          setOfflineBanner(false);
        } else if (normalized.error) {
          const cached = loadClientCatalog(nodeId, windowKey);
          if (cached?.events?.length) {
            setData(normalizeCatalog({ ...cached, error: normalized.error, degraded: true }));
            setLastError(normalized.error);
            setOfflineBanner(true);
            return;
          }
        }
        const ids = new Set((normalized.events ?? []).map((e) => e.id));
        if (prevIdsRef.current.size > 0) {
          let n = 0;
          for (const id of ids) if (!prevIdsRef.current.has(id)) n++;
          setNewSincePoll(n);
        }
        prevIdsRef.current = ids;
        setData(normalized);
        setLastError(
          normalized.degraded
            ? `${t(locale, "degraded")}: ${normalized.error ?? ""}`
            : (normalized.error ?? null),
        );
        if (normalized.degraded) setOfflineBanner(true);
      } catch (err) {
        const cached = loadClientCatalog(nodeId, windowKey);
        if (cached?.events?.length) {
          setData(normalizeCatalog({ ...cached, degraded: true }));
          setOfflineBanner(true);
          setLastError(
            err instanceof Error ? err.message : t(locale, "offline"),
          );
        } else {
          setLastError(err instanceof Error ? err.message : "Catalog load failed");
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [nodeId, windowKey, minMag, maxDepthKm, locale],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isIngvGossipNode(nodeId)) {
      setStations([]);
      setShowStations(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const payload = await fetchStations({ data: { nodeId } });
        if (cancelled) return;
        setStations(payload.stations ?? []);
      } catch {
        if (cancelled) return;
        setStations([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nodeId]);

  useEffect(() => {
    syncBoardLocation({ nodeId, windowKey, fromSes, replace: true });
  }, [nodeId, windowKey, fromSes]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = documentTitleForNode(nodeId);
  }, [nodeId]);

  const selectNetworkNode = useCallback((id: FocusNodeId) => {
    setNodeId(id);
    if (id === "tonga-kermadec") setMaxDepthKm(null);
    else if (isIngvGossipNode(id) && maxDepthKm == null) setMaxDepthKm(8);
    setSelectedId(null);
    setTab("map");
  }, [maxDepthKm]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void load({ silent: true });
    }, 60_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, load]);

  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      void fetchSpaceWeather().then((s) => {
        if (!cancelled) setSw(s);
      });
      void fetchSchumann().then((s) => {
        if (!cancelled) setSchumann(s);
      });
    };
    tick();
    const id = window.setInterval(tick, 120_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const events = Array.isArray(data?.events) ? data.events : [];
  const swarm = data?.swarm ?? emptyCatalog().swarm;
  const continuum = useMemo(
    () => buildContinuumReport(events, sw, Date.now(), schumann),
    [events, sw, schumann],
  );
  const intensity = useMemo(
    () => classifySwarmIntensity(swarm, events, nodeId),
    [nodeId, events, swarm],
  );

  useEffect(() => {
    if (!events.length && continuum.nEvents === 0) return;
    learnFromObservation({ nodeId, continuum, swarm, schumann });
  }, [nodeId, continuum, swarm, schumann, events.length]);

  const selected = events.find((e) => e.id === selectedId) ?? null;
  const largest = useMemo(
    () =>
      events.length
        ? events.reduce((a, b) =>
            magValue(a.magnitude, -99) >= magValue(b.magnitude, -99) ? a : b,
          )
        : null,
    [events],
  );

  const focusCluster = useCallback((cluster: SwarmCluster) => {
    const topId = cluster?.topEvents?.[0]?.id;
    if (topId) setSelectedId(topId);
    setTab("map");
  }, []);

  const onSelectEvent = useCallback((ev: QuakeEvent | null) => {
    setSelectedId(ev?.id ?? null);
  }, []);

  const toggleQuiet = () => {
    setQuiet((v) => {
      const next = !v;
      setQuietMode(next, "user");
      setQuietSource("user");
      return next;
    });
  };

  const filterActive =
    minMag > 0 || (isIngvGossipNode(nodeId) && maxDepthKm != null && maxDepthKm !== 8);

  const headerCollapsed =
    headerCollapsedUser != null
      ? headerCollapsedUser
      : preferCollapsedChrome(vp, tab === "map" || tab === "supt");

  const toggleHeader = () => {
    const next = !headerCollapsed;
    setHeaderCollapsedUser(next);
    setHeaderCollapsedPref(next);
    if (next) setFiltersOpen(false);
  };

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setChromeH(Math.ceil(el.getBoundingClientRect().height));
    });
    ro.observe(el);
    setChromeH(Math.ceil(el.getBoundingClientRect().height));
    return () => ro.disconnect();
  }, [headerCollapsed, filtersOpen, quiet]);

  useEffect(() => {
    const el = tabsRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setTabsH(Math.ceil(el.getBoundingClientRect().height));
    });
    ro.observe(el);
    setTabsH(Math.ceil(el.getBoundingClientRect().height));
    return () => ro.disconnect();
  }, [tab]);

  const mapHeightPx = mapFillHeightPx(
    vp,
    chromeH + tabsH,
    tab === "map" || tab === "supt" ? 16 : 0,
  );

  return (
    <div className="min-h-dvh overflow-x-hidden bg-background text-foreground">
      <header
        ref={headerRef}
        className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-md"
      >
        <div className="mx-auto flex max-w-[1400px] flex-col gap-1 px-2 py-1.5 sm:px-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <Satellite className="size-3.5 shrink-0 text-accent" aria-hidden />
                <h1 className="min-w-0 text-[13px] font-semibold leading-snug tracking-tight sm:text-[15px]">
                  <span className="block truncate sm:inline">{nodeMonitorTitle(nodeId)}</span>
                </h1>
                {quiet && (
                  <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[10px]">{t(locale, "modeLite")}</Badge>
                )}
              </div>
              {!headerCollapsed && (
                <p className="mt-0.5 truncate pl-5 text-[10px] leading-tight text-muted-foreground sm:text-[11px]">
                  {nodeMonitorSubtitle(node.networkOrder, authority.label.split("(")[0]?.trim() || authority.label)}
                </p>
              )}
              {headerCollapsed && (
                <p className="mt-0.5 truncate pl-5 text-[10px] leading-tight text-muted-foreground">
                  Sun-Earth-Sentinel · #{node.networkOrder}
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
              <SesNetworkBar
                nodeId={nodeId}
                fromSes={fromSes}
                onSelectNode={selectNetworkNode}
                onDismissFromSes={() => setFromSes(false)}
              />
              <div className="flex items-center gap-0.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 min-w-9 px-1.5 font-mono text-[10px]"
                  onClick={toggleLang}
                  title={locale === "it" ? "English" : "Italiano"}
                  aria-label={locale === "it" ? "Switch to English" : "Passa all'italiano"}
                >
                  {locale === "it" ? t(locale, "langToggleEn") : t(locale, "langToggle")}
                </Button>
                <Button type="button" variant={headerCollapsed ? "default" : "ghost"} size="sm" className="h-8 w-8 px-0" onClick={toggleHeader} title={headerCollapsed ? "Expand header" : "Collapse header"} aria-expanded={!headerCollapsed}>
                  {headerCollapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
                </Button>
                <ShareMenu ctx={{ nodeId, windowKey, eii: continuum.eii, rpam: continuum.rpam, rate6h: swarm.rate6h, eventCount: events.length, largestMag: largest ? magValue(largest.magnitude) : null }} />
                {!headerCollapsed && <ThemeToggle />}
                <Button variant={quiet ? "default" : "ghost"} size="sm" onClick={toggleQuiet} className="h-8 min-w-9 px-1.5 font-mono text-[10px]" title={quiet ? t(locale, "quietOn") : t(locale, "quietOff")}>
                  {quiet ? (
                    <>
                      <VolumeX className="size-3.5 sm:mr-0.5" />
                      <span className="hidden sm:inline">{t(locale, "modeLite")}</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="size-3.5 sm:mr-0.5" />
                      <span className="hidden sm:inline">{t(locale, "modeFull")}</span>
                    </>
                  )}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading} className="h-8 w-8 px-0" title={t(locale, "refresh")}>
                  <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
                </Button>
                {!headerCollapsed && (
                  <Button variant={autoRefresh ? "default" : "outline"} size="sm" onClick={() => setAutoRefresh((v) => !v)} className="h-8 min-w-9 px-1.5 font-mono text-[10px]" title="Auto-refresh">
                    {autoRefresh ? "60s" : "Off"}
                  </Button>
                )}
              </div>
            </div>
          </div>

          <PulseStrip continuum={continuum} intensity={intensity} newSincePoll={newSincePoll} rate6h={swarm.rate6h} locale={locale} className="w-full min-w-0 border-0 bg-transparent px-0 py-0" />

          <div className="pt-1">
            <AlertHonestyStrip node={node} locale={locale} compact={headerCollapsed} />
          </div>

          {(isIngvGossipNode(nodeId) || !headerCollapsed) && (
            <div className="pt-1">
              <OfficialDeskStrip nodeId={nodeId} locale={locale} compact />
            </div>
          )}

          {!headerCollapsed && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <div className="flex gap-0.5 overflow-x-auto">
                {WINDOWS.map((w) => (
                  <button key={w.key} type="button" onClick={() => setWindowKey(w.key)} className={cn("min-h-7 min-w-8 rounded-md px-1.5 font-mono text-[11px] tabular-nums transition-colors", windowKey === w.key ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-secondary")}>
                    {w.label}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setFiltersOpen((v) => !v)} className={cn("inline-flex min-h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium", filtersOpen || filterActive ? "border-accent/40 bg-accent/10 text-accent" : "border-border text-muted-foreground hover:bg-secondary hover:text-foreground")}>
                <SlidersHorizontal className="size-3" />
                <span className="hidden sm:inline">Filters</span>
                {filterActive && (
                  <span className="font-mono text-[10px]">
                    {minMag > 0 ? `M≥${minMag}` : ""}
                    {isIngvGossipNode(nodeId) && maxDepthKm != null && maxDepthKm !== 8 ? ` Z≤${maxDepthKm}` : ""}
                  </span>
                )}
                <ChevronDown className={cn("size-3 opacity-70 transition-transform", filtersOpen && "rotate-180")} />
              </button>
            </div>
          )}

          {headerCollapsed && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {WINDOWS.map((w) => (
                <button key={w.key} type="button" onClick={() => setWindowKey(w.key)} className={cn("min-h-6 shrink-0 rounded px-1.5 font-mono text-[10px] tabular-nums", windowKey === w.key ? "bg-muted text-foreground" : "text-muted-foreground")}>
                  {w.label}
                </button>
              ))}
            </div>
          )}

          {!headerCollapsed && filtersOpen && (
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-secondary/25 px-2 py-1.5 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-[10px] uppercase tracking-wider text-muted-foreground">Min M</span>
                {[0, 1, 1.5, 2, 2.5, 3].map((m) => (
                  <button key={m} type="button" onClick={() => setMinMag(m)} className={cn("min-h-7 min-w-8 rounded border px-1.5 font-mono text-[11px] tabular-nums", minMag === m ? "border-fg/30 bg-muted text-foreground" : "border-border text-muted-foreground hover:bg-card")}>
                    {m === 0 ? "All" : m.toFixed(1)}
                  </button>
                ))}
              </div>
              {isIngvGossipNode(nodeId) && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-[10px] uppercase tracking-wider text-muted-foreground">Depth</span>
                  {DEPTH_GATES.map((g) => (
                    <button key={g.label} type="button" onClick={() => setMaxDepthKm(g.km)} className={cn("min-h-7 rounded border px-1.5 font-mono text-[11px] tabular-nums", maxDepthKm === g.km ? "border-fg/30 bg-muted text-foreground" : "border-border text-muted-foreground hover:bg-card")}>
                      {g.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[1400px] min-w-0 overflow-x-hidden px-2 py-1.5 sm:px-4 sm:py-2">
        {offlineBanner && (
          <div className="mb-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-1.5 text-[11px] text-foreground">
            {t(locale, "offline")}
          </div>
        )}

        {loading && events.length === 0 && (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-muted-foreground">
            <RefreshCw className="size-3.5 animate-spin" /> {t(locale, "loading")}
          </div>
        )}

        <RateStrip swarm={swarm} locale={locale} className="mb-2" />

        {tab !== "map" && tab !== "supt" && (
          <section className="mb-2 grid grid-cols-4 gap-1 sm:gap-1.5">
            <Kpi label={t(locale, "events")} value={String(data?.count ?? events.length)} sub={windowKey} />
            <Kpi label={t(locale, "largest")} value={largest ? `M${formatMag(largest.magnitude)}` : "—"} sub={largest ? formatRelativeTime(largest.time) : "—"} danger={!!largest && magValue(largest.magnitude) >= 4} />
            <Kpi label="1h / 6h" value={`${swarm.rate1h} / ${swarm.rate6h}`} sub={`${swarm.rate24h} / 24h · ${swarm.rate7d ?? 0} / 7d`} warn={!!swarm.active} />
            <Kpi label={t(locale, "meanDepth")} value={events.length ? `${swarm.meanDepthKm.toFixed(1)} km` : "—"} sub={`${((swarm.shallowFraction ?? 0) * 100).toFixed(0)}% ${t(locale, "shallowPct")}`} warn={!!swarm.active} />
          </section>
        )}

        {lastError && (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 text-xs">{lastError}</div>
          </div>
        )}

        <div ref={tabsRef} className="mb-2 flex gap-0.5 overflow-x-auto border-b border-border pb-0">
          {tabs.map((tDef) => {
            const Icon = tDef.icon;
            return (
              <button key={tDef.key} type="button" onClick={() => setTab(tDef.key)} className={cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-xs font-medium transition-colors sm:px-3", tab === tDef.key ? "border-accent text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                <Icon className="size-3.5" />{tDef.label}
              </button>
            );
          })}
        </div>

        {tab === "map" && (
          <div className="map-shell @container/map flex flex-col gap-2">
            <Card className="overflow-hidden border-0 shadow-none sm:border sm:shadow-sm">
              <CardHeader className="flex-row items-center justify-between space-y-0 px-1 py-1 sm:px-2">
                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{events.length.toLocaleString()} · {windowKey}</span>
                <div className="flex gap-0.5">
                  {(["time", "depth", "magnitude"] as MapColorMode[]).map((m) => (
                    <button key={m} type="button" onClick={() => setColorMode(m)} className={cn("rounded px-1.5 py-0.5 text-[10px] uppercase", colorMode === m ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-secondary")}>
                      {m === "magnitude" ? "mag" : m}
                    </button>
                  ))}
                </div>
              </CardHeader>
              <CardContent className="p-0 sm:p-1 sm:pt-0">
                <div className="min-h-[280px] w-full" style={{ height: mapHeightPx }}>
                  <OsmEpicenterMap node={node} events={events} selectedId={selectedId} onSelect={onSelectEvent} colorMode={colorMode} stations={stations} showStations={showStations} onToggleStations={() => setShowStations((v) => !v)} />
                </div>
              </CardContent>
            </Card>
            {!quiet && (
              <details className="rounded-lg border border-border bg-card">
                <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted-foreground">{t(locale, "observationLinks")}</summary>
                <div className="border-t border-border p-2"><ObservationLinks nodeId={nodeId} /></div>
              </details>
            )}
          </div>
        )}

        {tab === "supt" && (
          <div className="flex min-w-0 flex-col gap-3">
            <StressMapPanel events={events} node={node} swarm={swarm} height={mapHeightPx} spaceWeather={sw} schumannSnap={schumann} />
            <SuptDetective events={events} node={node} swarm={swarm} hideMap spaceWeather={sw} schumannSnap={schumann} />
          </div>
        )}

        {tab === "depth" && <DepthProfile events={events} node={node} selectedId={selectedId} onSelect={(id) => setSelectedId(id)} />}
        {tab === "timeline" && <TimelineCharts events={events} swarm={swarm} />}
        {tab === "swarm" && (
          <div className={cn("grid gap-3", quiet && nodeId !== "tonga-kermadec" ? "" : "lg:grid-cols-[1.25fr_1fr]")}>
            <SwarmPanel swarm={swarm} events={events} nodeId={nodeId} onSelectCluster={focusCluster} onSelectEventId={setSelectedId} selectedEventId={selectedId} newCount={newSincePoll} />
            <div className="flex flex-col gap-3">
              {nodeId === "tonga-kermadec" && <GeonetVolcanoPanel />}
              {!quiet && <ObservationLinks nodeId={nodeId} />}
            </div>
          </div>
        )}
        {tab === "feeds" && (
          <div className="space-y-4">
            {(nodeId === "campi-flegrei" || nodeId === "vesuvius") && (
              <section className="space-y-2">
                <h3 className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Earth observation · field media
                </h3>
                <div className="grid gap-3 lg:grid-cols-2">
                  <SwirEoPanel nodeId={nodeId} />
                  <SarEoPanel nodeId={nodeId} />
                  {nodeId === "campi-flegrei" ? (
                    <SolfataraNewsPanel />
                  ) : (
                    <div className="rounded-lg border border-dashed border-border bg-secondary/20 p-3 text-[11px] leading-relaxed text-muted-foreground">
                      <p className="font-medium text-foreground">Field video</p>
                      <p className="mt-1">
                        SolfataraNews is scoped to the Phlegraean / Solfatara area (CF node).
                        For Vesuvius, use S2 / S1 products and OV authority links.
                      </p>
                    </div>
                  )}
                </div>
              </section>
            )}
            <section className="space-y-2">
              <h3 className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Live signals</h3>
              <div className="grid gap-3 lg:grid-cols-2">
                <SchumannPanel />
                {nodeId === "tonga-kermadec" ? <GeonetVolcanoPanel expanded /> : !quiet && <GeonetVolcanoPanel />}
              </div>
              {!quiet && <LaicBrief compact />}
            </section>
            <section className="space-y-2">
              <h3 className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Memory · export</h3>
              <EpochLogPanel nodeId={nodeId} continuum={continuum} swarm={swarm} schumann={schumann} density="full" enableLearn={false} />
            </section>
            {!quiet && (
              <details className="rounded-lg border border-border bg-card">
                <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted-foreground">Context library</summary>
                <div className="grid gap-3 border-t border-border p-3 lg:grid-cols-2">
                  <PacificNodePanel />
                  <ObservationLinks nodeId={nodeId} />
                  <div className="lg:col-span-2"><NotionFramework /></div>
                </div>
              </details>
            )}
          </div>
        )}
        {tab === "catalog" && (
          <div className={cn("grid gap-3", quiet ? "" : "lg:grid-cols-[1.5fr_1fr]")}>
            <EventTable events={events} selectedId={selectedId} onSelect={(ev) => setSelectedId(ev.id)} />
            {!quiet && <ObservationLinks nodeId={nodeId} />}
          </div>
        )}

        {tab === "links" && (
          <div className="space-y-3">
            <AlertHonestyStrip node={node} locale={locale} />
            <OfficialDeskStrip nodeId={nodeId} locale={locale} />
            <p className="text-[11px] text-muted-foreground">
              {t(locale, "dataLine")} · {t(locale, "ownership")}
            </p>
            <a
              href={sentinelFocusUrl(nodeId)}
              className="inline-flex min-h-9 items-center text-[12px] font-medium text-accent hover:underline"
            >
              {t(locale, "backToSes")}
            </a>
            {!quiet && (
              <details className="rounded-lg border border-border bg-card">
                <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted-foreground">
                  Extended observation library
                </summary>
                <div className="border-t border-border p-2">
                  <ObservationLinks nodeId={nodeId} />
                </div>
              </details>
            )}
          </div>
        )}

        {selected && (
          <EventDetailDrawer
            event={selected}
            onClose={() => setSelectedId(null)}
            locale={locale}
          />
        )}

        <footer className="mt-4 border-t border-border pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-[10px] leading-snug text-muted-foreground">
          <p className="font-medium text-foreground/80">{t(locale, "emergency")}</p>
          <p className="mt-1">{t(locale, "honesty")}</p>
          <p className="mt-1">{t(locale, "ownership")} · {t(locale, "dataLine")}</p>
        </footer>
      </main>
    </div>
  );
}

function Kpi({ label, value, sub, danger, warn, compact }: { label: string; value: string; sub?: string; danger?: boolean; warn?: boolean; compact?: boolean }) {
  return (
    <div className={cn("rounded-md border", compact ? "px-1.5 py-1 sm:px-2" : "px-2.5 py-1.5", danger && "border-destructive/40 bg-destructive/5", warn && !danger && "border-warn/35 bg-warn/5", !danger && !warn && "border-border bg-card")}>
      <div className="text-[9px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={cn("font-mono font-semibold tabular-nums leading-tight", compact ? "text-sm sm:text-base" : "text-base sm:text-lg")}>{value}</div>
      {sub && !compact && <div className="truncate text-[10px] text-muted-foreground">{sub}</div>}
      {sub && compact && <div className="hidden truncate text-[9px] text-muted-foreground sm:block">{sub}</div>}
    </div>
  );
}
