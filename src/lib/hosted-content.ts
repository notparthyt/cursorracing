/**
 * Content this copy can list. Repository-local conversions remain available in dev builds, while hosted builds list
 * the licensed hosted catalogue and can narrow it for store builds with NEXT_PUBLIC_HOSTED_ALLOW.
 */
const HOSTED_LISTED = process.env.NEXT_PUBLIC_HOSTED_CONTENT === "1";
const TRACK_ALLOW: ReadonlySet<string> | null = process.env.NEXT_PUBLIC_TRACK_ALLOW
  ? new Set(process.env.NEXT_PUBLIC_TRACK_ALLOW.split(",").map((id) => id.trim()).filter(Boolean))
  : null;

/**
 * With hosted content enabled, an allowlist (comma-separated car and circuit ids) lists only cleared hosted content.
 * The App Store build sets this in apple/build-web.mjs.
 */
const HOSTED_ALLOW: ReadonlySet<string> | null = process.env.NEXT_PUBLIC_HOSTED_ALLOW
  ? new Set(process.env.NEXT_PUBLIC_HOSTED_ALLOW.split(",").map((id) => id.trim()).filter(Boolean))
  : null;

/** Hosted files outside the allowlist are not guaranteed cleared for this build. */
export const HOSTED_CONTENT = HOSTED_LISTED && HOSTED_ALLOW === null;

/** The site that serves hosted cars and circuits */
export const HOSTED_ORIGIN = "https://librecorsa.org";

const hostedListed = (id: string): boolean => HOSTED_LISTED && (HOSTED_ALLOW === null || HOSTED_ALLOW.has(id));

/** Cars with models and sounds checked into this conversion build */
export const REPO_CAR_IDS: ReadonlySet<string> = new Set(["lc26", "hyper-rb22"]);

/** Circuits shipped by either side of this integration */
export const REPO_TRACK_IDS: ReadonlySet<string> = new Set([
  "rwanda_official_short",
  "rwanda_official",
  "singapore_2020",
  "speedvegas",
  "zandvoort_euroracers",
  "baku_f1_2022",
  "jeddah_f1_2024",
  "las_vegas",
  "monaco",
  "mexico_city",
  "lusail",
  "melbourne",
  "cota",
  "madrid_2026",
  "monza_f1_2023",
  "interlagos_f1_2023",
  "yas_marina_2021",
  "shanghai_blckbox_2021",
  "monaco_asw_2022",
  "sepang_chq_2026",
  "spa_fenryr_2025",
]);

/** The conversion-only car and tracks have not been uploaded to the hosted asset store. */
const PRIVATE_LOCAL_CAR_IDS: ReadonlySet<string> = new Set(["hyper-rb22"]);
const HOSTED_EXCLUDED_TRACK_IDS: ReadonlySet<string> = new Set([
  "singapore_2020",
  "speedvegas",
  "zandvoort_euroracers",
  "baku_f1_2022",
  "jeddah_f1_2024",
  "las_vegas",
  "monaco",
  "mexico_city",
  "lusail",
  "melbourne",
  "cota",
  "madrid_2026",
  "monza_f1_2023",
  "interlagos_f1_2023",
  "yas_marina_2021",
  "shanghai_blckbox_2021",
  "monaco_asw_2022",
  "sepang_chq_2026",
  "spa_fenryr_2025",
]);

/**
 * What `npm run dev` lists beyond repository content. The dev server fetches hosted files when absent locally; this
 * development-only list is never included in a production build.
 */
const DEV_LISTED_IDS: ReadonlySet<string> = new Set(
  process.env.NODE_ENV === "development" ? ["rwanda_official_short", "rwanda_official", "lc26", "lc25"] : []
);

const repoOrDevCar = (id: string): boolean => REPO_CAR_IDS.has(id) || DEV_LISTED_IDS.has(id);
const repoOrDevTrack = (id: string): boolean => REPO_TRACK_IDS.has(id) || DEV_LISTED_IDS.has(id);

/** Whether this copy lists a car */
export const carListed = (id: string): boolean => {
  if (PRIVATE_LOCAL_CAR_IDS.has(id)) return !HOSTED_LISTED && repoOrDevCar(id);
  return HOSTED_ALLOW === null ? repoOrDevCar(id) || hostedListed(id) : hostedListed(id);
};

/** Whether this copy lists a circuit */
export const trackListed = (id: string): boolean => {
  if (TRACK_ALLOW !== null) return TRACK_ALLOW.has(id);
  if (HOSTED_EXCLUDED_TRACK_IDS.has(id)) return !HOSTED_LISTED && repoOrDevTrack(id);
  return HOSTED_ALLOW === null ? repoOrDevTrack(id) || hostedListed(id) : hostedListed(id);
};
