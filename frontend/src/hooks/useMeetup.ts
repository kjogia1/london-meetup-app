import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createSession,
  getBackendStatus,
  getSession,
  onBackendStatus,
  patchParticipants,
  patchSession,
  pollSession,
  solve,
  type BackendStatus,
  type SessionHandle,
  STATIC_MODE,
} from "../api/client";
import type { MeetingCandidate, Mode, Objective, Participant, SolveResult } from "../types/meetup";
import { buildShareUrl, buildStaticShareUrl, currentSharePath, encodeShareState, randomRoomId, readShareFragment, readShareFromLocation } from "../lib/shareState";

export const MAX_PARTICIPANTS = 8;

export type SessionKind = "none" | "backend" | "local" | "stateless";

export interface MeetupInput {
  name?: string;
  location: Participant["location"];
  mode: Mode;
}

interface Tokens {
  hostToken?: string;
  tokens: Record<string, string>;
}
const tokenKey = (slug: string) => `meetup.tokens.${slug}`;
function loadTokens(slug: string): Tokens {
  try {
    return JSON.parse(localStorage.getItem(tokenKey(slug)) ?? "null") ?? { tokens: {} };
  } catch {
    return { tokens: {} };
  }
}
function saveTokens(slug: string, t: Tokens) {
  try {
    localStorage.setItem(tokenKey(slug), JSON.stringify(t));
  } catch {
    /* ignore */
  }
}

