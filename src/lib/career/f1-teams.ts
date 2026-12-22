/** Fictional F1 teams used by career mode, paired across the 22-car field. */
export const F1_TEAMS = [
  { id: "aurora", name: "Aurora GP", teamColorHex: "#ff8000", liveryId: "grid26_papaya", rb22SkinId: "mclaren" },
  { id: "apex", name: "Apex Motorsport", teamColorHex: "#ee1a10", liveryId: "grid26_rosso", rb22SkinId: "ferrari" },
  { id: "northstar", name: "Northstar Racing", teamColorHex: "#27f4d2", liveryId: "grid26_silver", rb22SkinId: "mercedes" },
  { id: "vertex", name: "Vertex GP", teamColorHex: "#636af4", liveryId: "grid26_cobalt", rb22SkinId: "williams" },
  { id: "vanguard", name: "Vanguard Racing", teamColorHex: "#b6babd", liveryId: "grid26_titanium", rb22SkinId: "aston-martin" },
  { id: "solstice", name: "Solstice Motorsport", teamColorHex: "#109e75", liveryId: "grid26_emerald", rb22SkinId: "red-bull" },
  { id: "meridian", name: "Meridian GP", teamColorHex: "#ff87bc", liveryId: "grid26_bleu", rb22SkinId: "alpine" },
  { id: "phoenix", name: "Phoenix Racing", teamColorHex: "#38a6ff", liveryId: "grid26_royal", rb22SkinId: "racing-bulls" },
  { id: "asterion", name: "Asterion F1", teamColorHex: "#e2bc42", liveryId: "grid26_crest", rb22SkinId: "audi" },
  { id: "carbon", name: "Carbon Works", teamColorHex: "#eef2f6", liveryId: "grid26_bianco", rb22SkinId: "haas" },
  { id: "titan", name: "Titan Motorsport", teamColorHex: "#dc4468", liveryId: "grid26_carbon", rb22SkinId: "cadillac" },
] as const;

export type F1TeamId = (typeof F1_TEAMS)[number]["id"];

export const f1TeamById = (id: F1TeamId | undefined) => F1_TEAMS.find((team) => team.id === id);
