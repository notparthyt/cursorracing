import { SITE_URL } from "./site";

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
export const HOSTED_ORIGIN = SITE_URL;

const hostedListed = (id: string): boolean => HOSTED_LISTED && (HOSTED_ALLOW === null || HOSTED_ALLOW.has(id));

/** Cars with models and sounds checked into this conversion build */
export const REPO_CAR_IDS: ReadonlySet<string> = new Set(["hyper-rb22", "amg-gt3", "bmw-m4-gt3", "lc-lmdh", "bugatti-bolide", "shifter-kart", "formula-renault-35", "f1-2007"]);

/** Circuits shipped by either side of this integration */
export const REPO_TRACK_IDS: ReadonlySet<string> = new Set([
  "carla_town13_slice",
  "abu_dhabi_2024",
  "bahrain_2027",
  "cota_reboot_gp",
  "hungaroring_2024",
  "interlagos_vhe",
  "istanbul_park_2021",
  "melbourne_gpk_2022",
  "melbourne_f1_2025",
  "mexico_city_2023",
  "miami_2023",
  "montreal_2022",
  "montreal_f1_alpha_037",
  "nurburgring_24h",
  "nurburgring_nordschleife_fn",
  "silverstone_o21_2024",
  "jeddah_nukedrop_2024",
  "las_vegas_f1_2024",
  "singapore_f1_2023",
  "suzuka_2026",
  "singapore_2020",
  "zandvoort_euroracers",
  "baku_f1_2022",
  "jeddah_f1_2024",
  "las_vegas",
  "monaco",
  "mexico_city",
  "lusail",
  "melbourne",
  "cota",
  "nurburgring_gp_2016",
  "silverstone_2024",
  "nurburgring_nordschleife",
  "madrid_2026",
  "monza_f1_2023",
  "interlagos_f1_2023",
  "yas_marina_2021",
  "shanghai_blckbox_2021",
  "monaco_asw_2022",
  "sepang_chq_2026",
  "spa_fenryr_2025",
]);

/** Tracks not uploaded to the hosted asset store remain available only in non-hosted builds. */
const HOSTED_EXCLUDED_TRACK_IDS: ReadonlySet<string> = new Set([
  "singapore_2020",
  "zandvoort_euroracers",
  "baku_f1_2022",
  "jeddah_f1_2024",
  "las_vegas",
  "monaco",
  "mexico_city",
  "lusail",
  "melbourne",
  "cota",
  "nurburgring_nordschleife",
  "madrid_2026",
  "monza_f1_2023",
  "interlagos_f1_2023",
  "yas_marina_2021",
  "shanghai_blckbox_2021",
  "monaco_asw_2022",
  "sepang_chq_2026",
  "spa_fenryr_2025",
]);

/** Whether this copy lists a car */
export const carListed = (id: string): boolean =>
  HOSTED_ALLOW === null ? REPO_CAR_IDS.has(id) || hostedListed(id) : hostedListed(id);

/** Whether this copy lists a circuit */
export const trackListed = (id: string): boolean => {
  if (TRACK_ALLOW !== null) return TRACK_ALLOW.has(id);
  if (HOSTED_EXCLUDED_TRACK_IDS.has(id)) return !HOSTED_LISTED && REPO_TRACK_IDS.has(id);
  return HOSTED_ALLOW === null ? REPO_TRACK_IDS.has(id) || hostedListed(id) : hostedListed(id);
};
