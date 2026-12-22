/** Environment-driven configuration. Everything has a zero-cost default. */
export interface Config {
  port: number;
  host: string;
  dbPath: string;
  publicBaseUrl: string | null;
  corsOrigins: string[];
  /** "auto" = use Valhalla/TfL when reachable, fall back to estimates. "offline" = never call external providers (tests). */
  providerMode: "auto" | "offline";
  valhallaUrl: string;
  valhallaTimeoutMs: number;
  orsBaseUrl: string;
  orsApiKey: string | null;
  orsTimeoutMs: number;
  orsMatrixDailyQuota: number;
  orsIsochroneDailyQuota: number;
  staticDir: string | null;
  tflBaseUrl: string;
  tflAppKey: string | null;
  tflTimeoutMs: number;
  tflMaxConcurrency: number;
  tflRatePerSec: number;
  tflDailyQuota: number;
  /** Max uncached TfL journey calls per solve (protects the free quota on cold caches). */
  tflMaxCallsPerSolve: number;
  /** Max wall-clock ms spent on live TfL calls per solve before falling back to estimates. */
  tflSolveTimeBudgetMs: number;
  photonBaseUrl: string;
  photonTimeoutMs: number;
  photonDailyQuota: number;
  userAgent: string;
  rateLimitPerMin: number;
  solveRateLimitPerMin: number;
  geocodeRateLimitPerMin: number;
  logLevel: string;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: num(env.PORT, 3000),
    host: env.HOST ?? "0.0.0.0",
    dbPath: env.DB_PATH ?? new URL("../data/meetup.sqlite", import.meta.url).pathname,
    publicBaseUrl: env.PUBLIC_BASE_URL ?? null,
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    providerMode: env.PROVIDER_MODE === "offline" ? "offline" : "auto",
    valhallaUrl: (env.VALHALLA_URL ?? "http://localhost:8002").replace(/\/$/, ""),
    valhallaTimeoutMs: num(env.VALHALLA_TIMEOUT_MS, 6000),
    orsBaseUrl: (env.ORS_BASE_URL ?? "https://api.openrouteservice.org").replace(/\/$/, ""),
    orsApiKey: env.ORS_API_KEY || null,
    orsTimeoutMs: num(env.ORS_TIMEOUT_MS, 6000),
    orsMatrixDailyQuota: num(env.ORS_MATRIX_DAILY_QUOTA, 450),
    orsIsochroneDailyQuota: num(env.ORS_ISOCHRONE_DAILY_QUOTA, 450),
    staticDir: env.STATIC_DIR ?? new URL("../../frontend/dist", import.meta.url).pathname,
    tflBaseUrl: (env.TFL_BASE_URL ?? "https://api.tfl.gov.uk").replace(/\/$/, ""),
    tflAppKey: env.TFL_APP_KEY || null,
    tflTimeoutMs: num(env.TFL_TIMEOUT_MS, 6000),
    tflMaxConcurrency: num(env.TFL_MAX_CONCURRENCY, 6),
    tflRatePerSec: num(env.TFL_RATE_PER_SEC, 6),
    tflDailyQuota: num(env.TFL_DAILY_QUOTA, 20000),
    tflMaxCallsPerSolve: num(env.TFL_MAX_CALLS_PER_SOLVE, 28),
    tflSolveTimeBudgetMs: num(env.TFL_SOLVE_TIME_BUDGET_MS, 18000),
    photonBaseUrl: (env.PHOTON_BASE_URL ?? "https://photon.komoot.io").replace(/\/$/, ""),
    photonTimeoutMs: num(env.PHOTON_TIMEOUT_MS, 4000),
    photonDailyQuota: num(env.PHOTON_DAILY_QUOTA, 5000),
    userAgent: env.OUTBOUND_USER_AGENT ?? "MeetupApp-London/0.1 (non-commercial prototype; contact: project owner)",
    rateLimitPerMin: num(env.RATE_LIMIT_PER_MIN, 120),
    solveRateLimitPerMin: num(env.SOLVE_RATE_LIMIT_PER_MIN, 15),
    geocodeRateLimitPerMin: num(env.GEOCODE_RATE_LIMIT_PER_MIN, 40),
    logLevel: env.LOG_LEVEL ?? "info",
  };
}
