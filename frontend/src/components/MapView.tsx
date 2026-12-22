import { useEffect, useRef, useState } from "react";
import { Map as MLMap, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type MapLayerMouseEvent } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, FeatureCollection, Polygon } from "geojson";
import type { LatLon, MeetingCandidate, Participant, SolveResult } from "../types/meetup";
import { boundsOf, outerRings } from "../lib/geo";
import { FAIR_ZONE_COLOR, initials, participantColor } from "../lib/palette";

// MapLibre GL JS v6 ships its worker as a separate module; let Vite bundle it.
setWorkerUrl(workerUrl);

const STYLE_URL = (import.meta.env.VITE_MAP_STYLE as string | undefined) ?? "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const LONDON: [number, number] = [-0.118, 51.509];

export interface MapPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Props {
  participants: Participant[];
  result: SolveResult | null;
  candidates: MeetingCandidate[];
  showIsochrones: boolean;
  selectedId: string | null;
  onSelectCandidate: (id: string) => void;
  padding: MapPadding;
  focus: { lat: number; lon: number; key: number } | null;
}

type FC = FeatureCollection;

const EMPTY: FC = { type: "FeatureCollection", features: [] };

function isoFC(result: SolveResult | null, participants: Participant[]): FC {
  if (!result) return EMPTY;
  const idx = new Map(participants.map((p, i) => [p.id, i]));
  return {
    type: "FeatureCollection",
    features: result.isochrones.flatMap((iso) => {
      const color = participantColor(idx.get(iso.participantId) ?? 0);
      return outerRings(iso.geojson).map(
        (ring): Feature<Polygon> => ({ type: "Feature", properties: { color, participantId: iso.participantId }, geometry: { type: "Polygon", coordinates: [ring] } }),
      );
    }),
  };
}

function fairFC(result: SolveResult | null): FC {
  const fz = result?.fairZone;
  if (!fz) return EMPTY;
  return { type: "FeatureCollection", features: [fz as Feature] };
}

export default function MapView({ participants, result, candidates, showIsochrones, selectedId, onSelectCandidate, padding, focus }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [styleError, setStyleError] = useState(false);
  const pMarkers = useRef<Marker[]>([]);
  const cMarkers = useRef<Marker[]>([]);
  const selectRef = useRef(onSelectCandidate);
  selectRef.current = onSelectCandidate;
  const paddingRef = useRef(padding);
  paddingRef.current = padding;

  // init
  useEffect(() => {
    if (!container.current) return;
    let map: MLMap;
    try {
      map = new MLMap({
        container: container.current,
        style: STYLE_URL,
        center: LONDON,
        zoom: 11,
        attributionControl: { compact: true },
      });
    } catch (e) {
      console.error(e);
      setStyleError(true);
      return;
    }
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
    map.on("error", (e) => {
      // Tile/style load errors shouldn't crash the UI.
      console.warn("map error", e?.error?.message ?? e);
    });
    map.on("load", () => {
      map.addSource("isochrones", { type: "geojson", data: EMPTY });
      map.addSource("fairzone", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "isochrones-fill",
        type: "fill",
        source: "isochrones",
        paint: { "fill-color": ["get", "color"], "fill-opacity": 0.12 },
      });
      map.addLayer({
        id: "isochrones-line",
        type: "line",
        source: "isochrones",
        paint: { "line-color": ["get", "color"], "line-width": 1.5, "line-dasharray": [2, 2], "line-opacity": 0.8 },
      });
      map.addLayer({
        id: "fairzone-fill",
        type: "fill",
        source: "fairzone",
        paint: { "fill-color": FAIR_ZONE_COLOR, "fill-opacity": 0.22 },
      });
      map.addLayer({
        id: "fairzone-line",
        type: "line",
        source: "fairzone",
        paint: { "line-color": FAIR_ZONE_COLOR, "line-width": 2.5 },
      });
      map.on("click", "fairzone-fill", (_e: MapLayerMouseEvent) => undefined);
      setReady(true);
    });
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(container.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource("isochrones") as GeoJSONSource | undefined)?.setData(isoFC(result, participants));
    (map.getSource("fairzone") as GeoJSONSource | undefined)?.setData(fairFC(result));
    const vis = showIsochrones ? "visible" : "none";
    for (const id of ["isochrones-fill", "isochrones-line"]) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
  }, [result, participants, showIsochrones, ready]);

  // participant markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    pMarkers.current.forEach((m) => m.remove());
    pMarkers.current = participants.map((p, i) => {
      const el = document.createElement("div");
      el.className = "pp-pin";
      el.style.background = participantColor(i);
      el.textContent = initials(p.name, i);
      el.title = `${p.name ?? `Person ${i + 1}`} · ${p.location.label}`;
      el.setAttribute("aria-label", el.title);
      return new Marker({ element: el }).setLngLat([p.location.lon, p.location.lat]).addTo(map);
    });
  }, [participants]);

  // candidate markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    cMarkers.current.forEach((m) => m.remove());
    cMarkers.current = candidates.map((c, i) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `venue-pin${c.kind !== "venue" ? " is-area" : ""}${selectedId === c.id ? " is-selected" : ""}`;
      el.textContent = String(i + 1);
      el.title = c.name;
      el.setAttribute("aria-label", `${i + 1}. ${c.name}`);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        selectRef.current(c.id);
      });
      return new Marker({ element: el }).setLngLat([c.lon, c.lat]).addTo(map);
    });
  }, [candidates, selectedId]);

  // fit bounds when participants / result change
  const fitKey = participants.map((p) => `${p.location.lat},${p.location.lon}`).join("|") + "#" + (result ? "r" : "");
  useEffect(() => {
    const map = mapRef.current;
    if (!map || participants.length === 0) return;
    const pts: LatLon[] = participants.map((p) => p.location);
    if (result?.fairZone) for (const ring of outerRings(result.fairZone.geometry)) for (const [lon, lat] of ring) pts.push({ lat, lon });
    for (const c of candidates.slice(0, 8)) pts.push({ lat: c.lat, lon: c.lon });
    const b = boundsOf(pts);
    if (!b) return;
    const pad = paddingRef.current;
    map.fitBounds(b, {
      padding: { top: pad.top, bottom: pad.bottom, left: pad.left, right: pad.right },
      maxZoom: 14,
      duration: 600,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // focus on a selected candidate
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    const pad = paddingRef.current;
    map.easeTo({ center: [focus.lon, focus.lat], zoom: Math.max(map.getZoom(), 13.5), padding: pad, duration: 500 });
  }, [focus]);

  return (
    <div className="absolute inset-0">
      <div ref={container} className="h-full w-full" data-testid="map" />
      {styleError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-100 p-6 text-center text-sm text-slate-600">
          The map couldn't be loaded on this device. Lists and travel times still work.
        </div>
      )}
    </div>
  );
}