export function useMeetup(roomId: string | undefined, navigate: (to: string, opts?: { replace?: boolean }) => void) {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [title, setTitle] = useState<string>("");
  const [objective, setObjectiveState] = useState<Objective>("fair");
  /** UTC ISO departure instant; null = Leave now. */
  const [departureTime, setDepartureState] = useState<string | null>(null);
  const [result, setResult] = useState<SolveResult | null>(null);
  const [demo, setDemo] = useState(false);
  const [solving, setSolving] = useState(false);
  const [solveError, setSolveError] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState<boolean>(!!roomId);
  const [notFound, setNotFound] = useState(false);
  const [kind, setKind] = useState<SessionKind>("none");
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>(getBackendStatus());
  const handleRef = useRef<SessionHandle | null>(null);
  const slugRef = useRef<string | undefined>(roomId);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => onBackendStatus(setBackendStatus), []);

  // ---------- Load session for /s/:roomId (or legacy /m/:roomId) ----------
  useEffect(() => {
    slugRef.current = roomId;
    if (!roomId && !STATIC_MODE) {
      setKind("none");
      setLoadingSession(false);
      return;
    }
    if (STATIC_MODE) {
      // Static hosting: the whole meetup lives in the URL (#s=... or ?s=...); no backend session lookup.
      const shared = readShareFromLocation();
      if (shared) {
        setKind("stateless");
        setParticipants(shared.participants);
        if (shared.title) setTitle(shared.title);
        if (shared.objective) setObjectiveState(shared.objective);
        setConfirmedId(shared.confirmedId ?? null);
        setDepartureState(shared.departureTime ?? null);
        if (!shared.participants.length && roomId) setNotFound(false);
      } else if (roomId) {
        setNotFound(true);
        setKind("none");
      } else {
        setKind("none");
      }
      setLoadingSession(false);
      return;
    }
    if (!roomId) {
      setLoadingSession(false);
      return;
    }
    if (loadedFor.current === roomId) {
      // We navigated here ourselves right after creating the session; state is already in memory.
      loadedFor.current = null;
      setLoadingSession(false);
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    setLoadingSession(true);
    setNotFound(false);
    (async () => {
      const frag = readShareFragment();
      try {
        const h = await getSession(roomId, ctrl.signal);
        if (cancelled) return;
        if (h) {
          handleRef.current = h;
          const stored = loadTokens(roomId);
          handleRef.current.tokens = { ...stored.tokens, ...h.tokens };
          handleRef.current.hostToken = h.hostToken ?? stored.hostToken;
          setKind(h.local ? "local" : "backend");
          setParticipants(h.data.participants ?? []);
          setTitle(h.data.session?.title ?? "");
          setObjectiveState(h.data.session?.objective ?? "fair");
          setConfirmedId(h.data.session?.confirmedVenueId ?? null);
          setDepartureState(h.data.session?.departureTime ? new Date(h.data.session.departureTime).toISOString() : null);
          if (h.data.result) setResult(h.data.result);
          return;
        }
      } catch {
        /* fall through to fragment */
      }
      if (cancelled) return;
      if (frag) {
        setKind("stateless");
        setParticipants(frag.participants);
        setTitle(frag.title ?? "");
        setObjectiveState(frag.objective ?? "fair");
        setConfirmedId(frag.confirmedId ?? null);
        setDepartureState(frag.departureTime ?? null);
      } else {
        setNotFound(true);
        setKind("none");
      }
    })().finally(() => {
      if (!cancelled) setLoadingSession(false);
    });
    return () => {
      cancelled = true;
      ctrl.abort();
      setLoadingSession(false);
    };
  }, [roomId]);

  // ---------- Stateless links: keep the URL fragment in sync with local edits ----------
  useEffect(() => {
    if (kind !== "stateless" || (!slugRef.current && !STATIC_MODE)) return;
    const enc = encodeShareState(participants, { title, objective, confirmedId, departureTime });
    const url = STATIC_MODE
      ? `${window.location.pathname}${window.location.search.replace(/([?&])s=[A-Za-z0-9_-]+&?/, "$1").replace(/[?&]$/, "")}#s=${enc}`
      : `${currentSharePath()}${slugRef.current}#s=${enc}`;
    window.history.replaceState(window.history.state, "", url);
  }, [kind, participants, title, objective, confirmedId, departureTime]);

  // ---------- Solve whenever inputs change ----------
  const solveKey = useMemo(
    () => JSON.stringify([participants.map((p) => [p.id, p.location.lat, p.location.lon, p.mode]), objective, departureTime]),
    [participants, objective, departureTime],
  );
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => {
    if (participants.length === 0) {
      setResult(null);
      setSolving(false);
      return;
    }
    const ctrl = new AbortController();
    setSolving(true);
    setSolveError(null);
    const t = setTimeout(async () => {
      try {
        const out = await solve(participants, { objective, departureTime, includeVenues: false }, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setResult(out.result);
        setDemo(out.demo);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setSolveError(e instanceof Error ? e.message : "Could not calculate meeting spots");
      } finally {
        if (!ctrl.signal.aborted) setSolving(false);
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solveKey, retryTick]);

  // ---------- Poll backend sessions for other people's edits ----------
  const versionRef = useRef(0);
  useEffect(() => {
    if (kind !== "backend") return;
    const id = setInterval(async () => {
      const h = handleRef.current;
      if (!h || document.hidden) return;
      const r = await pollSession(h, versionRef.current || h.data.version);
      if (r) {
        versionRef.current = r.version;
        setParticipants(r.participants ?? []);
        if (r.session?.objective) setObjectiveState(r.session.objective);
        if (r.session?.title !== undefined) setTitle(r.session.title ?? "");
        if (r.session && "departureTime" in r.session) setDepartureState(r.session.departureTime ? new Date(r.session.departureTime).toISOString() : null);
        setConfirmedId(r.session?.confirmedVenueId ?? null);
      }
    }, 5000);
    return () => clearInterval(id);
  }, [kind]);

  // ---------- Mutations ----------
  const syncLocalHandle = useCallback((ps: Participant[]) => {
    const h = handleRef.current;
    if (h?.local) {
      try {
        const key = "meetup.localSession." + h.slug;
        const raw = JSON.parse(localStorage.getItem(key) ?? "null");
        if (raw) localStorage.setItem(key, JSON.stringify({ ...raw, participants: ps, version: (raw.version ?? 1) + 1 }));
      } catch {
        /* ignore */
      }
    }
  }, []);

  const addParticipant = useCallback(
    async (input: MeetupInput) => {
      if (participants.length >= MAX_PARTICIPANTS) return;
      const tempId = `tmp_${Math.random().toString(36).slice(2, 8)}`;
      const optimistic: Participant = { id: tempId, name: input.name?.trim() || undefined, location: input.location, mode: input.mode };
      setParticipants((ps) => [...ps, optimistic]);
      const h = handleRef.current;
      if (h) {
        try {
          const r = await patchParticipants(h, { op: "add", participant: { name: optimistic.name, location: input.location, mode: input.mode } });
          versionRef.current = r.version;
          setParticipants(r.participants);
          if (r.issued) {
            h.tokens[r.issued.participantId] = r.issued.editToken;
            saveTokens(h.slug, { hostToken: h.hostToken, tokens: h.tokens });
          }
        } catch {
          setSolveError("Couldn't save to the shared meetup; your change is shown locally only.");
        }
      }
    },
    [participants.length],
  );

  const updateParticipant = useCallback(
    async (id: string, patch: Partial<Pick<Participant, "name" | "location" | "mode">>) => {
      setParticipants((ps) => {
        const next = ps.map((p) => (p.id === id ? { ...p, ...patch, name: patch.name !== undefined ? patch.name.trim() || undefined : p.name } : p));
        syncLocalHandle(next);
        return next;
      });
      const h = handleRef.current;
      if (h && !h.local) {
        try {
          const r = await patchParticipants(h, { op: "update", id, editToken: h.tokens[id] ?? h.hostToken, patch });
          versionRef.current = r.version;
          setParticipants(r.participants);
        } catch {
          setSolveError("Couldn't save that change to the shared meetup.");
        }
      }
    },
    [syncLocalHandle],
  );

  const removeParticipant = useCallback(
    async (id: string) => {
      setParticipants((ps) => {
        const next = ps.filter((p) => p.id !== id);
        syncLocalHandle(next);
        return next;
      });
      const h = handleRef.current;
      if (h && !h.local) {
        try {
          const r = await patchParticipants(h, { op: "remove", id, editToken: h.tokens[id] ?? h.hostToken });
          versionRef.current = r.version;
          setParticipants(r.participants);
        } catch {
          setSolveError("Couldn't remove that person from the shared meetup.");
        }
      }
    },
    [syncLocalHandle],
  );

  const setObjective = useCallback(async (o: Objective) => {
    setObjectiveState(o);
    const h = handleRef.current;
    if (h) {
      try {
        await patchSession(h, { objective: o });
      } catch {
        /* non-fatal */
      }
    }
  }, []);

  const setDepartureTime = useCallback(async (iso: string | null) => {
    setDepartureState(iso);
    const h = handleRef.current;
    if (h) {
      try {
        await patchSession(h, { departureTime: iso });
      } catch {
        /* non-fatal */
      }
    }
  }, []);

  const confirmCandidate = useCallback(async (id: string | null) => {
    setConfirmedId(id);
    const h = handleRef.current;
    if (h) {
      try {
        await patchSession(h, { status: id ? "confirmed" : "planning", confirmedVenueId: id });
      } catch {
        /* non-fatal */
      }
    }
  }, []);

  /** Creates a shareable session (backend, else browser-local) and navigates to /s/:slug. Returns the share URL. */
  const createLink = useCallback(
    async (seed?: Participant[]): Promise<string> => {
      if (STATIC_MODE) {
        // Static hosting: embed the meetup in the URL fragment on this page; no session is created.
        const ps = seed ?? participants;
        if (seed) setParticipants(seed);
        setKind("stateless");
        const enc = encodeShareState(ps, { title, objective, departureTime, confirmedId });
        const url = buildStaticShareUrl(enc);
        window.history.replaceState(window.history.state, "", `${window.location.pathname}#s=${enc}`);
        return url;
      }
      if (slugRef.current && kind !== "none") return getShareUrl();
      const ps = seed ?? participants;
      if (seed) setParticipants(seed);
      let slug: string;
      let stateless = false;
      try {
        const h = await createSession({
          title: title || null,
          objective,
          departureTime,
          participants: ps.map((p) => ({ name: p.name, location: p.location, mode: p.mode })),
        });
        handleRef.current = h;
        slug = h.slug;
        setKind(h.local ? "local" : "backend");
        stateless = h.local; // local sessions only exist on this device, so also embed state in the link
        if (h.data.participants.length) setParticipants(h.data.participants);
        saveTokens(slug, { hostToken: h.hostToken, tokens: h.tokens });
      } catch {
        slug = randomRoomId();
        stateless = true;
        setKind("stateless");
      }
      loadedFor.current = slug;
      slugRef.current = slug;
      const enc = stateless ? encodeShareState(ps, { title, objective, departureTime }) : null;
      navigate(`/s/${slug}${enc ? `#s=${enc}` : ""}`);
      return buildShareUrl(slug, enc);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [participants, title, objective, departureTime, kind, navigate],
  );

  const getShareUrl = useCallback((): string => {
    const slug = slugRef.current;
    if (STATIC_MODE) return buildStaticShareUrl(encodeShareState(participants, { title, objective, confirmedId, departureTime }));
    if (!slug) return window.location.href;
    if (kind === "backend") return buildShareUrl(slug, null);
    return buildShareUrl(slug, encodeShareState(participants, { title, objective, confirmedId, departureTime }));
  }, [kind, participants, title, objective, confirmedId, departureTime]);

  const loadDemo = useCallback(
    async (people: Array<{ name: string; label: string; lat: number; lon: number; mode: Mode }>) => {
      const ps: Participant[] = people.map((d, i) => ({
        id: `demo_${i + 1}`,
        name: d.name,
        location: { lat: d.lat, lon: d.lon, label: d.label },
        mode: d.mode,
      }));
      if (slugRef.current && kind !== "none") {
        setParticipants(ps);
      } else {
        await createLink(ps);
      }
    },
    [createLink, kind],
  );

  const candidates: MeetingCandidate[] = result?.candidates ?? [];
  const confirmed = confirmedId ? candidates.find((c) => c.id === confirmedId) ?? null : null;

  return {
    participants,
    title,
    setTitle,
    objective,
    setObjective,
    departureTime,
    setDepartureTime,
    result,
    candidates,
    demo,
    solving,
    solveError,
    retry: () => setRetryTick((t) => t + 1),
    loadingSession,
    notFound,
    kind,
    backendStatus,
    confirmedId,
    confirmed,
    confirmCandidate,
    addParticipant,
    updateParticipant,
    removeParticipant,
    createLink,
    getShareUrl,
    loadDemo,
  };
}
