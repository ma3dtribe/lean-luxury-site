
const ESPN_ENDPOINT = "https://ma3dtribe.com/.netlify/functions/zoo-gm-espn";

// -----------------------------------------------------------------------------
// ZOO GM INTELLIGENCE SOURCES
// X/RSS.app has been retired. These sources now provide the live-news and
// weekly-analysis layer that feeds the same Zoo GM decision engine.
// Stability mode: live runtime scraping is limited to NBC + FantasyPros player news.
// Weekly IDP articles stay configured as reference inputs and your expert rankings remain active.
// -----------------------------------------------------------------------------
const INTELLIGENCE_SOURCES = [
  {
    key: "nbcsports",
    label: "NBC Sports Rotoworld",
    url: "https://www.nbcsports.com/fantasy/football/player-news",
    type: "PLAYER_NEWS",
    enabled: true
  },
  {
    key: "fantasypros",
    label: "FantasyPros Player News",
    url: "https://www.fantasypros.com/nfl/player-news.php",
    type: "PLAYER_NEWS",
    enabled: true
  },
  {
    key: "footballguys",
    label: "Footballguys IDP",
    url: process.env.ZOO_GM_FOOTBALLGUYS_URL ||
      "https://www.footballguys.com/article/2026-idp-start-sit-studs-duds-week01",
    type: "WEEKLY_IDP",
    enabled: false
  },
  {
    key: "fantasypros_idp",
    label: "FantasyPros IDP Start/Sit",
    url: process.env.ZOO_GM_FANTASYPROS_IDP_URL ||
      "https://www.fantasypros.com/2026/09/fantasy-football-idp-start-sit-lineup-advice-week-1-2026/",
    type: "WEEKLY_IDP",
    enabled: false
  },
  {
    key: "si_idp",
    label: "SI Fantasy IDP Rankings",
    url: process.env.ZOO_GM_SI_IDP_URL ||
      "https://www.si.com/onsi/fantasy/rankings/fantasy-football-idp-rankings-week-1-arvell-reese-raises-intrigue-with-dl-lb-eligibility",
    type: "WEEKLY_IDP_RANKINGS",
    enabled: false
  }
];

// Optional: later we can point this at a JSON file generated from your weekly
// Jamey / Heath / Fabiano / ESPN / FantasyPros rankings without changing this
// function again.
const EXPERT_RANKINGS_URL = process.env.ZOO_GM_EXPERT_RANKINGS_URL || "";

// Live ranking pages supplied for Zoo GM. These are fetched in parallel with
// short timeouts and reduced to only players who can affect a Zoo decision.
const EXPERT_RANKING_SOURCES = [
  {
    key: "jamey",
    name: "Jamey Eisenberg",
    cbsExpertSlug: "jamey-eisenberg",
    positions: ["QB", "RB", "WR", "TE", "K"]
  },
  {
    key: "heath",
    name: "Heath Cummings",
    cbsExpertSlug: "heath-cummings",
    positions: ["QB", "RB", "WR", "TE", "K"]
  },
  {
    key: "fabiano",
    name: "Michael Fabiano",
    dynamicWeekPages: true,
    positions: ["QB", "RB", "WR", "TE", "K"]
  },
  {
    key: "espn_rankings",
    name: "ESPN",
    dynamicWeekPages: true,
    positions: ["QB", "RB", "WR", "TE"]
  },
  {
    key: "ffc_rankings",
    name: "Fantasy Football Calculator",
    dynamicWeekPages: true,
    positions: ["QB", "RB", "WR", "TE", "K"]
  }
];

// Manual fallback remains available if a ranking page changes its markup.
const INLINE_WEEKLY_EXPERT_RANKINGS = {
  week: 1,
  experts: []
};

const EXPECTED_EXPERTS = [
  "Jamey Eisenberg",
  "Heath Cummings",
  "Michael Fabiano",
  "ESPN",
  "Fantasy Football Calculator"
];

const FANTASYPROS_API_KEY = process.env.FANTASYPROS_API_KEY || "";

// -----------------------------------------------------------------------------
// PERFORMANCE CACHE
// Netlify may reuse a warm function instance. Keep short-lived news and response
// caches plus a longer weekly-ranking cache so repeated dashboard opens do not
// re-download/re-parse the same large pages. These are best-effort only; a cold
// start still works normally.
// -----------------------------------------------------------------------------
const RUNTIME_CACHE = {
  finalResponse: null,
  finalResponseAt: 0,
  sourcePages: new Map(),
  expertRankings: new Map(),
  fantasyProsApi: { value: null, at: 0 }
};

const PLAYER_ALIAS_CACHE = new Map();
const CATALOG_NAME_INDEX_CACHE = new WeakMap();
const CACHE_TTL = Object.freeze({
  finalResponseMs: 45 * 1000,
  playerNewsMs: 90 * 1000,
  expertRankingsMs: 15 * 60 * 1000,
  fantasyProsApiMs: 90 * 1000
});

function cacheFresh(at = 0, ttlMs = 0) {
  return Boolean(at) && (Date.now() - at) < ttlMs;
}

const URGENT_KEYWORDS = [
  "ruled out", "did not practice", "limited practice", "full practice", "practicing", "practiced",
  "injured reserve", "inactive", "injured", "injury", "questionable",
  "doubtful", "waived", "released", "cut", "traded", "trade",
  "suspended", "starter", "starting", "benched", "depth chart",
  "snap", "snaps", "role", "workload"
];

const FANTASY_KEYWORDS = [
  "fantasy", "injury", "practice", "practicing", "practiced", "inactive", "starter", "starting",
  "depth chart", "snap", "snaps", "target", "targets", "carry",
  "carries", "touches", "routes", "route participation", "red zone",
  "goal line", "waiver", "waivers", "free agent", "trade", "traded",
  "released", "waived", "rb", "wr", "qb", "te", "lb", "dl", "cb",
  "safety", "idp"
];

const EVENT_RULES = [
  [
    "INACTIVE",
    [
      "inactive",
      "will not play",
      "ruled out",
      "not expected to play"
    ]
  ],
  [
    "INJURY",
    [
      "injury",
      "injured",
      "injured reserve",
      "concussion",
      "hamstring",
      "ankle",
      "knee",
      "shoulder",
      "groin",
      "foot",
      "calf",
      "back injury"
    ]
  ],
  [
    "PRACTICE",
    [
      "did not practice",
      "limited practice",
      "full practice",
      "practice participation",
      "returned to practice",
      "missed practice",
      "practicing",
      "practiced",
      "participating in practice",
      "back at practice",
      "working at practice",
      "full participant",
      "limited participant",
      "returned to drills",
      "back on the field"
    ]
  ],
  [
    "TRANSACTION",
    [
      "waived",
      "released",
      "cut",
      "traded",
      "trade",
      "signed",
      "signing",
      "claimed",
      "activated",
      "elevated",
      "suspended"
    ]
  ],
  [
    "DEPTH_CHART",
    [
      "depth chart",
      "starter",
      "starting",
      "benched",
      "backup",
      "rb1",
      "rb2",
      "wr1",
      "wr2",
      "wr3",
      "te1",
      "qb1",
      "first team",
      "second team"
    ]
  ],
  [
    "ROLE_WORKLOAD",
    [
      "snap",
      "snaps",
      "role",
      "workload",
      "touches",
      "carries",
      "targets",
      "routes",
      "route participation",
      "goal line",
      "red zone",
      "third down",
      "two minute",
      "committee",
      "hot hand",
      "split",
      "featured",
      "every down"
    ]
  ],
  [
    "PERFORMANCE_ANALYSIS",
    [
      "film",
      "breakdown",
      "analysis",
      "efficiency",
      "yards per route",
      "yards after contact",
      "pressure rate",
      "target share",
      "air yards",
      "usage"
    ]
  ],
  [
    "FANTASY_STRATEGY",
    [
      "draft a",
      "mock draft",
      "draft strategy",
      "best ball",
      "adp",
      "ranking",
      "rankings",
      "sleepers",
      "start sit",
      "start/sit"
    ]
  ],
  [
    "PROMO_NOISE",
    [
      "new episode",
      "live tonight",
      "subscribe",
      "podcast",
      "giveaway",
      "merch",
      "tickets",
      "watch live",
      "join me",
      "sponsor"
    ]
  ]
];

const ACTIONABLE_EVENTS = new Set([
  "INACTIVE",
  "INJURY",
  "PRACTICE",
  "TRANSACTION",
  "DEPTH_CHART",
  "ROLE_WORKLOAD"
]);

const SOURCE_TIER_1 = new Set([
  "rapsheet",
  "adamschefter",
  "tompelissero",
  "jfowlerespn",
  "mysportsupdate",
  "schultz_report"
]);

const SOURCE_TIER_2 = new Set([
  "aaronwilson_nfl",
  "john_keim",
  "toddarcher",
  "davbirkett",
  "davebirkett",
  "nick_underhill",
  "jourdanrodrigue",
  "victafur",
  "mikeklis9news",
  "danielrpopper",
  "bynatetaylor",
  "miaobrientv",
  "holderstephen",
  "richcimini",
  "mikereiss",
  "adamjahns",
  "josephperson",
  "joebuscaglia",
  "jeffzrebiec",
  "joshtheathletic",
  "andyhermannfl",
  "colton_pouncy",
  "nickkosmider",
  "jonmachota",
  "marykaycabot",
  "pauldehnerjr",
  "john_shipley",
  "romeovillekid",
  "paulkuharskynfl",
  "salsports",
  "dorlandoled",
  "cardschatter",
  "zbrem",
  "zberm",
  "gerrydulac",
  "mattbarrows",
  "mikedugar",
  "gregauman",
  "scott7news",
  "gbellseattle"
]);

const SOURCE_TIER_FANTASY = new Set([
  "nbcsports",
  "fantasypros",
  "fantasypros_idp",
  "footballguys",
  "si_idp",
  "fantasypts",
  "fantasypros",
  "fantasyproshub",
  "establishtherun",
  "scottbarrettdfb",
  "mikeclaynfl",
  "lateroundqb",
  "dwainmcfarland",
  "pff_fantasy",
  "mbfantasylife",
  "underdognfl",
  "footballguys",
  "football_guys",
  "michael_fabiano",
  "michaelfabiano",
  "drjessemorse",
  "jmthrivept",
  "lordreebs"
]);

const SOURCE_TIER_IDP = new Set([
  "idp_macri",
  "idpgodfather",
  "theidptipster",
  "downwithidp",
  "idpnation",
  "theidpshow",
  "idp_plus",
  "idphunter",
  "realidphunter",
  "hitstick",
  "dhananizain",
  "mike_woellert",
  "johnpnorton"
]);

const NFL_TEAM_ALIASES = {
  ARI: ["arizona cardinals", "cardinals"],
  ATL: ["atlanta falcons", "falcons"],
  BAL: ["baltimore ravens", "ravens"],
  BUF: ["buffalo bills", "bills"],
  CAR: ["carolina panthers", "panthers"],
  CHI: ["chicago bears", "bears"],
  CIN: ["cincinnati bengals", "bengals"],
  CLE: ["cleveland browns", "browns"],
  DAL: ["dallas cowboys", "cowboys"],
  DEN: ["denver broncos", "broncos"],
  DET: ["detroit lions", "lions"],
  GB: ["green bay packers", "packers"],
  HOU: ["houston texans", "texans"],
  IND: ["indianapolis colts", "colts"],
  JAC: ["jacksonville jaguars", "jaguars", "jags"],
  JAX: ["jacksonville jaguars", "jaguars", "jags"],
  KC: ["kansas city chiefs", "chiefs"],
  LV: ["las vegas raiders", "raiders"],
  LAC: ["los angeles chargers", "chargers"],
  LAR: ["los angeles rams", "rams"],
  MIA: ["miami dolphins", "dolphins"],
  MIN: ["minnesota vikings", "vikings"],
  NE: ["new england patriots", "patriots", "pats"],
  NO: ["new orleans saints", "saints"],
  NYG: ["new york giants", "giants"],
  NYJ: ["new york jets", "jets"],
  PHI: ["philadelphia eagles", "eagles"],
  PIT: ["pittsburgh steelers", "steelers"],
  SEA: ["seattle seahawks", "seahawks"],
  SF: ["san francisco 49ers", "49ers", "niners"],
  TB: ["tampa bay buccaneers", "buccaneers", "bucs"],
  TEN: ["tennessee titans", "titans"],
  WAS: ["washington commanders", "commanders"]
};

const POSITION_ALIASES = {
  QB: [" qb ", "qb1", "qb2", "quarterback"],
  RB: [" rb ", "rb1", "rb2", "rb3", "running back", "backfield"],
  WR: [
    " wr ",
    "wr1",
    "wr2",
    "wr3",
    "wide receiver",
    "receiver room"
  ],
  TE: [" te ", "te1", "te2", "tight end"],
  LB: [" lb ", "linebacker"],
  DL: [" dl ", "defensive line", "edge rusher", "edge"],
  CB: [" cb ", "cornerback", "nickel"],
  S: [" safety ", " saf ", "free safety", "strong safety"]
};

// -----------------------------------------------------------------------------
// LFL STATIC LEAGUE INTELLIGENCE
// These values come from the league's fixed roster/scoring rules plus the
// 2023-2025 positional scoring history supplied for Zoo GM. They are static on
// purpose; live ESPN calls are reserved for roster/waiver/news information.
// -----------------------------------------------------------------------------
const LFL_CONFIG = {
  leagueSize: 10,
  rosterSize: 20,
  starters: 14,
  bench: 6,
  ir: 2,

  startingSlots: {
    QB: 1,
    RB: 2,
    RB_WR: 1,
    WR: 2,
    TE: 1,
    LB: 3,
    DL: 1,
    CB: 1,
    S: 1,
    K: 1
  },

  // Preferred 20-man Zoo construction. This deliberately spends bench spots
  // on RB/WR/LB rather than duplicating one-starter positions.
  preferredRosterCounts: {
    QB: 1,
    RB: 5,
    WR: 4,
    TE: 1,
    LB: 5,
    DL: 1,
    CB: 1,
    S: 1,
    K: 1
  },

  // LFL-specific position profiles. starterDemand reflects how many lineup spots a
  // position can realistically fill; scoringLeverage reflects how strongly the
  // league's custom scoring can reward difference-makers at that position.
  positionProfiles: {
    QB: { scarcity: 42, market: 38, benchBias: -18, starterDemand: 34, scoringLeverage: 62, historicalAvg: [44.98, 47.0, 44.09] },
    RB: { scarcity: 100, market: 100, benchBias: 20, starterDemand: 92, scoringLeverage: 92, historicalAvg: [38.79, 40.0, 40.15] },
    WR: { scarcity: 80, market: 82, benchBias: 14, starterDemand: 88, scoringLeverage: 90, historicalAvg: [37.55, 37.0, 35.81] },
    TE: { scarcity: 48, market: 42, benchBias: -16, starterDemand: 38, scoringLeverage: 58, historicalAvg: [28.57, 30.0, 29.48] },
    LB: { scarcity: 88, market: 76, benchBias: 18, starterDemand: 100, scoringLeverage: 100, historicalAvg: [39.03, 38.0, 36.91] },
    DL: { scarcity: 66, market: 56, benchBias: -8, starterDemand: 58, scoringLeverage: 92, historicalAvg: [35.1, 31.0, 34.08] },
    CB: { scarcity: 58, market: 48, benchBias: -8, starterDemand: 58, scoringLeverage: 96, historicalAvg: [38.4, 37.0, 35.19] },
    S:  { scarcity: 62, market: 52, benchBias: -8, starterDemand: 58, scoringLeverage: 96, historicalAvg: [40.0, 37.0, 33.73] },
    K:  { scarcity: 24, market: 18, benchBias: -24, starterDemand: 30, scoringLeverage: 70, historicalAvg: [25.4, 0, 0] }
  },

  scoring: {
    passing: { yardsPer20: 1, completion: 1, touchdown: 4.5, bonus40TD: 0.5, bonus50TD: 1, interception: -4, twoPoint: 2, sacked: -2 },
    rushing: { yardsPer5: 1.3, attempt: 0.5, touchdown: 6, bonus40TD: 1, bonus50TD: 2, twoPoint: 2 },
    receiving: { yardsPer5: 1.5, reception: 2, touchdown: 6, bonus40TD: 1, bonus50TD: 2, twoPoint: 2 },
    kicking: { pat: 1, missedPat: -1, fg0to39: 6, fg40to49: 15, missed0to39: -4, missed40to49: -2, fg50to59: 25, fg60plus: 25 },
    misc: { kickReturnTD: 6, puntReturnTD: 6, fumbleRecoveredTD: 6, fumbleLost: -3, interceptionReturnTD: 15, fumbleReturnTD: 15, blockedReturnTD: 20 },
    idp: { sack: 15, blockedKick: 18, interception: 22, fumbleRecovery: 10, forcedFumble: 5, safety: 25, assistedTackle: 2, soloTackle: 4, stuff: 3, passDefended: 12 }
  },

  philosophy: {
    priorityDepth: ["RB", "WR", "LB"],
    singleCarryPositions: ["QB", "TE", "DL", "CB", "S", "K"],
    rbTradePremium: true,
    evaluateAcrossPositions: true
  },

  // Current Zoo strategic context. These are small tie-breaker adjustments, not
  // permanent player rankings. Remove/update them when Zoo's roster situation changes.
  zooStrategicOverrides: {
    "patrick queen": { expendabilityAdjustment: 14, note: "current Zoo first-cut benchmark" },
    "demarvion overshown": { expendabilityAdjustment: -8, note: "upside stash protection" },
    "jacob rodriguez": { expendabilityAdjustment: -10, note: "recent opportunity/upside add" }
  }
};

function canonicalPosition(position = "") {
  const p = String(position || "").toUpperCase();
  if (p === "DE" || p === "DT") return "DL";
  if (p === "DB") return "CB";
  return p;
}

function getPositionProfile(position = "") {
  const p = canonicalPosition(position);
  return LFL_CONFIG.positionProfiles[p] || {
    scarcity: 35,
    market: 30,
    benchBias: -10,
    starterDemand: 30,
    scoringLeverage: 45,
    historicalAvg: [0, 0, 0]
  };
}

function historicalPositionAverage(position = "") {
  const values = getPositionProfile(position).historicalAvg.filter(Number);
  if (!values.length) return 0;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
}

function decodeXml(text = "") {
  return String(text)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/gi, "'")
    .replace(/&#(?:x0*27);/gi, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/");
}

function stripHtml(text = "") {
  return decodeXml(text)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+\n/g, "\n")
    .replace(/\n\s+/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function getTag(block, tag) {
  const match = String(block).match(
    new RegExp(
      `<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`,
      "i"
    )
  );

  return match
    ? match[1].trim()
    : "";
}

function getAuthorFromTitle(title = "") {
  const parts =
    String(title).split(":");

  if (parts.length < 2) {
    return "";
  }

  return parts.shift().trim();
}

function normalize(text = "") {
  return String(text)
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(text = "") {
  return String(text).replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
}

function hasKeyword(
  text = "",
  keyword = ""
) {
  const normalizedText =
    normalize(text);

  const normalizedKeyword =
    normalize(keyword);

  if (!normalizedKeyword) {
    return false;
  }

  const pattern =
    new RegExp(
      `(^|\\s)${escapeRegExp(
        normalizedKeyword
      )}(?=\\s|$|[.-])`,
      "i"
    );

  return pattern.test(
    normalizedText
  );
}

function findKeywords(
  text = "",
  keywordList = []
) {
  return keywordList.filter(
    keyword =>
      hasKeyword(
        text,
        keyword
      )
  );
}

async function fetchText(
  url,
  label,
  options = {}
) {
  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs || 8000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response =
      await fetch(
        url,
        {
          method:
            options.method ||
            "GET",

          headers: {
            "User-Agent":
              "Zoo-GM/1.0",

            ...(
              options.headers ||
              {}
            )
          },
          signal: controller.signal
        }
      );

    if (!response.ok) {
      throw new Error(
        `${label} request failed: ${response.status}`
      );
    }

    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(
  url,
  label,
  options = {}
) {
  const text =
    await fetchText(
      url,
      label,
      options
    );

  try {
    return JSON.parse(
      text
    );
  } catch (error) {
    throw new Error(
      `${label} returned invalid JSON`
    );
  }
}

function buildPlayerAliases(
  playerName = ""
) {
  const aliases =
    new Set();

  const original =
    String(
      playerName
    ).trim();

  if (!original) {
    return [];
  }

  const addAlias = value => {
    const alias = String(value || "").replace(/\s+/g, " ").trim();
    if (alias.length >= 4) aliases.add(alias);
  };

  addAlias(original);

  const noSuffix =
    original
      .replace(
        /\b(Jr\.?|Sr\.?|II|III|IV|V)\b/gi,
        ""
      )
      .replace(/\s+/g, " ")
      .trim();

  addAlias(noSuffix);
  addAlias(noSuffix.replace(/[-–—]/g, " "));
  addAlias(noSuffix.replace(/[’']/g, ""));
  addAlias(noSuffix.replace(/[’']/g, "").replace(/[-–—]/g, " "));

  const parts = noSuffix.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = parts[0];
    const last = parts[parts.length - 1];

    // Common reporter shorthand such as "J Daniels" or "J. Daniels".
    // Keep the last name reasonably long to reduce false matches.
    if (last.length >= 5) {
      addAlias(`${first.charAt(0)} ${last}`);
      addAlias(`${first.charAt(0)}. ${last}`);
    }
  }

  return [
    ...aliases
  ];
}

function normalizedPlayerAliases(playerName = "") {
  const key = normalize(playerName);
  if (!key) return [];
  if (PLAYER_ALIAS_CACHE.has(key)) return PLAYER_ALIAS_CACHE.get(key);

  const aliases = buildPlayerAliases(playerName)
    .map(alias => normalize(alias))
    .filter(alias => alias && alias.length >= 4);

  const unique = [...new Set(aliases)];
  PLAYER_ALIAS_CACHE.set(key, unique);
  return unique;
}

function normalizedTextContainsPlayer(normalizedText = "", playerName = "") {
  if (!normalizedText) return false;
  return normalizedPlayerAliases(playerName).some(alias =>
    normalizedText.includes(` ${alias} `)
  );
}

function textContainsPlayer(
  text = "",
  playerName = ""
) {
  return normalizedTextContainsPlayer(` ${normalize(text)} `, playerName);
}

function catalogPlayersForNames(playerCatalog = [], names = []) {
  if (!Array.isArray(playerCatalog) || !playerCatalog.length || !Array.isArray(names)) return [];

  let index = CATALOG_NAME_INDEX_CACHE.get(playerCatalog);
  if (!index) {
    index = new Map();
    for (const player of playerCatalog) {
      if (player && player.name) index.set(normalize(player.name), player);
    }
    CATALOG_NAME_INDEX_CACHE.set(playerCatalog, index);
  }

  const output = [];
  const seen = new Set();
  for (const name of names) {
    const key = normalize(name);
    const player = index.get(key);
    if (!player || seen.has(key)) continue;
    seen.add(key);
    output.push(player);
  }
  return output;
}

function clamp(
  value,
  min = 0,
  max = 100
) {
  return Math.max(
    min,
    Math.min(
      max,
      value
    )
  );
}

function priorityScore(
  priority = ""
) {
  const value =
    String(
      priority
    ).toLowerCase();

  if (
    value === "high"
  ) {
    return 18;
  }

  if (
    value === "medium"
  ) {
    return 10;
  }

  if (
    value === "low"
  ) {
    return 5;
  }

  return 8;
}

function getZooTeamId(
  espnData = {}
) {
  if (
    espnData.zooTeamId != null
  ) {
    return Number(
      espnData.zooTeamId
    );
  }

  if (
    espnData.zoo &&
    espnData.zoo.teamId != null
  ) {
    return Number(
      espnData.zoo.teamId
    );
  }

  return null;
}

function getOpponentTeamId(
  espnData = {}
) {
  const zooTeamId =
    getZooTeamId(
      espnData
    );

  if (
    zooTeamId == null
  ) {
    return null;
  }

  for (
    const matchup
    of espnData.matchups || []
  ) {
    const homeId =
      matchup.home &&
      Number(
        matchup.home.teamId
      );

    const awayId =
      matchup.away &&
      Number(
        matchup.away.teamId
      );

    if (
      homeId === zooTeamId &&
      Number.isFinite(
        awayId
      )
    ) {
      return awayId;
    }

    if (
      awayId === zooTeamId &&
      Number.isFinite(
        homeId
      )
    ) {
      return homeId;
    }
  }

  return null;
}

function lflIdentity(player = {}) {
  const id = String(player.playerId ?? player.id ?? "").trim();
  const name = normalize(player.name || player.fullName || player.displayName || "")
    .replace(/\b(?:jr\.?|sr\.?|ii|iii|iv|v)$/i, "").replace(/[^a-z0-9]/g, "");
  return { id: id && id !== "0" ? id : "", name };
}

function lflRosterOwnership(espnData = {}) {
  const teams = Array.isArray(espnData.teams) ? espnData.teams : [];
  const teamIds = new Set();
  const ids = new Set(), names = new Set();
  const add = player => {
    const key = lflIdentity(player || {});
    if (key.id) ids.add(key.id);
    if (key.name) names.add(key.name);
  };
  for (const team of teams) {
    if (team?.teamId != null && Array.isArray(team.roster) && team.roster.length > 0 &&
        team.roster.every(p => p && (lflIdentity(p).id || lflIdentity(p).name))) {
      teamIds.add(String(team.teamId));
    }
    for (const player of team?.roster || []) add(player);
  }
  for (const player of getZooRoster(espnData)) add(player);
  const owns = player => {
    const key = lflIdentity(player || {});
    return Boolean((key.id && ids.has(key.id)) || (key.name && names.has(key.name)));
  };
  return { complete: teamIds.size === LFL_CONFIG.leagueSize &&
      getZooRoster(espnData).length > 0,
    verifiedTeams: teamIds.size, owns };
}

function verifyLflAvailability(espnData = {}) {
  const roster = lflRosterOwnership(espnData);
  const raw = Array.isArray(espnData.availablePlayers) ? espnData.availablePlayers : [];
  const usedIds = new Set(), usedNames = new Set();
  let excludedRostered = 0, excludedDuplicates = 0;
  const players = [];
  for (const p of raw) {
    if (!p?.name) continue;
    const id = lflIdentity(p);
    const explicitOwned = /^(?:ZOO|LFL OWNED|OWNED|ROSTERED|ON ROSTER|ONTEAM|ON_TEAM)$/i.test(String(p.ownershipStatus || "")) ||
      Number(p.lflTeamId || 0) > 0;
    if (roster.owns(p) || explicitOwned) { excludedRostered++; continue; }
    if ((id.id && usedIds.has(id.id)) || (id.name && usedNames.has(id.name))) { excludedDuplicates++; continue; }
    if (id.id) usedIds.add(id.id);
    if (id.name) usedNames.add(id.name);
    players.push(p);
  }
  // Do not recommend waivers if an LFL roster is missing: a player absent
  // from incomplete roster data is not proven available.
  return { players: roster.complete ? players : [], complete: roster.complete,
    verifiedTeams: roster.verifiedTeams, expectedTeams: LFL_CONFIG.leagueSize,
    excludedRostered, excludedDuplicates, rawCount: raw.length };
}

function verifiedAvailablePlayers(espnData = {}) {
  return verifyLflAvailability(espnData).players;
}

function buildLeaguePlayerCatalog(
  espnData = {},
  watchList = []
) {
  const catalog =
    new Map();

  const zooTeamId =
    getZooTeamId(
      espnData
    );

  const opponentTeamId =
    getOpponentTeamId(
      espnData
    );

  function upsert(
    player,
    context = {}
  ) {
    if (
      !player ||
      !player.name
    ) {
      return;
    }

    const playerId =
      player.playerId != null
        ? String(
            player.playerId
          )
        : "";

    const key =
      playerId
        ? `id:${playerId}`
        : `name:${normalize(
            player.name
          )}`;

    const current =
      catalog.get(
        key
      ) || {
        name:
          player.name,

        playerId,

        position:
          player.position ||
          "",

        nflTeam:
          player.nflTeam ||
          "",

        percentOwned:
          player.percentOwned ??
          null,

        percentStarted:
          player.percentStarted ??
          null,

        injuryStatus:
          player.injuryStatus ||
          "ACTIVE",

        production:
          player.production ||
          {},

        ownershipStatus:
          "UNKNOWN",

        classification:
          "UNKNOWN",

        lflTeam:
          "",

        lflTeamId:
          null,

        lineupStatus:
          "",

        opponentThisWeek:
          false,

        onWatchList:
          false,

        watchPriority:
          "",

        watchReason:
          "",

        watchTrigger:
          ""
      };

    const next = {
      ...current,
      ...context
    };

    next.name =
      current.name ||
      player.name;

    next.playerId =
      current.playerId ||
      playerId;

    next.position =
      current.position ||
      player.position ||
      "";

    next.nflTeam =
      current.nflTeam ||
      player.nflTeam ||
      "";

    next.percentOwned =
      player.percentOwned ??
      current.percentOwned ??
      null;

    next.percentStarted =
      player.percentStarted ??
      current.percentStarted ??
      null;

    next.injuryStatus =
      player.injuryStatus ||
      current.injuryStatus ||
      "ACTIVE";

    next.production =
      player.production ||
      current.production ||
      {};

    catalog.set(
      key,
      next
    );
  }

  for (
    const team
    of espnData.teams || []
  ) {
    const teamId =
      Number(
        team.teamId
      );

    const isZoo =
      teamId ===
      zooTeamId;

    const isOpponent =
      teamId ===
      opponentTeamId;

    for (
      const player
      of team.roster || []
    ) {
      upsert(
        player,
        {
          ownershipStatus:
            isZoo
              ? "ZOO"
              : "LFL OWNED",

          classification:
            isZoo
              ? "ZOO"
              : "LFL OWNED",

          lflTeam:
            team.name ||
            "",

          lflTeamId:
            team.teamId ??
            null,

          lineupStatus:
            player.rosterStatus ||
            player.lineupSlot ||
            "",

          opponentThisWeek:
            isOpponent
        }
      );
    }
  }

  for (const player of getZooRoster(espnData)) {
    upsert(player, {
      ownershipStatus: "ZOO", classification: "ZOO",
      lflTeam: espnData.zoo?.name || "Zoo",
      lflTeamId: zooTeamId, lineupStatus: player.rosterStatus || player.lineupSlot || "",
      opponentThisWeek: false
    });
  }

  for (
    const player
    of verifiedAvailablePlayers(espnData)
  ) {
    upsert(
      player,
      {
        ownershipStatus:
          "AVAILABLE",

        classification:
          "AVAILABLE",

        lflTeam:
          "",

        lflTeamId:
          null,

        lineupStatus:
          "",

        opponentThisWeek:
          false
      }
    );
  }

  const players = [
    ...catalog.values()
  ];

  for (
    const watchPlayer
    of watchList
  ) {
    const match =
      players.find(player => {
        const a = lflIdentity(player), b = lflIdentity(watchPlayer);
        return (a.id && a.id === b.id) || (a.name && a.name === b.name);
      });

    if (match) {
      match.onWatchList =
        true;

      match.classification =
        "WATCH LIST";

      match.watchPriority =
        watchPlayer.priority ||
        "";

      match.watchReason =
        watchPlayer.reason ||
        "";

      match.watchTrigger =
        watchPlayer.trigger ||
        "";

    } else {
      catalog.set(
        `watch:${normalize(
          watchPlayer.name
        )}`,
        {
          name:
            watchPlayer.name,

          playerId:
            "",

          position:
            watchPlayer.position ||
            "",

          nflTeam:
            watchPlayer.nflTeam ||
            "",

          percentOwned:
            watchPlayer.percentOwned ??
            null,

          percentStarted:
            watchPlayer.percentStarted ??
            null,

          injuryStatus:
            watchPlayer.injuryStatus ||
            "ACTIVE",

          ownershipStatus:
            "UNKNOWN",

          classification:
            "WATCH LIST",

          lflTeam:
            "",

          lflTeamId:
            null,

          lineupStatus:
            "",

          opponentThisWeek:
            false,

          onWatchList:
            true,

          watchPriority:
            watchPlayer.priority ||
            "",

          watchReason:
            watchPlayer.reason ||
            "",

          watchTrigger:
            watchPlayer.trigger ||
            ""
        }
      );
    }
  }

  return [
    ...catalog.values()
  ];
}

function findMatchingLeaguePlayers(
  text = "",
  playerCatalog = []
) {
  // Normalize a story ONCE. The old implementation normalized the same story
  // again for every player in the catalog, which was the largest CPU hotspot.
  const normalizedText = ` ${normalize(text)} `;
  if (!normalizedText.trim()) return [];

  return playerCatalog.filter(player =>
    player && player.name && normalizedTextContainsPlayer(normalizedText, player.name)
  );
}

function normalizeHandle(
  handle = "",
  author = ""
) {
  return String(
    handle ||
    author ||
    ""
  )
    .toLowerCase()
    .replace(/^@/, "")
    .replace(
      /[^a-z0-9_]/g,
      ""
    );
}

function getSourceAuthority(
  handle = "",
  author = ""
) {
  const key =
    normalizeHandle(
      handle,
      author
    );

  if (
    SOURCE_TIER_1.has(
      key
    )
  ) {
    return {
      tier:
        "TIER 1 NEWS",

      score:
        95,

      boost:
        10
    };
  }

  if (
    SOURCE_TIER_2.has(
      key
    )
  ) {
    return {
      tier:
        "BEAT / REPORTER",

      score:
        85,

      boost:
        8
    };
  }

  if (
    SOURCE_TIER_IDP.has(
      key
    )
  ) {
    return {
      tier:
        "IDP EXPERT",

      score:
        85,

      boost:
        8
    };
  }

  if (
    SOURCE_TIER_FANTASY.has(
      key
    )
  ) {
    return {
      tier:
        "FANTASY EXPERT",

      score:
        80,

      boost:
        6
    };
  }

  return {
    tier:
      "CURATED SOURCE",

    score:
      65,

    boost:
      3
  };
}

function detectEventTypes(
  text = ""
) {
  const matches =
    [];

  for (
    const [
      eventType,
      keywords
    ]
    of EVENT_RULES
  ) {
    if (
      keywords.some(
        keyword =>
          hasKeyword(
            text,
            keyword
          )
      )
    ) {
      matches.push(
        eventType
      );
    }
  }

  if (
    !matches.length
  ) {
    matches.push(
      "GENERAL_NEWS"
    );
  }

  return matches;
}

function getPrimaryEvent(
  eventTypes = []
) {
  const priority = [
    "INACTIVE",
    "INJURY",
    "PRACTICE",
    "TRANSACTION",
    "DEPTH_CHART",
    "ROLE_WORKLOAD",
    "PERFORMANCE_ANALYSIS",
    "FANTASY_STRATEGY",
    "PROMO_NOISE",
    "GENERAL_NEWS"
  ];

  return (
    priority.find(
      type =>
        eventTypes.includes(
          type
        )
    ) ||
    "GENERAL_NEWS"
  );
}

function hasActionableEvent(
  eventTypes = []
) {
  return eventTypes.some(
    type =>
      ACTIONABLE_EVENTS.has(
        type
      )
  );
}

function findMentionedNFLTeams(
  text = ""
) {
  const n =
    ` ${normalize(text)} `;

  const teams =
    new Set();

  for (
    const [
      team,
      aliases
    ]
    of Object.entries(
      NFL_TEAM_ALIASES
    )
  ) {
    if (
      aliases.some(
        alias =>
          n.includes(
            ` ${normalize(
              alias
            )} `
          )
      )
    ) {
      teams.add(
        team === "JAX"
          ? "JAC"
          : team
      );
    }
  }

  return teams;
}

function findMentionedPositions(
  text = ""
) {
  const n =
    ` ${normalize(text)} `;

  const positions =
    new Set();

  for (
    const [
      position,
      aliases
    ]
    of Object.entries(
      POSITION_ALIASES
    )
  ) {
    if (
      aliases.some(
        alias =>
          n.includes(
            normalize(
              alias
            ).startsWith(
              " "
            )
              ? normalize(
                  alias
                )
              : ` ${normalize(
                  alias
                )} `
          )
      )
    ) {
      positions.add(
        position
      );
    }
  }

  return positions;
}

function normalizeNflTeam(
  team = ""
) {
  const value =
    String(
      team ||
      ""
    ).toUpperCase();

  if (["", "FA", "FREE AGENT", "FREE_AGENT", "NONE", "N/A", "NA"].includes(value)) {
    return "";
  }

  return value === "JAX"
    ? "JAC"
    : value;
}

function isRelevantContextCandidate(
  player = {}
) {
  return (
    player.ownershipStatus ===
      "ZOO" ||
    player.onWatchList ||
    player.opponentThisWeek
  );
}

function directPositionsForTeam(
  playerMatches = [],
  nflTeam = ""
) {
  const team =
    normalizeNflTeam(
      nflTeam
    );

  if (!team) return new Set();

  return new Set(
    playerMatches
      .filter(
        player =>
          normalizeNflTeam(
            player.nflTeam
          ) ===
          team
      )
      .map(
        player =>
          String(
            player.position ||
            ""
          ).toUpperCase()
      )
      .filter(
        Boolean
      )
  );
}

function positionsAreRelated(
  candidatePosition = "",
  directPositions =
    new Set(),
  eventTypes = []
) {
  const candidate =
    String(
      candidatePosition ||
      ""
    ).toUpperCase();

  if (!candidate) {
    return false;
  }

  if (
    directPositions.has(
      candidate
    )
  ) {
    return true;
  }

  const severeAvailabilityEvent =
    eventTypes.some(
      type =>
        [
          "INACTIVE",
          "INJURY",
          "PRACTICE"
        ].includes(
          type
        )
    );

  if (
    !severeAvailabilityEvent
  ) {
    return false;
  }

  if (
    directPositions.has(
      "QB"
    ) &&
    [
      "RB",
      "WR",
      "TE"
    ].includes(
      candidate
    )
  ) {
    return true;
  }

  if (
    candidate === "QB" &&
    [
      ...directPositions
    ].some(
      pos =>
        [
          "WR",
          "TE"
        ].includes(
          pos
        )
    )
  ) {
    return true;
  }

  return false;
}

function hasRoleChangingContext(text = "", eventTypes = []) {
  const n = normalize(text);

  const severePhrases = [
    "ruled out",
    "inactive",
    "will not play",
    "not expected to play",
    "injured reserve",
    "placed on ir",
    "expected to miss",
    "will miss",
    "season ending",
    "season-ending",
    "out for the season",
    "suspended",
    "released",
    "waived",
    "traded",
    "benched",
    "named starter",
    "starting in place",
    "depth chart",
    "workload increase",
    "expanded role",
    "featured role"
  ];

  if (severePhrases.some(phrase => n.includes(normalize(phrase)))) return true;

  return eventTypes.some(type =>
    ["INACTIVE", "TRANSACTION", "DEPTH_CHART"].includes(type)
  );
}

function buildContextImpact(
  text = "",
  playerMatches = [],
  playerCatalog = [],
  eventTypes = []
) {
  // Context is allowed only when the story directly names a player and the
  // inferred player is on THAT DIRECT PLAYER'S NFL team. This prevents an
  // opponent mentioned in the story (for example, "vs. Detroit") from being
  // incorrectly tagged as Zoo context.
  if (
    !playerMatches.length ||
    !hasActionableEvent(eventTypes) ||
    !hasRoleChangingContext(text, eventTypes)
  ) {
    return [];
  }

  const directTeams = new Set(
    playerMatches
      .map(player => normalizeNflTeam(player.nflTeam || ""))
      .filter(Boolean)
  );

  if (!directTeams.size) return [];

  const mentionedPositions = findMentionedPositions(text);
  const directKeys = new Set(
    playerMatches.map(player =>
      player.playerId
        ? `id:${player.playerId}`
        : `name:${normalize(player.name)}`
    )
  );

  const context = [];

  for (const candidate of playerCatalog) {
    if (!candidate?.name || !candidate.nflTeam || !isRelevantContextCandidate(candidate)) continue;

    const candidateKey = candidate.playerId
      ? `id:${candidate.playerId}`
      : `name:${normalize(candidate.name)}`;

    if (directKeys.has(candidateKey)) continue;

    const team = normalizeNflTeam(candidate.nflTeam);
    if (!directTeams.has(team)) continue;

    const candidatePosition = String(candidate.position || "").toUpperCase();
    const directPositions = directPositionsForTeam(playerMatches, team);
    let reason = "";

    if (
      mentionedPositions.size &&
      mentionedPositions.has(candidatePosition) &&
      positionsAreRelated(candidatePosition, directPositions, eventTypes)
    ) {
      reason = "TEAMMATE / ROLE CONTEXT";
    } else if (
      directPositions.size &&
      positionsAreRelated(candidatePosition, directPositions, eventTypes)
    ) {
      reason = "TEAMMATE / ROLE CONTEXT";
    }

    if (!reason) continue;

    context.push({
      ...candidate,
      contextReason: reason
    });
  }

  return context;
}

function scoreFantasyRelevance(
  text = "",
  playerMatches = [],
  eventTypes = [],
  source = {}
) {
  const fantasyMatches =
    findKeywords(
      text,
      FANTASY_KEYWORDS
    );

  const urgentMatches =
    findKeywords(
      text,
      URGENT_KEYWORDS
    );

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  const primaryEvent =
    getPrimaryEvent(
      eventTypes
    );

  let score =
    primaryEvent ===
    "PROMO_NOISE"
      ? 4
      : 10;

  score += Math.min(
    fantasyMatches.length *
      6,
    36
  );

  score += Math.min(
    urgentMatches.length *
      7,
    28
  );

  if (
    actionable
  ) {
    score += 18;
  }

  if (
    primaryEvent ===
    "PERFORMANCE_ANALYSIS"
  ) {
    score += 10;
  }

  if (
    primaryEvent ===
    "FANTASY_STRATEGY"
  ) {
    score =
      Math.min(
        score,
        42
      );
  }

  if (
    primaryEvent ===
    "PROMO_NOISE"
  ) {
    score =
      Math.min(
        score,
        20
      );
  }

  if (
    playerMatches.some(
      player =>
        player.ownershipStatus ===
        "ZOO"
    )
  ) {
    score += 15;
  }

  if (
    playerMatches.some(
      player =>
        player.onWatchList
    )
  ) {
    score += 10;
  }

  if (
    actionable &&
    playerMatches.some(
      player =>
        player.ownershipStatus === "LFL OWNED"
    )
  ) {
    score += 12;
  }

  score +=
    Number(
      source.boost ||
      0
    );

  return clamp(
    score
  );
}

function scoreZooRelevance(
  text = "",
  directMatches = [],
  contextMatches = [],
  eventTypes = [],
  source = {}
) {
  const direct =
    directMatches.filter(
      player =>
        player.ownershipStatus ===
        "ZOO"
    );

  const indirect =
    contextMatches.filter(
      player =>
        player.ownershipStatus ===
        "ZOO"
    );

  if (
    !direct.length &&
    !indirect.length
  ) {
    return 0;
  }

  const urgentMatches =
    findKeywords(
      text,
      URGENT_KEYWORDS
    );

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  let score =
    direct.length
      ? 62
      : 48;

  if (
    actionable
  ) {
    score +=
      direct.length
        ? 14
        : 18;
  }

  score += Math.min(
    urgentMatches.length *
      5,
    15
  );

  score += Math.min(
    (
      direct.length +
      indirect.length
    ) * 5,
    10
  );

  score +=
    Number(
      source.boost ||
      0
    );

  return clamp(
    score
  );
}

function scoreWatchRelevance(
  text = "",
  directMatches = [],
  contextMatches = [],
  eventTypes = [],
  source = {}
) {
  const matches = [
    ...directMatches,
    ...contextMatches
  ].filter(
    player =>
      player.onWatchList
  );

  if (
    !matches.length
  ) {
    return 0;
  }

  const bestPriority =
    Math.max(
      ...matches.map(
        player =>
          priorityScore(
            player.watchPriority
          )
      )
    );

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  let score =
    45 +
    bestPriority +
    (
      actionable
        ? 15
        : 0
    ) +
    Number(
      source.boost ||
      0
    );

  return clamp(
    score
  );
}

function scoreAvailableRelevance(
  text = "",
  directMatches = [],
  eventTypes = [],
  source = {}
) {
  const available =
    directMatches.filter(
      player =>
        player.ownershipStatus ===
        "AVAILABLE"
    );

  if (
    !available.length
  ) {
    return 0;
  }

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  const primaryEvent =
    getPrimaryEvent(
      eventTypes
    );

  if (
    !actionable
  ) {
    if (
      primaryEvent ===
        "FANTASY_STRATEGY" ||
      primaryEvent ===
        "PROMO_NOISE"
    ) {
      return 10;
    }

    return Math.min(
      30 +
      Number(
        source.boost ||
        0
      ),
      40
    );
  }

  const urgentMatches =
    findKeywords(
      text,
      URGENT_KEYWORDS
    );

  let score =
    52 +
    Math.min(
      urgentMatches.length *
        6,
      18
    ) +
    Number(
      source.boost ||
      0
    );

  if (
    available.some(
      player =>
        player.onWatchList
    )
  ) {
    score += 15;
  }

  return clamp(
    score
  );
}

function scoreOpponentRelevance(
  text = "",
  directMatches = [],
  contextMatches = [],
  eventTypes = [],
  source = {}
) {
  const matches = [
    ...directMatches,
    ...contextMatches
  ].filter(
    player =>
      player.opponentThisWeek
  );

  if (
    !matches.length
  ) {
    return 0;
  }

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  let score =
    directMatches.some(
      player =>
        player.opponentThisWeek
    )
      ? 50
      : 42;

  if (
    actionable
  ) {
    score += 18;
  }

  score +=
    Number(
      source.boost ||
      0
    );

  return clamp(
    score
  );
}

function getAlertLevel(
  ...scores
) {
  const score =
    Math.max(
      ...scores
    );

  if (
    score >= 90
  ) {
    return "URGENT";
  }

  if (
    score >= 75
  ) {
    return "IMPORTANT";
  }

  if (
    score >= 60
  ) {
    return "WATCH";
  }

  return "STORE";
}

function getPostAgeHours(
  publishedAt = ""
) {
  const published =
    new Date(
      publishedAt
    ).getTime();

  if (
    !Number.isFinite(
      published
    )
  ) {
    return 999;
  }

  return Math.max(
    0,
    (
      Date.now() -
      published
    ) /
    (
      1000 *
      60 *
      60
    )
  );
}


function getZooRoster(espnData = {}) {
  if (Array.isArray(espnData?.zoo?.roster)) {
    return espnData.zoo.roster;
  }

  const zooTeamId = getZooTeamId(espnData);
  const team = (espnData.teams || []).find(
    item => Number(item.teamId) === Number(zooTeamId)
  );

  return Array.isArray(team?.roster) ? team.roster : [];
}

function countRosterPositions(roster = [], { includeIR = false } = {}) {
  const counts = {};

  for (const player of roster) {
    const slot = String(player?.rosterStatus || player?.lineupSlot || "").toUpperCase();
    if (!includeIR && slot === "IR") continue;

    const position = canonicalPosition(player?.position);
    if (!position) continue;
    counts[position] = (counts[position] || 0) + 1;
  }

  return counts;
}

function getPreferredCount(position = "") {
  return Number(
    LFL_CONFIG.preferredRosterCounts[canonicalPosition(position)] || 1
  );
}

function rosterNeedScore(position = "", counts = {}) {
  const p = canonicalPosition(position);
  const current = Number(counts[p] || 0);
  const preferred = getPreferredCount(p);
  const profile = getPositionProfile(p);

  if (current < preferred) {
    return clamp(20 + ((preferred - current) * 5) + (profile.benchBias > 0 ? 3 : 0), 0, 25);
  }

  if (current === preferred) {
    return profile.benchBias > 0 ? 15 : 8;
  }

  return profile.benchBias > 0 ? 6 : 2;
}

function playerMarketQuality(player = {}) {
  const owned = Number(player.percentOwned || 0);
  const started = Number(player.percentStarted || 0);
  return clamp((owned * 0.55) + (started * 1.1), 0, 100);
}

function actionTierValue(tier = "") {
  return {
    "ACT NOW": 20,
    "MONITOR": 15,
    "FYI": 8,
    "NOISE": 0
  }[String(tier)] || 0;
}

function postsForPlayer(posts = [], playerName = "") {
  return posts.filter(post => {
    const intelligence = post.intelligence || {};
    return (intelligence.impactPlayers || intelligence.players || []).some(
      player => normalize(player.name) === normalize(playerName)
    );
  });
}

function liveNewsScore(posts = [], playerName = "") {
  const related = postsForPlayer(posts, playerName);
  if (!related.length) return 0;

  return clamp(Math.max(
    ...related.map(post => {
      const i = post.intelligence || {};
      let value = actionTierValue(i.actionTier);
      if (i.hasActionableEvent) value += 3;
      if (["INACTIVE", "INJURY", "PRACTICE", "TRANSACTION", "DEPTH_CHART"].includes(i.primaryEvent)) {
        value += 2;
      }
      return value;
    })
  ), 0, 20);
}

function historicalProductionIndex(position = "") {
  const avg = historicalPositionAverage(position);
  // LFL top-end positional averages have generally clustered around the mid-30s
  // to low-40s. Converting that history to a 0-100 index lets defensive scoring
  // matter without allowing raw QB totals to dominate roster decisions.
  return clamp(Math.round(((avg - 20) / 25) * 100), 0, 100);
}

function positionLflValue(position = "") {
  const p = canonicalPosition(position);
  const profile = getPositionProfile(p);
  const history = historicalProductionIndex(p);

  return clamp(Math.round(
    (profile.scarcity * 0.20) +
    (profile.market * 0.08) +
    (profile.starterDemand * 0.24) +
    (profile.scoringLeverage * 0.28) +
    (history * 0.20)
  ), 0, 100);
}

function watchPriorityBonus(priority = "") {
  const value = String(priority || "").toLowerCase();
  if (value === "high") return 10;
  if (value === "medium") return 5;
  if (value === "low") return 1;
  return 0;
}

function candidateContext(player = {}, watchContext = null) {
  return {
    onWatchList: Boolean(watchContext),
    watchPriorityScore: Number(watchContext?.priorityScore || 0),
    watchRecommendation: watchContext?.recommendation || "",
    watchPriorityBonus: watchPriorityBonus(player.watchPriority || watchContext?.watchPriority || "")
  };
}

// Decision evidence is intentionally separate from the 12-hour article feed.
// A direct named subject is required for injuries; contextual mentions do not
// establish a player's status. Warm history is bounded and never retimestamps news.
const DECISION_HISTORY_HOURS = 21 * 24;
const DECISION_HISTORY_LIMIT = 600;
const decisionNewsHistory = new Map();

function decisionTime(post) {
  if (post?.timestampEstimated) return 0;
  const t = Date.parse(post?.publishedAt || "");
  return Number.isFinite(t) && t <= Date.now() + 5 * 60000 ? t : 0;
}

function retainDecisionNews(items, now = Date.now()) {
  const cutoff = now - DECISION_HISTORY_HOURS * 3600000;
  for (const post of items) {
    const t = decisionTime(post);
    if (!t || t < cutoff) continue;
    const key = normalize(post.guid || "") ||
      [post.sourceKey, post.headline || post.title, post.text].map(normalize).join("|");
    const existing = decisionNewsHistory.get(key);
    if (!existing || t < decisionTime(existing)) decisionNewsHistory.set(key, post);
  }
  for (const [key, post] of decisionNewsHistory) {
    if (decisionTime(post) < cutoff) decisionNewsHistory.delete(key);
  }
  const sorted = [...decisionNewsHistory.entries()].sort((a,b) => decisionTime(b[1]) - decisionTime(a[1]));
  for (const [key] of sorted.slice(DECISION_HISTORY_LIMIT)) decisionNewsHistory.delete(key);
  return sorted.slice(0, DECISION_HISTORY_LIMIT).map(([,post]) => post);
}

function decisionSubjectClauses(post, playerName) {
  // Scraped titles are often synthetic ("NBC Sports Rotoworld: Player A").
  // Use the real headline and sentences whose grammatical subject is the player.
  const synthetic = /^(?:NBC Sports Rotoworld|FantasyPros Player News):/i.test(post.title || "");
  const headline = post.headline || (!synthetic ? post.title : "") || "";
  const text = post.newsBody || post.text || "";
  const aliases = normalizedPlayerAliases(playerName).sort((a,b) => b.length - a.length);
  if (!aliases.length) return [];
  const name = aliases.map(escapeRegExp).join("|");
  // Allow a short team/position prefix, but not a different subject followed by
  // "with", "behind", "for", "after", "without", or another player's name.
  const subject = new RegExp("^(?:(?:[a-z0-9.-]+ )+(?:rb|wr|qb|te|lb|dl|cb|s|k|running back|wide receiver|quarterback|linebacker|safety|cornerback|tight end) )?(?:" + name + ")(?= |$)", "i");
  const out = [];
  for (const part of [headline, text]) {
    for (const sentence of String(part).split(/(?:[!?;]|\.(?=\s+[A-Z]))\s*|\n+/)) {
      const n = normalize(sentence).replace(/^[^a-z0-9]+/, "");
      const match = n.match(subject);
      if (!match) continue;
      // A status in a subordinate clause belongs to its own subject.
      const predicate = n.slice(match[0].length).trim().split(/\b(?:with|without|after|because|while|although|whereas|as|behind|alongside|but|if|unless|when|following|due to|and)\b/)[0].trim();
      if (!predicate || /\b(?:says|said|tells|notes|believes|thinks|confirms|discusses|replaces|replacing|fill in for|steps in for)\b/.test(predicate)) continue;
      out.push(predicate);
    }
  }
  return [...new Set(out)];
}

function directDecisionSignal(post, playerName) {
  const clauses = decisionSubjectClauses(post, playerName);
  let status = "", seasonEnding = false, role = 0, injury = false;
  for (const clause of clauses) {
    // Disallow uncertainty/negation from becoming a definitive OUT or IR label.
    const uncertain = /\b(?:could|may|might|possibly|potentially|unclear|not (?:yet |been |yet been )?ruled out|not (?:expected to miss|out|inactive|injured|on injured reserve)|avoided|avoid|no longer)\b/.test(clause);
    const season = /\b(?:season-ending|season ending|out for the season|will miss the rest of (?:the |his )?season|will miss the remainder of (?:the |his )?season|not expected to (?:return|play) (?:again )?this season|will not (?:return|play) (?:again )?this season)\b/.test(clause);
    let s = "";
    if (!uncertain && season) { s = "OUT"; seasonEnding = true; }
    else if (!uncertain && /\b(?:placed on (?:injured reserve|ir)|lands? on (?:injured reserve|ir)|on injured reserve|moved to (?:injured reserve|ir)|placed on pup)\b/.test(clause)) s = "IR/PUP";
    else if (!uncertain && /\b(?:ruled out|is out|listed as out|out for (?:week|sunday|monday|thursday|the game|this week)|will not play|wont play|not expected to play|will miss (?:week|sundays|mondays|thursdays|the game|this week)|is inactive|inactive for|declared inactive)\b/.test(clause) && !/\bout of (?:the )?(?:protocol|injury report)\b/.test(clause)) s = "OUT";
    else if (/\b(?:activated from (?:ir|injured reserve|pup)|cleared to play|cleared (?:concussion )?protocol|removed from (?:the )?injury report|no injury designation|officially active|will play|is active)\b/.test(clause) && !uncertain && !/\bnot\b/.test(clause)) s = "CLEARED";
    else if (/\b(?:doubtful)\b/.test(clause)) s = "DOUBTFUL";
    else if (/\b(?:questionable|game-time decision|game time decision)\b/.test(clause)) s = "QUESTIONABLE";
    else if (/\b(?:did not practice|missed practice|did not participate|dnp)\b/.test(clause)) s = "DNP";
    else if (/\b(?:limited practice|limited participant|limited participation)\b/.test(clause)) s = "LIMITED";
    else if (/\b(?:full practice|full participant|practiced fully|full participation|returned to practice|resumed practice)\b/.test(clause)) s = "RETURNED";
    else if (!uncertain && /\b(?:expected to play|good to go|on track to play)\b/.test(clause) && !/\bnot\b/.test(clause)) s = "EXPECTED TO PLAY";
    if (!status && s) status = s;
    if (/\b(?:suffer(?:s|ed)?|sustain(?:s|ed)?|exits?|left|leaves?)\b.{0,60}\b(?:injury|concussion|hurt|injured|ankle|knee|hamstring|shoulder)\b/.test(clause)) injury = true;
    if (/\b(?:named starter|will start|starting role|takes over|lead back|lead role|primary back|workhorse|expanded role|increased workload|more carries|every-down|every down|green dot|full-time role|full time role)\b/.test(clause) && !uncertain && !/\bnot\b/.test(clause)) role = Math.max(role, 14);
    if (/\b(?:demoted|benched|backup|reserve role|not starting|second team|practice squad)\b/.test(clause) && !/\b(?:promoted|elevated)\b/.test(clause)) role = Math.min(role, -14);
  }
  return { status, seasonEnding, role, injury };
}

function canonicalAvailability(raw) {
  const n = normalize(raw || "ACTIVE").replace(/_/g, " ");
  if (/injured reserve|\bir\b|\bpup\b|\bnfi\b|physically unable|reserve injured|susp/.test(n)) return "IR/PUP";
  if (/\bout\b|inactive/.test(n) || n === "o") return "OUT";
  if (/doubtful/.test(n) || n === "d") return "DOUBTFUL";
  if (/question|gtd|game time|dtd/.test(n) || n === "q") return "QUESTIONABLE";
  if (/dnp|did not practice/.test(n)) return "DNP";
  if (/limited/.test(n)) return "LIMITED";
  return "ACTIVE";
}

function effectiveAvailability(player, evidence) {
  const raw = canonicalAvailability(player.injuryStatus || player.status);
  if (!evidence) return { status: raw, raw, post: null, publishedAt: "" };
  const { status, seasonEnding, post } = evidence;
  const age = (Date.now() - decisionTime(post)) / 3600000;
  let effective = raw;
  if (status === "IR/PUP" && age <= (seasonEnding ? DECISION_HISTORY_HOURS : 7 * 24)) effective = status;
  else if (status === "OUT" && age <= (seasonEnding ? DECISION_HISTORY_HOURS : 72) && raw !== "IR/PUP") effective = status;
  else if (status === "CLEARED" && age <= 72) {
    // Explicit activation, not practice participation, can override IR.
    if (raw !== "IR/PUP" || /activated from (?:ir|injured reserve|pup)/i.test((post.headline || post.title || "") + " " + (post.text || ""))) effective = "ACTIVE";
  } else if (raw === "ACTIVE" && age <= 48 && ["DOUBTFUL","QUESTIONABLE","DNP","LIMITED"].includes(status)) effective = status;
  else if (["QUESTIONABLE","DNP","LIMITED"].includes(raw) && age <= 48 && ["RETURNED","EXPECTED TO PLAY"].includes(status)) effective = status === "EXPECTED TO PLAY" ? "QUESTIONABLE" : raw;
  return { status: effective, raw, post: effective !== raw ? post : null, publishedAt: effective !== raw ? post.publishedAt : "" };
}

function playerDecisionContext(player) {
  return player?._zooDecision || { availability: effectiveAvailability(player || {}, null), weeklyOpportunity: 0, seasonOpportunity: 0, directRole: 0, notes: [], changes: [] };
}

function buildDecisionContexts(espnData, catalog, history, week) {
  const evidenceByName = new Map(), byName = new Map(), groups = new Map();
  for (const player of catalog) {
    if (!player.name) continue;
    const key = normalize(player.name);
    byName.set(key, player);
    const group = normalizeNflTeam(player.nflTeam) + "|" + canonicalPosition(player.position);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(player);
  }
  // Match all catalog players, including injured teammates excluded from the
  // display universe. First/latest direct report supersedes older reports.
  for (const post of history) {
    const text = " " + normalize([post.headline, post.title, post.text, post.newsBody].filter(Boolean).join(" ")) + " ";
    for (const player of catalog) {
      if (!normalizedTextContainsPlayer(text, player.name)) continue;
      const key = normalize(player.name);
      const signal = directDecisionSignal(post, player.name);
      const entry = evidenceByName.get(key) || {};
      const age = (Date.now() - decisionTime(post)) / 3600000;
      if (!entry.availability && signal.status) entry.availability = { ...signal, post };
      if (!entry.injury && signal.injury && age <= 72) entry.injury = { ...signal, post };
      if (!entry.role && signal.role && age <= 7 * 24) entry.role = { adjustment: signal.role, post };
      evidenceByName.set(key, entry);
    }
  }
  const contexts = new Map();
  for (const player of catalog) {
    const key = normalize(player.name);
    const entry = evidenceByName.get(key) || {};
    const availability = effectiveAvailability(player, entry.availability);
    contexts.set(key, { availability, weeklyOpportunity: 0, seasonOpportunity: 0,
      directRole: entry.role?.adjustment || 0, notes: [], changes: [] });
  }
  for (const player of catalog) {
    const key = normalize(player.name), ctx = contexts.get(key);
    const team = normalizeNflTeam(player.nflTeam), pos = canonicalPosition(player.position);
    if (!team || !["RB","WR","TE","QB"].includes(pos) || ["OUT","IR/PUP","DOUBTFUL"].includes(ctx.availability.status)) continue;
    const rank = Number(player.expertRanking?.averageRank);
    const count = Number(player.expertRanking?.expertCount || 0);
    const thresholds = { RB: 24, WR: 24, TE: 10, QB: 10 };
    const ranked = count > 0 && rank > 0 && rank <= thresholds[pos];
    const established = playerMarketQuality(player) >= 45 || ctx.directRole > 0;
    if (!ranked && !established) continue;
    for (const mate of groups.get(team + "|" + pos) || []) {
      if (normalize(mate.name) === key) continue;
      const m = contexts.get(normalize(mate.name));
      const record = evidenceByName.get(normalize(mate.name)) || {};
      const status = m.availability.status;
      const strongLoss = ["OUT","IR/PUP"].includes(status);
      const uncertainLoss = ["DOUBTFUL","QUESTIONABLE","DNP","LIMITED"].includes(status) || Boolean(record.injury && !["CLEARED","RETURNED","EXPECTED TO PLAY"].includes(record.availability?.status));
      if (!strongLoss && !uncertainLoss) continue;
      // A teammate must be a material competitor, not a random fringe reserve.
      // A named season-ending injury or direct evidence of the player's new role
      // corroborates an otherwise missing ESPN ownership field.
      const mateMarket = Number(mate.percentOwned || 0), mateStart = Number(mate.percentStarted || 0);
      const mateAvg = Number(productionSnapshot(mate).seasonActualAverage || 0);
      const mateRank = Number(mate.expertRanking?.averageRank);
      const material = mateMarket >= 20 || mateStart >= 5 ||
        mateAvg >= historicalPositionAverage(pos) * 0.30 ||
        (mateRank > 0 && mateRank <= thresholds[pos]) || record.availability?.seasonEnding || ctx.directRole > 0;
      if (!material) continue;
      const longer = status === "IR/PUP" || Boolean(record.availability?.seasonEnding && strongLoss);
      // Weekly absences are especially relevant in the last weeks of redraft.
      const lateSeason = Number(week) >= 15;
      const weekly = strongLoss ? (ranked ? 24 : 14) : (ranked ? 10 : 5);
      const season = longer ? (ranked ? 24 : 15) :
        strongLoss ? (lateSeason ? 17 : 7) : (lateSeason ? 8 : 4);
      ctx.weeklyOpportunity = Math.max(ctx.weeklyOpportunity, weekly);
      ctx.seasonOpportunity = Math.max(ctx.seasonOpportunity, season);
      const detail = record.availability?.seasonEnding && strongLoss ? "reported season-ending absence" : strongLoss ? status : status === "ACTIVE" ? "reported injury (availability uncertain)" : status;
      const note = mate.name + ": " + detail + "; " + player.name + (strongLoss ? " has increased opportunity" : " may gain opportunity; monitor confirmation");
      ctx.notes.push(note);
      const post = m.availability.post || record.availability?.post || record.injury?.post || null;
      ctx.changes.push({ note, post, strongLoss, teammate: mate.name });
    }
  }
  // Attach one shared decision record to all representations of a player,
  // without adding internal data to the existing public payload.
  const attach = p => {
    const ctx = contexts.get(normalize(p?.name));
    if (ctx) Object.defineProperty(p, "_zooDecision", { value: ctx, configurable: true, enumerable: false });
  };
  for (const p of catalog) attach(p);
  for (const p of getZooRoster(espnData)) attach(p);
  for (const p of espnData.availablePlayers || []) attach(p);
  for (const p of espnData.watchList || []) attach(p);
  for (const t of espnData.teams || []) for (const p of t.roster || []) attach(p);
  return contexts;
}

function injuryAvailabilityAdjustment(player = {}) {
  const status = normalize(playerDecisionContext(player).availability.status);

  if (!status || status === "active" || status === "healthy") return 0;
  if (/(injured reserve|\bir\b|pup|physically unable|nfi|reserve)/.test(status)) return -32;
  if (/(out|suspended)/.test(status)) return -24;
  if (/(doubtful)/.test(status)) return -12;
  if (/(questionable)/.test(status)) return -5;

  return -3;
}

const CURRENT_ROLE_OVERRIDES = {
  // Current-role corrections supplied for Zoo GM. Keep these small and explicit so
  // live ESPN/news signals still drive the score and the override is easy to remove
  // when the role changes.
  "tyrel dodson": { adjustment: -28, note: "not currently a Carolina starting linebacker; reserve-role penalty" },
  "anthony hill jr.": { adjustment: -26, note: "currently a backup/reserve linebacker; prospect upside does not equal immediate LFL starter value" },
  "anthony hill jr": { adjustment: -26, note: "currently a backup/reserve linebacker; prospect upside does not equal immediate LFL starter value" },
  "cody barton": { adjustment: -12, note: "starting-role value acknowledged, but current opportunity does not justify an automatic ADD NOW grade" }
};

function roleOpportunitySignal(player = {}, posts = [], horizon = "season") {
  const ctx = playerDecisionContext(player);
  // No whole-article role regex: another player's "backup" or "starter"
  // description is not evidence about this player.
  let adjustment = ctx.directRole + (horizon === "weekly" ? ctx.weeklyOpportunity : ctx.seasonOpportunity);
  const notes = [...ctx.notes];
  if (ctx.directRole > 0) notes.push("Player-specific report supports a larger role");
  if (ctx.directRole < 0) notes.push("Player-specific report indicates a reduced role");
  const override = CURRENT_ROLE_OVERRIDES[normalize(player.name)] || null;
  if (override) {
    adjustment += Number(override.adjustment || 0);
    notes.push(override.note);
  }
  return { adjustment: clamp(Math.round(adjustment), -35, 30), notes: [...new Set(notes)] };
}

function playerAvailabilityContext(player = {}, posts = []) {
  const injuryAdjustment = injuryAvailabilityAdjustment(player);
  const role = roleOpportunitySignal(player, posts);
  return {
    injuryAdjustment,
    roleAdjustment: role.adjustment,
    totalAdjustment: clamp(injuryAdjustment + role.adjustment, -45, 20),
    roleNotes: role.notes
  };
}

function expertRankingValueScore(player = {}) {
  const ranking = player.expertRanking || null;
  const position = canonicalPosition(player.position);
  const idpPosition = ["LB", "DL", "CB", "S"].includes(position);

  // IDP rule: no valid FantasyPros/4for4 ranking means 0 Expert points.
  // Offense keeps the existing behavior unchanged.
  if (!ranking || !Number.isFinite(Number(ranking.averageRank)) || Number(ranking.averageRank) <= 0) {
    return idpPosition ? 0 : null;
  }

  const ceilings = {
    QB: 20, RB: 60, WR: 60, TE: 24, K: 20,
    LB: 60, DL: 36, CB: 30, S: 36
  };
  const ceiling = Number(ceilings[position] || 40);
  const rank = clamp(Number(ranking.averageRank), 1, ceiling);
  const rankScore = clamp(100 - (((rank - 1) / Math.max(1, ceiling - 1)) * 100), 0, 100);

  // IDP: one valid source is used at full value; two valid sources are averaged
  // equally before reaching this function. Expert count is informational only.
  if (idpPosition) {
    return clamp(Math.round(rankScore * 100) / 100, 0, 100);
  }

  const confidence = clamp(Number(ranking.confidence ?? 100), 0, 100);

  // Existing offensive ranking behavior remains unchanged.
  return clamp(Math.round((rankScore * 0.90) + (confidence * 0.10)), 0, 100);
}


function productionSnapshot(player = {}) {
  return player?.production && typeof player.production === "object" ? player.production : {};
}
function lflProductionScore(player = {}) {
  const production = productionSnapshot(player);
  const actualAverage = Number(production.seasonActualAverage);
  const actualPoints = Number(production.seasonActualPoints);
  const benchmark = historicalPositionAverage(player.position);
  const history = historicalProductionIndex(player.position);
  if (!(actualAverage > 0) || !(actualPoints > 0) || benchmark <= 0) {
    return clamp(Math.round(history * 0.25), 0, 100);
  }
  // A positional benchmark is a strong season, not an automatic 100.
  // Above-benchmark players remain distinguishable instead of tying at the cap.
  const ratio = actualAverage / benchmark;
  const performance = ratio <= 1 ? ratio * 76 : 76 + ((ratio - 1) * 40);
  return clamp(Math.round((performance * 0.85) + (history * 0.15)), 0, 100);
}
function roleOpportunityScore(player = {}, posts = []) {
  const production = productionSnapshot(player);
  const actualAverage = Number(production.seasonActualAverage);
  const historicalAverage = historicalPositionAverage(player.position);
  const started = clamp(Number(player.percentStarted || 0), 0, 100);
  const role = roleOpportunitySignal(player, posts);
  const productionRole = actualAverage > 0 && historicalAverage > 0
    ? clamp((actualAverage / historicalAverage) * 100, 0, 100) : 0;
  const marketRole = clamp(started * 2.25, 0, 100);
  let score = (productionRole * 0.70) + (marketRole * 0.30) + (role.adjustment * 1.5);
  if (productionRole === 0 && started < 1 && role.adjustment <= 0) score = Math.min(score, 8);
  return clamp(Math.round(score), 0, 100);
}
function healthAvailabilityScore(player = {}) {
  return clamp(Math.round(100 + (injuryAvailabilityAdjustment(player) * 2.5)), 0, 100);
}
function newsMomentumScore(player = {}, posts = []) {
  const news = liveNewsScore(posts, player.name);
  const role = roleOpportunitySignal(player, posts);
  if (!news && !role.adjustment) return 50;
  return clamp(Math.round(50 + (news * 2) + (role.adjustment * 1.5)), 0, 100);
}
function universalPlayerScore(player = {}, posts = []) {
  const expert = expertRankingValueScore(player);
  const production = lflProductionScore(player);
  const ctx = playerDecisionContext(player);
  const roleOpportunity = roleOpportunityScore(player, posts);
  const marketValue = playerMarketQuality(player);
  const healthAvailability = healthAvailabilityScore(player);
  const newsMomentum = newsMomentumScore(player, posts);
  let score = clamp(Math.round(
    ((expert == null ? 45 : expert) * 0.25) +
    (production * 0.35) +
    (roleOpportunity * 0.15) +
    (marketValue * 0.15) +
    (healthAvailability * 0.07) +
    (newsMomentum * 0.03)
  ), 0, 100);
  // Historical season averages lag genuine depth-chart changes. Preserve the
  // original LFL production statistic, but recognize corroborated forward value.
  // A weekly-only injury has a much smaller effect than a multiweek absence.
  const verifiedRank = Number(player.expertRanking?.averageRank);
  const rankSupported = Number(player.expertRanking?.expertCount || 0) > 0 && verifiedRank > 0;
  const healthy = !["IR/PUP", "OUT", "DOUBTFUL"].includes(ctx.availability.status);
  if (healthy && ctx.seasonOpportunity > 0) {
    score += Math.round(ctx.seasonOpportunity * 0.42);
    if (rankSupported && canonicalPosition(player.position) === "RB" && verifiedRank <= 24) {
      const floor = 64 + (24 - verifiedRank) * 0.70 + ctx.seasonOpportunity * 0.48;
      score = Math.max(score, Math.round(floor));
    }
    score = clamp(score);
  }
  // An elite overall grade requires elite production AND expert/market support.
  // Kickers can be valuable weekly without being 90+ overall roster assets.
  const eliteEvidence = expert != null && expert >= 85 &&
    production >= 85 && marketValue >= 75 &&
    Number(productionSnapshot(player).seasonActualPoints) > 0;
  if (canonicalPosition(player.position) === "K") score = Math.min(score, 82);
  else if (!eliteEvidence) score = Math.min(score, 89);
  return { score, components: {
    expertConsensus: expert,
    lflProductionHistoricalValue: production,
    roleOpportunity,
    marketValue: Math.round(marketValue),
    healthAvailability,
    newsMomentum,
    forwardOpportunity: ctx.seasonOpportunity,
    opportunityReasons: ctx.notes,
    availabilityStatus: ctx.availability.status,
    production: productionSnapshot(player),
    historicalPositionAverage: historicalPositionAverage(player.position)
  }};
}


// ============================================================
// WEEKLY ADVICE RATING (0-100)
// Separate from the existing season-long Player Score.
// QB/RB/WR/TE: 55% weekly expert consensus, 10% actual LFL production,
// 20% current role, 10% availability, 5% neutral matchup/news.
// IDP and K retain their existing 30/30/20/15/5 weights. IDP missing-rank
// rules and their two-source consensus are unchanged. No ESPN projections.
// Strong multi-expert offensive consensus can establish an elite weekly grade
// for a healthy player, independently of full-season production.
// ============================================================
const WEEKLY_ADVICE_POOLS = {
  QB: 32, RB: 60, WR: 60, TE: 30, K: 30,
  LB: 60, DL: 36, CB: 30, S: 36
};

function weeklyExpertScore(player = {}) {
  const position = canonicalPosition(player.position);
  const ranking = player.expertRanking || null;
  const idpPosition = ["LB", "DL", "CB", "S"].includes(position);

  if (!ranking || !Number.isFinite(Number(ranking.averageRank)) || Number(ranking.averageRank) <= 0) {
    // Final IDP rule: missing both FantasyPros + 4for4 = 0 Expert points.
    // Offense keeps a true missing value so the remaining weekly components can normalize.
    return idpPosition ? 0 : null;
  }

  const ceiling = Number(WEEKLY_ADVICE_POOLS[position] || 40);
  const rank = clamp(Number(ranking.averageRank), 1, ceiling);
  return clamp(Math.round(100 - (((rank - 1) / Math.max(1, ceiling - 1)) * 100)), 0, 100);
}

function weeklyProductionScore(player = {}) {
  const production = productionSnapshot(player);
  const avg = Number(production.seasonActualAverage);
  const actual = Number(production.currentWeekPoints);
  const values = [];
  // ESPN weekly projections are intentionally excluded from Zoo GM ratings.
  if (Number.isFinite(avg) && avg > 0) values.push({ value: avg, weight: 0.35 });
  if (Number.isFinite(actual) && actual > 0) values.push({ value: actual, weight: 0.50 });
  if (!values.length) return { score: 35, average: null, actual: null };
  const weight = values.reduce((sum, item) => sum + item.weight, 0);
  const points = values.reduce((sum, item) => sum + item.value * item.weight, 0) / weight;
  const benchmark = historicalPositionAverage(player.position) || 40;
  // A benchmark week earns ~70, with truly exceptional weeks approaching 100.
  return {
    score: clamp(Math.round((points / benchmark) * 70), 0, 100),
    average: Number.isFinite(avg) && avg > 0 ? Math.round(avg * 10) / 10 : null,
    actual: Number.isFinite(actual) && actual > 0 ? Math.round(actual * 10) / 10 : null
  };
}

function weeklyHealthScore(player = {}) {
  const ctx = playerDecisionContext(player).availability;
  const rawStatus = String(player.injuryStatus || player.status || "ACTIVE").trim().toUpperCase();
  const score = { ACTIVE: 100, QUESTIONABLE: 70, DNP: 65, LIMITED: 75,
    DOUBTFUL: 40, OUT: 15, "IR/PUP": 5 }[ctx.status] ?? 85;
  return { score, status: ctx.status, rawStatus, conflict: ctx.status !== ctx.raw };
}

function weeklyRoleScore(player = {}, posts = []) {
  // Role is independent of expert rankings and actual production.
  const started = Number(player.percentStarted);
  const role = roleOpportunitySignal(player, posts, "weekly");
  const startedScore = Number.isFinite(started) && started > 0
    ? clamp(started * 1.15, 0, 100) : 35;
  const ctx = playerDecisionContext(player);
  const rank = Number(player.expertRanking?.averageRank);
  const credibleRank = Number(player.expertRanking?.expertCount || 0) > 0 && rank > 0;
  const usageFloor = ctx.weeklyOpportunity > 0 && credibleRank && rank <= 24
    ? 45 + ctx.weeklyOpportunity * 1.2 : 0;
  const score = Math.max(usageFloor, startedScore * 0.65 + 35 * 0.35 + role.adjustment * 1.5);
  return clamp(Math.round(score), 0, 100);
}

function weeklyAdviceRating(player = {}, posts = []) {
  const position = canonicalPosition(player.position);
  const expert = weeklyExpertScore(player);
  const production = weeklyProductionScore(player);
  const health = weeklyHealthScore(player);
  const role = weeklyRoleScore(player, posts);
  const matchupNews = 50;
  const idpPosition = ["LB", "DL", "CB", "S"].includes(position);

  // Weekly expert consensus should drive start/sit decisions, especially
  // for offense. Preserve the prior IDP/K calibration and LFL actuals.
  const offense = ["QB", "RB", "WR", "TE"].includes(position);
  const weights = offense
    ? { expert: 0.55, production: 0.10, role: 0.20, health: 0.10, matchup: 0.05 }
    : { expert: 0.30, production: 0.30, role: 0.20, health: 0.15, matchup: 0.05 };
  const hasExpert = expert != null;
  const expertWeight = hasExpert ? weights.expert : 0;
  const otherWeight = hasExpert ? 1 : 1 - weights.expert;
  let score = (
    (hasExpert ? expert * expertWeight : 0) +
    (production.score * weights.production) +
    (role * weights.role) +
    (health.score * weights.health) +
    (matchupNews * weights.matchup)
  ) / otherWeight;
  // A recent role change makes full-season usage less predictive of this week.
  // Do not fabricate LFL points: add a transparent forward-opportunity signal.
  const ctx = playerDecisionContext(player);
  const rank = Number(player.expertRanking?.averageRank);
  if (health.score >= 90 && ctx.weeklyOpportunity > 0) {
    score += ctx.weeklyOpportunity * 0.40;
    if (position === "RB" && Number(player.expertRanking?.expertCount || 0) > 0 && rank > 0 && rank <= 24) {
      const floor = 69 + (24 - rank) * 0.70 + ctx.weeklyOpportunity * 0.48;
      score = Math.max(score, Math.min(94, floor));
    }
  }
  // The weekly ranking column uses consensusRank; the average of individual
  // ranks must also be strong so a sparse or optimistic ordinal alone is not
  // sufficient. Top-tier thresholds reflect LFL starting demand, not names.
  const consensusRank = Number(player.expertRanking?.consensusRank);
  const expertCount = Number(player.expertRanking?.expertCount || 0);
  const availableExperts = Number(player.expertRanking?.availableExpertCount || 0);
  const eliteLimit = { QB: 5, RB: 12, WR: 12, TE: 5 }[position] || 0;
  const rankForFloor = Math.max(rank || 0, consensusRank || 0);
  const eliteConsensus = offense && health.status === "ACTIVE" &&
    expertCount >= Math.max(3, Math.ceil(availableExperts * 0.60)) &&
    rank > 0 && rankForFloor <= eliteLimit && ctx.directRole >= 0;
  const consensusFloor = eliteConsensus
    ? Math.round(92 + 6 * (1 - (Math.max(1, rankForFloor) - 1) / Math.max(1, eliteLimit - 1)))
    : null;
  if (consensusFloor != null) score = Math.max(score, consensusFloor);

  // Availability always wins, even if the rankings are optimistic.
  if (["OUT", "IR/PUP", "INACTIVE", "SUSPENDED"].includes(health.status)) score = 0;
  else if (health.score <= 40) score = Math.min(score, 50);
  // For offense, actual LFL production is supporting evidence (10%), not a
  // second mandatory gate on an otherwise well-supported current-week rating.
  // Preserve the original IDP/K corroboration rules.
  const corroborated = expert >= 85 && role >= 65 && health.score >= 90 &&
    ((offense ? expertCount >= 3 : production.score >= 85) ||
      (ctx.weeklyOpportunity >= 20 && expertCount >= 2));
  if (!(eliteConsensus || corroborated)) score = Math.min(score, 89);
  return {
    score: clamp(Math.round(score), 0, 100),
    components: {
      weeklyExpertConsensus: expert,
      consensusRank: consensusRank > 0 ? consensusRank : null,
      consensusFloor,
      ratingWeights: weights,
      currentRoleOpportunity: role,
      recentLflProduction: production.score,
      healthAvailability: health.score,
      matchupNews,
      forwardOpportunity: ctx.weeklyOpportunity,
      opportunityReasons: ctx.notes,
      averagePoints: production.average,
      currentWeekActual: production.actual,
      status: health.status,
      rawStatus: health.rawStatus,
      statusConflict: health.conflict,
      averageRank: rank > 0 && Number.isFinite(rank) ? rank : null,
      expertCount
    }
  };
}

function blendExpertRanking(baseScore, player = {}) {
  const rankingScore = expertRankingValueScore(player);
  if (rankingScore == null) return clamp(Math.round(baseScore), 0, 100);
  return clamp(Math.round((Number(baseScore) * 0.80) + (rankingScore * 0.20)), 0, 100);
}

function acquisitionScore(player = {}, rosterCounts = {}, posts = [], watchContext = null) {
  const position = canonicalPosition(player.position);
  const profile = getPositionProfile(position);
  const need = rosterNeedScore(position, rosterCounts);
  const marketQuality = playerMarketQuality(player);
  const news = liveNewsScore(posts, player.name);
  const lflValue = positionLflValue(position);
  const history = historicalProductionIndex(position);
  const context = candidateContext(player, watchContext);
  const availability = playerAvailabilityContext(player, posts);

  let score =
    (need * 0.70) +
    (lflValue * 0.40) +
    (history * 0.12) +
    (marketQuality * 0.12) +
    (news * 0.85) +
    (context.watchPriorityBonus * 0.80) +
    (profile.benchBias * 0.35) +
    availability.totalAdjustment;

  const current = Number(rosterCounts[position] || 0);
  const preferred = getPreferredCount(position);

  // In this LFL, six IDPs start every week and big plays are massively rewarded
  // (sack 15, INT 22, PD 12, safety 25). A defensive player with starter/upside
  // value should not be buried simply because Zoo normally carries one DL/CB/S.
  if (["LB", "DL", "CB", "S"].includes(position)) {
    score += profile.scoringLeverage * 0.10;
    score += profile.starterDemand * 0.08;
  }

  if (position === "LB") score += 7;
  if (["DL", "CB", "S"].includes(position)) score += 5;

  if (
    LFL_CONFIG.philosophy.singleCarryPositions.includes(position) &&
    current >= preferred
  ) {
    const defensiveStarterChallenge = ["DL", "CB", "S"].includes(position);
    score -= defensiveStarterChallenge ? 7 : 20;
  }

  if (["RB", "WR", "LB"].includes(position) && current < preferred) {
    score += 8;
  }

  // RB inventory still has special trade/attrition value in the LFL, but no
  // longer receives enough of an automatic boost to suppress elite IDP targets.
  if (position === "RB") score += 5;

  // If a player is already on Zoo's Watch List, use that work as a corroborating
  // signal rather than creating a second, contradictory ranking system.
  if (context.watchPriorityScore > 0) {
    score = Math.max(score, context.watchPriorityScore * 0.94);
  }

  return blendExpertRanking(score, player);
}

function lflBestPlayerScore(player = {}, rosterCounts = {}, posts = [], watchContext = null) {
  return universalPlayerScore(player, posts).score;
}

function buildWatchListIntelligence(
  watchList = [],
  playerCatalog = [],
  espnData = {},
  posts = [],
  byeTeams = null
) {
  const zooRoster = getZooRoster(espnData);
  const counts = countRosterPositions(zooRoster);
  const results = [];

  for (const watchPlayer of watchList) {
    const catalogPlayer = playerCatalog.find(
      player =>
        (watchPlayer.playerId && String(player.playerId || "") === String(watchPlayer.playerId)) ||
        normalize(player.name) === normalize(watchPlayer.name)
    ) || watchPlayer;

    const position = canonicalPosition(catalogPlayer.position);
    const profile = getPositionProfile(position);
    const need = rosterNeedScore(position, counts);
    const news = liveNewsScore(posts, catalogPlayer.name);
    const marketQuality = playerMarketQuality(catalogPlayer);
    const historicalIndex = historicalProductionIndex(position);
    const lflValue = positionLflValue(position);
    const availability = playerAvailabilityContext(catalogPlayer, posts);

    const replacementValue = clamp(
      Math.round(
        (lflValue * 0.55) +
        (historicalIndex * 0.25) +
        (marketQuality * 0.20)
      ),
      0,
      100
    );

    const claimRisk = clamp(
      Math.round(
        (Number(catalogPlayer.percentOwned || 0) * 0.55) +
        (Number(catalogPlayer.percentStarted || 0) * 1.05)
      ),
      0,
      100
    );

    let score = lflBestPlayerScore(catalogPlayer, counts, posts, watchPlayer);

    const currentCount = Number(counts[position] || 0);
    const preferred = getPreferredCount(position);
    const redundantSingle =
      LFL_CONFIG.philosophy.singleCarryPositions.includes(position) &&
      currentCount >= preferred;

    const season = universalPlayerScore(catalogPlayer, posts);
    score = season.score;
    const weekly = weeklyAdviceRating(catalogPlayer, posts);
    const onBye = zooPlayerOnBye(catalogPlayer, byeTeams);

    let recommendation = "IGNORE";
    if (catalogPlayer.ownershipStatus === "LFL OWNED") {
      recommendation = score >= 72 ? "TRADE WATCH" : "OWNED - MONITOR";
    } else if (catalogPlayer.ownershipStatus === "ZOO") {
      recommendation = "ON ZOO ROSTER";
    } else if (catalogPlayer.ownershipStatus !== "AVAILABLE") {
      recommendation = "VERIFY OWNERSHIP";
    } else if (score >= 82) {
      recommendation = "ADD NOW";
    } else if (score >= 68) {
      recommendation = "WATCH CLOSELY";
    } else if (score >= 50) {
      recommendation = "HOLD";
    }

    const reasons = [];
    if (position === "RB") reasons.push("LFL RB scarcity + trade inventory value");
    if (need >= 20) reasons.push(`Zoo needs ${position} depth`);
    if (position === "LB") reasons.push("LFL starts 3 LBs and rewards tackle/splash production heavily");
    if (["DL", "CB", "S"].includes(position)) reasons.push(`LFL ${position} scoring can create a meaningful starter upgrade`);
    if (redundantSingle && !["DL", "CB", "S"].includes(position)) reasons.push(`Zoo normally carries one ${position}`);
    if (news >= 15) reasons.push("actionable live news");
    if (claimRisk >= 60) reasons.push("elevated waiver claim risk");
    if (historicalIndex >= 60) reasons.push(`strong 2023-2025 LFL scoring environment for ${position}`);
    if (availability.injuryAdjustment <= -24) reasons.push(`major availability penalty: ${playerDecisionContext(catalogPlayer).availability.status}`);
    else if (availability.injuryAdjustment < 0) reasons.push(`injury/status penalty: ${playerDecisionContext(catalogPlayer).availability.status}`);
    reasons.push(...availability.roleNotes);
    if (!reasons.length) reasons.push("depth value versus current Zoo construction");

    results.push({
      playerId: catalogPlayer.playerId || watchPlayer.playerId || null,
      name: catalogPlayer.name,
      position,
      nflTeam: catalogPlayer.nflTeam || "",
      ownershipStatus: catalogPlayer.ownershipStatus || "UNKNOWN",
      lflTeam: catalogPlayer.lflTeam || "",
      priorityScore: score,
      zooValueScore: score,
      seasonLongRating: score,
      weeklyAdviceRating: onBye ? 0 : weekly.score,
      weeklyStatus: onBye ? "BYE" : weekly.components.status,
      weeklyComponents: weekly.components,
      recommendation,
      components: {
        ...season.components,
        expertRanking: catalogPlayer.expertRanking || null,
        claimRisk,
        replacementValue
      },
      injuryStatus: playerDecisionContext(catalogPlayer).availability.status,
      historicalPositionAverage: historicalPositionAverage(position),
      currentZooCount: currentCount,
      preferredZooCount: preferred,
      reasons
    });
  }

  return results.sort((a, b) => b.priorityScore - a.priorityScore);
}

function isActiveNflPlayer(player = {}) {
  return Boolean(normalizeNflTeam(player.nflTeam || ""));
}

function buildSuggestedWatchList(
  watchList = [], espnData = {}, posts = [], limit = 8,
  watchListIntelligence = [], byeTeams = null
) {
  const counts = countRosterPositions(getZooRoster(espnData));
  const watchedIds = new Set(), watchedNames = new Set();
  for (const player of watchList) {
    const id = lflIdentity(player);
    if (id.id) watchedIds.add(id.id);
    if (id.name) watchedNames.add(id.name);
  }
  const rankOf = p => {
    const ranking = p?.expertRanking || p?.components?.expertRanking || {};
    const raw = Number(ranking.consensusRank || ranking.averageRank);
    return Number(ranking.expertCount || 0) > 0 && Number.isFinite(raw) && raw > 0 ? raw : null;
  };
  const playable = status => !["OUT","IR/PUP","DOUBTFUL","BYE","INACTIVE","SUSPENDED"].includes(String(status || "").toUpperCase());
  // Compare against the lowest-ranked currently playable watched player
  // at each position. A new candidate can improve an existing watch slot
  // even if the user already watches another higher-ranked player there.
  const watchedLowest = new Map();
  for (const player of watchListIntelligence) {
    const pos = canonicalPosition(player.position);
    const rank = rankOf(player);
    if (rank == null || !playable(player.weeklyStatus || player.injuryStatus)) continue;
    const existing = watchedLowest.get(pos);
    if (!existing || rank > existing.rank) watchedLowest.set(pos, { player, rank });
  }

  const candidates = verifiedAvailablePlayers(espnData)
    .filter(player => {
      if (!player?.name || !isActiveNflPlayer(player)) return false;
      const pos = canonicalPosition(player.position), id = lflIdentity(player);
      if (!pos || pos === "D/ST" || watchedIds.has(id.id) || watchedNames.has(id.name)) return false;
      return playable(playerDecisionContext(player).availability.status) && !zooPlayerOnBye(player, byeTeams);
    })
    .map(player => {
      const position = canonicalPosition(player.position);
      const availability = playerAvailabilityContext(player, posts);
      const season = universalPlayerScore(player, posts);
      const weekly = weeklyAdviceRating(player, posts);
      const rank = rankOf(player);
      const comparison = watchedLowest.get(position);
      const betterRank = rank != null && comparison && rank < comparison.rank;
      const watchedWeekly = comparison?.player?.weeklyAdviceRating;
      const weeklyGain = betterRank && watchedWeekly != null && Number.isFinite(Number(watchedWeekly))
        ? weekly.score - Number(watchedWeekly) : null;
      const reasons = [];
      if (betterRank) {
        reasons.push(position + " expert #" + rank + " vs " + comparison.player.name +
          " #" + comparison.rank + (weeklyGain != null
            ? "; weekly " + weekly.score + " vs " + watchedWeekly : ""));
      } else if (rank != null) {
        reasons.push(position + " expert #" + rank + "; weekly value " + weekly.score);
      }
      if (rosterNeedScore(position, counts) >= 24) reasons.push("Zoo needs " + position + " depth");
      reasons.push(...availability.roleNotes);
      if (!reasons.length) reasons.push("Season and weekly value justify reviewing this available player");
      // Weekly priority is intentionally different from permanent roster value.
      const candidateScore = Math.round(weekly.score * 0.70 + season.score * 0.30);
      return {
        playerId: player.playerId || null, name: player.name, position,
        nflTeam: player.nflTeam || "", ownershipStatus: "AVAILABLE",
        injuryStatus: weekly.components.status,
        zooValueScore: season.score, priorityScore: season.score,
        seasonLongRating: season.score, weeklyAdviceRating: weekly.score,
        weeklyStatus: weekly.components.status, weeklyComponents: weekly.components,
        expertConsensusRank: rank, weeklyRankUpgrade: Boolean(betterRank),
        weeklyUpgradeOver: betterRank ? comparison.player.name : "",
        weeklyValueGain: weeklyGain,
        candidateScore, recommendation: betterRank ? (weeklyGain > 0 ? "REVIEW WEEKLY UPGRADE" : "REVIEW HIGHER RANK") :
          candidateScore >= 75 ? "ADD TO WATCH LIST" : "WATCH CLOSELY",
        onWatchList: false, watchListStatus: "NOT ON WATCH LIST",
        percentOwned: player.percentOwned ?? null, percentStarted: player.percentStarted ?? null,
        components: { ...season.components, expertRanking: player.expertRanking || null },
        reasons
      };
    })
    // Do not recommend unranked fringe players solely to fill eight slots.
    .filter(p => p.weeklyRankUpgrade || p.candidateScore >= 60)
    .sort((a,b) => Number(b.weeklyRankUpgrade) - Number(a.weeklyRankUpgrade) ||
      b.candidateScore - a.candidateScore ||
      (b.weeklyAdviceRating - a.weeklyAdviceRating) ||
      (a.expertConsensusRank ?? Infinity) - (b.expertConsensusRank ?? Infinity));

  // Surface the best higher-ranked option at each watched position before
  // filling the remaining slots. This prevents RB/WR volume hiding TE upgrades.
  const picks = [], chosen = new Set(), covered = new Set();
  const take = p => { if (!chosen.has(p.name) && picks.length < limit) { picks.push(p); chosen.add(p.name); } };
  for (const p of candidates) {
    if (!p.weeklyRankUpgrade || covered.has(p.position)) continue;
    covered.add(p.position);
    take(p);
  }
  for (const p of candidates) take(p);
  return picks;
}

function simulateCountsAfterCut(counts = {}, cutPosition = "") {
  const next = { ...counts };
  const p = canonicalPosition(cutPosition);
  next[p] = Math.max(0, Number(next[p] || 0) - 1);
  return next;
}

function buildBestAvailableOptions(
  espnData = {},
  posts = [],
  counts = {},
  limit = 12,
  watchListIntelligence = []
) {
  const watchMap = new Map();

  for (const item of watchListIntelligence || []) {
    if (item?.playerId != null) watchMap.set(`id:${String(item.playerId)}`, item);
    if (item?.name) watchMap.set(`name:${normalize(item.name)}`, item);
  }

  return verifiedAvailablePlayers(espnData)
    .filter(player => player && player.name && isActiveNflPlayer(player) && canonicalPosition(player.position) !== "D/ST")
    .map(player => {
      const watchContext =
        watchMap.get(`id:${String(player.playerId || "")}`) ||
        watchMap.get(`name:${normalize(player.name)}`) ||
        null;

      const zooValueScore = universalPlayerScore(player, posts).score;

      return {
        ...player,
        injuryStatus: playerDecisionContext(player).availability.status,
        position: canonicalPosition(player.position),
        acquisitionScore: zooValueScore,
        zooValueScore,
        onWatchList: Boolean(watchContext),
        watchRecommendation: watchContext?.recommendation || "",
        lflPositionValue: positionLflValue(player.position)
      };
    })
    .sort((a, b) => {
      if (b.zooValueScore !== a.zooValueScore) return b.zooValueScore - a.zooValueScore;
      if (Boolean(b.onWatchList) !== Boolean(a.onWatchList)) return Number(b.onWatchList) - Number(a.onWatchList);
      return playerMarketQuality(b) - playerMarketQuality(a);
    })
    .slice(0, limit);
}


function isPositiveAvailabilityStatus(status = "") {
  return ["FULL", "RETURNED", "CLEARED", "EXPECTED TO PLAY", "PRACTICING"].includes(String(status));
}

function isNegativeAvailabilityStatus(status = "") {
  return ["IR/PUP", "OUT", "GAME-TIME DECISION", "DOUBTFUL", "QUESTIONABLE", "DNP", "LIMITED"].includes(String(status));
}

function currentNewsAvailability(player = {}, posts = []) {
  // All status consumers (health, roster decisions, lineup) share this record.
  // Fallback supports isolated calls and never uses a whole-article status.
  if (player._zooDecision) return player._zooDecision.availability;
  const evidence = [...posts].filter(p => decisionTime(p))
    .sort((a,b) => decisionTime(b) - decisionTime(a))
    .map(post => ({ ...directDecisionSignal(post, player.name), post }))
    .find(item => item.status);
  return effectiveAvailability(player, evidence);
}

function isZooStarter(player = {}) {
  const slot = String(player.rosterStatus || player.lineupSlot || "").toUpperCase();
  if (!slot) return false;
  return !/(^BE$|BENCH|IR|INJURED RESERVE)/.test(slot);
}

function inferEmptyStartingPositions(roster = []) {
  const starters = roster.filter(isZooStarter);
  const counts = countRosterPositions(starters, { includeIR: true });
  const missing = [];

  const fixedRequirements = {
    QB: 1,
    RB: 2,
    WR: 2,
    TE: 1,
    LB: 3,
    DL: 1,
    CB: 1,
    S: 1,
    K: 1
  };

  for (const [position, required] of Object.entries(fixedRequirements)) {
    const current = Number(counts[position] || 0);
    for (let i = current; i < required; i += 1) missing.push(position);
  }

  // LFL has one RB/WR flex in addition to 2 RB + 2 WR.
  const rbWrStarters = Number(counts.RB || 0) + Number(counts.WR || 0);
  if (rbWrStarters < 5) missing.push("RB_WR");

  return missing;
}

function buildStartingLineupAlerts(
  espnData = {},
  posts = [],
  byeTeams = null
) {
  const roster = getZooRoster(espnData);
  const alerts = [];

  for (const player of roster) {
    if (!isZooStarter(player)) continue;

    if (zooPlayerOnBye(player, byeTeams)) {
      alerts.push({
        playerId: player.playerId || null,
        player: player.name,
        position: canonicalPosition(player.position),
        nflTeam: player.nflTeam || "",
        lineupStatus: player.lineupSlot || player.rosterStatus || "",
        availabilityStatus: "BYE",
        severity: "URGENT",
        action: "CHANGE LINEUP",
        reason: player.name + " is on BYE this week",
        source: "ESPN NFL Schedule",
        publishedAt: "",
        link: ""
      });
      continue;
    }

    const news = currentNewsAvailability(player, posts);
    const status = String(news.status || "").toUpperCase();

    let severity = "";
    let action = "";
    let reason = "";

    if (["OUT", "IR/PUP"].includes(status)) {
      severity = "URGENT";
      action = "CHANGE LINEUP";
      reason = `${player.name} is ${status}`;
    } else if (status === "GAME-TIME DECISION" || status === "DOUBTFUL") {
      severity = "URGENT";
      action = "PREPARE REPLACEMENT";
      reason = `${player.name} is ${status}`;
    } else if (["QUESTIONABLE", "DNP", "LIMITED"].includes(status)) {
      severity = "IMPORTANT";
      action = "MONITOR LINEUP";
      reason = `${player.name} is ${status}`;
    }

    if (severity) {
      alerts.push({
        playerId: player.playerId || null,
        player: player.name,
        position: canonicalPosition(player.position),
        nflTeam: player.nflTeam || "",
        lineupStatus: player.lineupSlot || player.rosterStatus || "",
        availabilityStatus: status,
        severity,
        action,
        reason,
        source: news.post?.author || news.post?.handle || "ESPN / Player News",
        publishedAt: news.publishedAt || "",
        link: news.post?.link || ""
      });
    }
  }

  const expectedStarterCount = Number(LFL_CONFIG.starters || 14);
  const actualStarterCount = roster.filter(isZooStarter).length;
  if (actualStarterCount < expectedStarterCount) {
    const missingPositions = inferEmptyStartingPositions(roster);
    const missingCount = Math.max(1, expectedStarterCount - actualStarterCount);
    const slots = missingPositions.length
      ? missingPositions.slice(0, missingCount)
      : Array(missingCount).fill("UNKNOWN");

    for (const position of slots) {
      alerts.push({
        playerId: null,
        player: position === "UNKNOWN" ? "EMPTY STARTING POSITION" : `EMPTY ${position} STARTER`,
        position,
        nflTeam: "",
        lineupStatus: "",
        availabilityStatus: "EMPTY",
        severity: "URGENT",
        action: "SET LINEUP",
        reason: position === "UNKNOWN"
          ? `Zoo has ${actualStarterCount} of ${expectedStarterCount} starting slots filled`
          : `Zoo has an empty ${position} starting slot (${actualStarterCount} of ${expectedStarterCount} starters filled)`,
        source: "ESPN",
        publishedAt: "",
        link: ""
      });
    }
  }

  const priority = { URGENT: 3, IMPORTANT: 2, WATCH: 1 };
  return alerts.sort((a, b) => (priority[b.severity] || 0) - (priority[a.severity] || 0));
}

function replacementPoolForPosition(roster = [], position = "") {
  const p = canonicalPosition(position);
  const eligible = new Set([p]);
  if (p === "RB_WR") {
    eligible.add("RB");
    eligible.add("WR");
  }

  return roster.filter(player =>
    !isZooStarter(player) &&
    !/^(IR|INJURED RESERVE)$/.test(String(player.rosterStatus || player.lineupSlot || "").toUpperCase()) &&
    eligible.has(canonicalPosition(player.position))
  );
}

function buildReplacementRecommendations(
  espnData = {},
  posts = [],
  watchListIntelligence = [],
  lineupAlerts = [],
  byeTeams = null
) {
  const roster = getZooRoster(espnData);
  const counts = countRosterPositions(roster);
  const results = [];

  for (const alert of lineupAlerts) {
    if (!alert.position || alert.position === "UNKNOWN") continue;

    const slot = String(alert.lineupStatus || "").toUpperCase();
    const eligiblePosition = /FLEX|RB\/WR|RB_WR|RB-WR/.test(slot) ? "RB_WR" : alert.position;
    const isEligible = p => p === eligiblePosition ||
      (eligiblePosition === "RB_WR" && ["RB", "WR"].includes(p));
    const playable = p => !["OUT", "IR/PUP", "DOUBTFUL"].includes(currentNewsAvailability(p, posts).status) && !zooPlayerOnBye(p, byeTeams);
    const bench = replacementPoolForPosition(roster, eligiblePosition).filter(playable)
      .map(player => ({
        source: "ZOO BENCH",
        playerId: player.playerId || null,
        name: player.name,
        position: canonicalPosition(player.position),
        nflTeam: player.nflTeam || "",
        score: weeklyAdviceRating(player, posts).score
      }))
      .sort((a, b) => b.score - a.score);

    const watch = (watchListIntelligence || [])
      .filter(player => {
        const p = canonicalPosition(player.position);
        return isEligible(p);
      })
      .filter(player => player.ownershipStatus === "AVAILABLE" && isActiveNflPlayer(player))
      .map(player => verifiedAvailablePlayers(espnData).find(p => normalize(p.name) === normalize(player.name)))
      .filter(player => player && playable(player))
      .map(player => ({
        source: "WATCH LIST",
        playerId: player.playerId || null,
        name: player.name,
        position: canonicalPosition(player.position),
        nflTeam: player.nflTeam || "",
        score: weeklyAdviceRating(player, posts).score
      }))
      .sort((a, b) => b.score - a.score);

    const available = verifiedAvailablePlayers(espnData).filter(p => p?.name && isActiveNflPlayer(p) && playable(p))
      .filter(player => {
        const p = canonicalPosition(player.position);
        return isEligible(p);
      })
      .map(player => ({
        source: "LFL WAIVERS",
        playerId: player.playerId || null,
        name: player.name,
        position: canonicalPosition(player.position),
        nflTeam: player.nflTeam || "",
        score: weeklyAdviceRating(player, posts).score
      }));

    const best = [...bench, ...watch, ...available]
        .filter(player => !zooPlayerOnBye(player, byeTeams))
      .sort((a, b) => b.score - a.score)[0] || null;

    results.push({
      problemPlayer: alert.player,
      problemPosition: alert.position,
      problemStatus: alert.availabilityStatus,
      severity: alert.severity,
      recommendation: best
        ? alert.availabilityStatus === "EMPTY"
          ? `${alert.position} EMPTY → ${best.source === "ZOO BENCH" ? "START" : "CONSIDER"} ${best.name}`
          : `${alert.player} ${alert.availabilityStatus} → ${best.source === "ZOO BENCH" ? "START" : "CONSIDER"} ${best.name}`
        : alert.availabilityStatus === "EMPTY"
          ? `${alert.position} EMPTY → NO CLEAR REPLACEMENT`
          : `${alert.player} ${alert.availabilityStatus} → NO CLEAR REPLACEMENT`,
      bestReplacement: best,
      noWaiverMoveNeeded: Boolean(best && best.source === "ZOO BENCH")
    });
  }

  return results;
}

function easternDayParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    hour12: false
  }).formatToParts(now);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function kickerMustBeProtectedNow() {
  // Sunday is treated as lineup-balance day. During the rest of the week, the
  // kicker spot may be used temporarily to buy decision time.
  return easternDayParts().weekday === "Sun";
}

function buildAddDropDecisions(
  espnData = {},
  posts = [],
  watchListIntelligence = [],
  expendability = {}
) {
  const roster = getZooRoster(espnData);
  const counts = countRosterPositions(roster);
  const protectKicker = kickerMustBeProtectedNow();
  const rosterKickers = roster.filter(player => canonicalPosition(player.position) === "K");
  const hasKicker = rosterKickers.length > 0;

  const available = buildBestAvailableOptions(
    espnData,
    posts,
    counts,
    30,
    watchListIntelligence
  );

  const drops = (expendability.all || []).slice(0, 12);
  const decisions = [];

  // If Zoo reaches Sunday without a kicker, restoring a starting K becomes the
  // first roster-management priority.
  if (protectKicker && !hasKicker) {
    const kicker = available
      .filter(player => canonicalPosition(player.position) === "K")
      .sort((a, b) => Number(b.zooValueScore || 0) - Number(a.zooValueScore || 0))[0];
    const drop = drops.find(item => {
      if (canonicalPosition(item.position) === "K") return false;
      const rosterPlayer = roster.find(p => String(p.playerId || "") === String(item.playerId || "") || normalize(p.name) === normalize(item.name));
      return rosterPlayer && lflBestPlayerScore(rosterPlayer, counts, posts, null) < 85;
    }) || null;

    if (kicker) {
      decisions.push({
        add: {
          playerId: kicker.playerId || null,
          name: kicker.name,
          position: "K",
          nflTeam: kicker.nflTeam || "",
          zooValueScore: Number(kicker.zooValueScore || 0)
        },
        drop: drop ? {
          playerId: drop.playerId || null,
          name: drop.name,
          position: drop.position,
          nflTeam: drop.nflTeam || "",
          keepValue: 0,
          expendabilityScore: drop.expendabilityScore
        } : null,
        rosterValueChange: 0,
        verdict: "REQUIRED",
        recommendation: drop
          ? `RESTORE KICKER · ADD ${kicker.name} · DROP ${drop.name}`
          : `RESTORE KICKER · ADD ${kicker.name}`,
        strategy: "GAME-DAY KICKER REQUIREMENT",
        reason: "Zoo must restore a playable starting kicker before the lineup matters."
      });
    }
  }

  for (const add of available) {
    if (decisions.some(item => normalize(item.add?.name) === normalize(add.name))) continue;
    if (["OUT","IR/PUP","DOUBTFUL"].includes(currentNewsAvailability(add, posts).status)) continue;

    const watchRecommendation = normalize(add.watchRecommendation || add.recommendation || "");
    if (watchRecommendation === "ignore") continue;

    let bestPair = null;

    for (const drop of drops) {
      const dropPlayer = roster.find(player =>
        String(player.playerId || "") === String(drop.playerId || "") ||
        normalize(player.name) === normalize(drop.name)
      );
      if (!dropPlayer) continue;

      const dropPosition = canonicalPosition(dropPlayer.position);
      const onlyKicker = dropPosition === "K" && rosterKickers.length === 1;
      if (protectKicker && onlyKicker) continue;

      const keepValue = lflBestPlayerScore(dropPlayer, counts, posts, null);
      const addValue = Number(add.zooValueScore || add.acquisitionScore || 0);
      const rosterGain = Math.round(addValue - keepValue);
      // Protect established elite players from inconsistent value scales.
      // A legitimate waiver recommendation must improve the actual roster.
      const weeklyRanks = dropPlayer.expertRanking || dropPlayer.weeklyExpertRankings || dropPlayer.expertRankings || {};
      const expertRank = Number(
        dropPlayer.consensusRank || dropPlayer.weeklyConsensusRank ||
        weeklyRanks.consensusRank || weeklyRanks.averageRank || 0
      );
      const isElite = (expertRank > 0 && expertRank <= 12) || keepValue >= 85;
      if (isElite || rosterGain < 8) continue;

      const pair = {
        add: {
          playerId: add.playerId || null,
          name: add.name,
          position: add.position,
          nflTeam: add.nflTeam || "",
          zooValueScore: addValue
        },
        drop: {
          playerId: drop.playerId || null,
          name: drop.name,
          position: drop.position,
          nflTeam: drop.nflTeam || "",
          keepValue,
          expendabilityScore: drop.expendabilityScore
        },
        rosterValueChange: rosterGain,
        verdict: rosterGain >= 8 ? "YES" : rosterGain >= 1 ? "MARGINAL" : "NO",
        recommendation: `ADD ${add.name} · DROP ${drop.name}`,
        strategy: "PERMANENT ROSTER MOVE",
        reason: `Zoo value ${addValue} vs. keep value ${keepValue}.`
      };

      if (!bestPair || pair.rosterValueChange > bestPair.rosterValueChange) bestPair = pair;
    }

    // During the week, Zoo may intentionally use its only K slot as temporary
    // roster storage for a genuinely strong target. This is not a permanent cut.
    if (!protectKicker && rosterKickers.length === 1 && Number(add.zooValueScore || 0) >= 75) {
      const kicker = rosterKickers[0];
      const temporaryPair = {
        add: {
          playerId: add.playerId || null,
          name: add.name,
          position: add.position,
          nflTeam: add.nflTeam || "",
          zooValueScore: Number(add.zooValueScore || 0)
        },
        drop: {
          playerId: kicker.playerId || null,
          name: kicker.name,
          position: "K",
          nflTeam: kicker.nflTeam || "",
          keepValue: lflBestPlayerScore(kicker, counts, posts, null),
          expendabilityScore: 0
        },
        rosterValueChange: Math.max(0, Number(add.zooValueScore || 0) - 70),
        verdict: "TEMPORARY",
        recommendation: `TEMPORARY K DROP · ADD ${add.name}`,
        strategy: "BUY DECISION TIME",
        reason: `Use the kicker slot temporarily, then restore a starting K before Sunday lineup lock.`
      };

      if (!bestPair || temporaryPair.rosterValueChange > bestPair.rosterValueChange) bestPair = temporaryPair;
    }

    if (bestPair && bestPair.verdict !== "NO") {
      decisions.push(bestPair);
    }

    if (decisions.length >= 3) break;
  }

  return decisions
    .sort((a, b) => {
      if (a.verdict === "REQUIRED" && b.verdict !== "REQUIRED") return -1;
      if (b.verdict === "REQUIRED" && a.verdict !== "REQUIRED") return 1;
      return Number(b.add?.zooValueScore || 0) - Number(a.add?.zooValueScore || 0) ||
        Number(b.rosterValueChange || 0) - Number(a.rosterValueChange || 0);
    })
    .slice(0, 3);
}

function buildOpponentIntelligence(posts = [], hours = 12) {
  const cutoff = Date.now() - (hours * 60 * 60 * 1000);

  return posts
    .filter(post => {
      const published = new Date(post.publishedAt || 0).getTime();
      const i = post.intelligence || {};
      return (
        Number.isFinite(published) &&
        published >= cutoff &&
        (i.opponentPlayers || []).length > 0 &&
        i.hasActionableEvent &&
        ["INACTIVE", "INJURY", "PRACTICE", "DEPTH_CHART", "ROLE_WORKLOAD", "TRANSACTION"].includes(i.primaryEvent)
      );
    })
    .map(post => {
      const players = post.intelligence.opponentPlayers || [];
      const primaryPlayer = players[0] || null;
      const rawText = post.text || post.title || "";
      const whatHappened = cleanSourceText(rawText)
        .replace(/Link copied to clipboard!/gi, " ")
        .replace(/\s+Category:\s*.*$/i, "")
        .replace(/\s+/g, " ")
        .trim();

      return {
        players,
        player: typeof primaryPlayer === "string" ? primaryPlayer : (primaryPlayer?.name || ""),
        playerName: typeof primaryPlayer === "string" ? primaryPlayer : (primaryPlayer?.name || ""),
        event: getZooUpdateEvent(
          post.intelligence.primaryEvent,
          post.intelligence.eventTypes || [],
          `${post.title || ""} ${post.text || ""}`
        ),
        whatHappened,
        source: post.author || post.handle || "Player News",
        publishedAt: post.publishedAt || "",
        link: post.link || ""
      };
    })
    .sort((a, b) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime())
    .slice(0, 5);
}

function buildOpportunityAlerts(
  espnData = {},
  posts = [],
  suggestedWatchList = [],
  watchListIntelligence = []
) {
  const alerts = [];
  const cutoff = Date.now() - (12 * 60 * 60 * 1000);
  const availableNames = new Set((espnData.availablePlayers || []).map(player => normalize(player.name)));
  const watchNames = new Set((watchListIntelligence || []).map(player => normalize(player.name)));
  const scoreByName = new Map(
    [...(suggestedWatchList || []), ...(watchListIntelligence || [])]
      .map(player => [normalize(player.name), Number(player.zooValueScore || player.priorityScore || 0)])
  );

  for (const post of posts) {
    const published = new Date(post.publishedAt || 0).getTime();
    if (!Number.isFinite(published) || published < cutoff) continue;

    const i = post.intelligence || {};
    const n = normalize(`${post.title || ""} ${post.text || ""}`);
    const positiveSignal =
      /(named starter|starting role|first team|first-team|every down|every-down|green dot|promoted|elevated|increased role|larger role|more snaps|snap share|targets|target share|routes|workload|lead back|rb1|wr1|starting linebacker|starting safety|starting corner)/.test(n);

    if (!positiveSignal) continue;

    const candidates = (i.players || []).filter(player => {
      const name = normalize(player.name);
      return player?.name && isActiveNflPlayer(player) && (
        player.ownershipStatus === "AVAILABLE" ||
        availableNames.has(name) ||
        player.onWatchList ||
        watchNames.has(name)
      );
    });

    for (const candidate of candidates) {
      if (directDecisionSignal(post, candidate.name).role <= 0) continue;
      alerts.push({
        player: candidate.name,
        position: candidate.position || "",
        nflTeam: candidate.nflTeam || "",
        reason: post.text || post.title || "",
        event: i.primaryEvent || "ROLE_WORKLOAD",
        source: post.author || post.handle || "Player News",
        publishedAt: post.publishedAt || "",
        link: post.link || "",
        recommendation: "REVIEW FOR ZOO",
        impactScore: Math.max(60, Number(scoreByName.get(normalize(candidate.name)) || 0))
      });
    }
  }

  // A scored player may qualify even when the source parser summarized the role
  // change rather than producing a dedicated article card. Keep only true positive
  // role/news adjustments from the same 12-hour dataset.
  for (const player of [...(suggestedWatchList || []), ...(watchListIntelligence || [])]) {
    if (Number(player.zooValueScore || player.priorityScore || 0) < 75) continue;
    if (!(player.components?.roleOpportunityAdjustment > 0 && player.components?.liveNews >= 15)) continue;

    alerts.push({
      player: player.name,
      position: player.position || "",
      nflTeam: player.nflTeam || "",
      reason: (player.reasons || []).filter(reason => /role|opportun|news|starter|snap/i.test(reason)).slice(0, 2).join(" · "),
      event: "OPPORTUNITY",
      source: "Zoo GM",
      publishedAt: "",
      link: "",
      recommendation: player.recommendation || "REVIEW FOR ZOO",
      impactScore: Number(player.zooValueScore || player.priorityScore || 0)
    });
  }

  const seen = new Set();
  return alerts
    .sort((a, b) => Number(b.impactScore || 0) - Number(a.impactScore || 0) ||
      new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime())
    .filter(item => {
      const key = normalize(item.player);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5);
}

function buildExpendability(espnData = {}, posts = [], watchListIntelligence = [], playerCatalog = []) {
  const roster = getZooRoster(espnData);
  const counts = countRosterPositions(roster);
  const scored = roster.filter(player => player?.name &&
    String(player.rosterStatus || player.lineupSlot || "").toUpperCase() !== "IR")
    .map(player => ({ player, value: universalPlayerScore(player, posts).score,
      position: canonicalPosition(player.position) }));
  const available = buildBestAvailableOptions(espnData, posts, counts, 150, watchListIntelligence)
    .filter(player => player.ownershipStatus !== "ZOO");
  const usedAdds = new Set();
  const hasKicker = scored.some(item => item.position === "K");
  const rosterNames = new Set(roster.map(p => normalize(p.name)));
  const results = scored.map(({player, value, position}) => {
    const samePosition = scored.filter(item => item.position === position);
    const preferred = getPreferredCount(position);
    const surplus = Math.max(0, samePosition.length - preferred);
    const betterTeammates = samePosition.filter(item => item.value > value).length;
    const starter = !/BENCH|^BE$/.test(String(player.rosterStatus || player.lineupSlot || "").toUpperCase());
    const currentAvailability = currentNewsAvailability(player, posts);
    // Value is the primary factor. Positional duplication is only a tie-breaker.
    let score = (100 - value) * 0.78 + (surplus ? 8 : 0) +
      (surplus && betterTeammates ? 9 : 0) + (starter ? -5 : 0);
    if (isNegativeAvailabilityStatus(currentAvailability.status)) score += 5;
    if (position === "K" && samePosition.length === 1) score -= 24;

    // ADDITIVE market evidence for Roster Decisions ONLY. Do not replace or
    // reweight the existing season score, weekly score, or other measurements.
    // Missing ESPN percentages remain neutral instead of counting as zero.
    const rosterPctRaw = Number(player.percentOwned);
    const startPctRaw = Number(player.percentStarted);
    const rosterPct = player.percentOwned != null && Number.isFinite(rosterPctRaw)
      ? clamp(rosterPctRaw) : null;
    const startPct = player.percentStarted != null && Number.isFinite(startPctRaw)
      ? clamp(startPctRaw) : null;
    const isInjured = isNegativeAvailabilityStatus(currentAvailability.status);
    // A widely rostered player gets up to 12 points of drop protection;
    // high start usage gives up to 6 more. Injury reduces start-% influence,
    // since managers may bench a valuable player temporarily.
    const rosterProtection = rosterPct == null ? 0 : (rosterPct / 100) * 12;
    const startProtection = startPct == null ? 0 : (startPct / 100) * (isInjured ? 2 : 6);
    score -= rosterProtection + startProtection;
    // ADDITIVE injury/market retention guard: high ESPN ownership signals
    // long-term value even when current injury depresses the start percentage.
    // This is only a roster-decision adjustment; core scores stay untouched.
    const injuredMarketProtection = isInjured && rosterPct != null && rosterPct >= 80
      ? ((rosterPct - 80) / 20) * 16 + 7 : 0;
    score -= injuredMarketProtection;
    score = clamp(Math.round(score));
    const reasons = [`Season player value: ${Math.round(value)}/100`];
    if (rosterPct != null) reasons.push(`ESPN rostered: ${rosterPct.toFixed(1)}% (retention protection)`);
    if (startPct != null) reasons.push(`ESPN started: ${startPct.toFixed(1)}%${isInjured ? ' (injury-adjusted)' : ''}`);
    if (injuredMarketProtection > 0) reasons.push('High roster ownership protects long-term value during injury');
    if (surplus && betterTeammates) reasons.push(`A higher-rated ${position} is already on Zoo's roster`);
    else if (surplus) reasons.push(`${position} depth exceeds the preferred count, but value still controls`);
    if (isNegativeAvailabilityStatus(currentAvailability.status)) reasons.push(`Availability: ${currentAvailability.status}`);
    if (!surplus) reasons.push('Compare this roster spot against available waiver value');
    return { playerId: player.playerId || null, name: player.name, position,
      nflTeam: player.nflTeam || '', lineupStatus: player.rosterStatus || player.lineupSlot || '',
      injuryStatus: currentAvailability.status, currentAvailabilityStatus: currentAvailability.status || '',
      expendabilityScore: score, seasonPlayerValue: Math.round(value),
      percentOwned: rosterPct, percentStarted: startPct,
      marketRetentionProtection: Math.round((rosterProtection + startProtection + injuredMarketProtection) * 10) / 10,
      currentPositionCount: samePosition.length, preferredPositionCount: preferred,
      surplusAtPosition: surplus, reasons, bestAvailableReplacement: null };
  }).sort((a,b) => b.expendabilityScore - a.expendabilityScore || a.seasonPlayerValue - b.seasonPlayerValue);

  // Evaluate each proposed move against the roster after earlier recommendations.
  // Avoid duplicate adds, redundant kickers and QB3 when Zoo has two QBs.
  const projectedCounts = { ...counts };
  const top3 = results.slice(0, 3).map((drop, index) => {
    const dropPos = canonicalPosition(drop.position);
    const afterDrop = { ...projectedCounts,
      [dropPos]: Math.max(0, Number(projectedCounts[dropPos] || 0) - 1) };
    const options = available.filter(p => {
      const pos = canonicalPosition(p.position);
      if (!pos || usedAdds.has(normalize(p.name)) || rosterNames.has(normalize(p.name))) return false;
      if (pos === 'K' && Number(afterDrop.K || 0) >= 1) return false;
      if (pos === 'QB' && Number(afterDrop.QB || 0) >= 2) return false;
      if (pos === 'TE' && Number(afterDrop.TE || 0) >= 2) return false;
      return true;
    });
    // Fill an uncovered starting slot first; otherwise seek strongest season value.
    const needsKicker = Number(afterDrop.K || 0) === 0;
    const add = (needsKicker
      ? options.filter(p => canonicalPosition(p.position) === 'K')
      : options).sort((a,b) => Number(b.zooValueScore || 0) - Number(a.zooValueScore || 0))[0] || null;
    if (add) {
      usedAdds.add(normalize(add.name));
      const addPos = canonicalPosition(add.position);
      projectedCounts[dropPos] = afterDrop[dropPos];
      projectedCounts[addPos] = Number(afterDrop[addPos] || 0) + 1;
    }
    const gain = add ? Math.round(Number(add.zooValueScore || 0) - drop.seasonPlayerValue) : null;
    return { ...drop, rank: index + 1,
      bestAvailableReplacement: add ? {
        playerId: add.playerId || null, name: add.name, position: add.position,
        nflTeam: add.nflTeam || '', acquisitionScore: add.zooValueScore,
        zooValueScore: add.zooValueScore, onWatchList: Boolean(add.onWatchList)
      } : null,
      projectedValueGain: gain,
      reasons: [...drop.reasons, ...(add ? [needsKicker && canonicalPosition(add.position) === 'K'
        ? 'Fills Zoo’s empty starting kicker position'
        : gain >= 8 ? `Available player rates ${gain} points higher` : 'Review before making a move; upgrade is not established'] : [])]
    };
  });
  return { top3, all: results, rosterCounts: counts,
    preferredRosterCounts: LFL_CONFIG.preferredRosterCounts, bestAvailableOverall: available.slice(0, 20) };
}

function buildSituationChanges(espnData = {}, posts = []) {
  const roster = getZooRoster(espnData);
  const pool = roster.filter(player => player?.name);
  const own = new Set(pool.map(p => normalize(p.name)));
  const candidates = new Map();
  const cutoff = Date.now() - 12 * 3600000;
  function add(player, direction, reason, post, impact, ongoing = false) {
    const key = normalize(player.name);
    const item = { player: player.name, position: canonicalPosition(player.position),
      context: "ZOO", direction, reason,
      headline: post?.headline || post?.title || (ongoing ? "Current role / availability" : ""),
      publishedAt: post?.publishedAt || "", link: post?.link || "", impactScore: impact,
      ongoing };
    const existing = candidates.get(key);
    if (!existing || item.impactScore > existing.impactScore) candidates.set(key, item);
  }
  for (const player of pool) {
    const ctx = playerDecisionContext(player);
    for (const change of ctx.changes || []) {
      if (!change.strongLoss && !own.has(normalize(player.name))) continue;
      // Ongoing status, not an old re-published article. Keep old news links
      // out of the 12-hour display. Its continuing effect is visible as a role change.
      const recent = decisionTime(change.post) >= cutoff ? change.post : null;
      add(player, "IMPROVED", change.note, recent, (own.has(normalize(player.name)) ? 75 : 45) + ctx.weeklyOpportunity, !recent);
    }
  }
  for (const post of posts) {
    if (decisionTime(post) < cutoff) continue;
    const searchable = " " + normalize([post.headline, post.title, post.text, post.newsBody].filter(Boolean).join(" ")) + " ";
    for (const player of pool) {
      if (!normalizedTextContainsPlayer(searchable, player.name)) continue;
      const signal = directDecisionSignal(post, player.name);
      const negative = isNegativeAvailabilityStatus(signal.status) || signal.injury || signal.role < 0;
      const positive = isPositiveAvailabilityStatus(signal.status) || signal.role > 0;
      if (negative === positive) continue;
      // Older adverse evidence cannot override an explicitly newer recovery.
      const ctx = playerDecisionContext(player);
      if (negative && ctx.availability.status === "ACTIVE" && ["OUT","IR/PUP"].includes(signal.status)) continue;
      add(player, negative ? "WORSENED" : "IMPROVED", post.headline || post.title || post.text || "",
        post, (own.has(normalize(player.name)) ? 90 : 55) + (negative ? 15 : 5));
    }
  }
  return [...candidates.values()].sort((a,b) => b.impactScore - a.impactScore).slice(0,8);
}

function getActionTier({
  fantasyRelevance,
  zooRelevance,
  watchRelevance,
  availableRelevance,
  opponentRelevance,
  urgentKeywords = [],
  zooPlayers = [],
  watchPlayers = [],
  availablePlayers = [],
  opponentPlayers = [],
  lflOwnedPlayers = [],
  eventTypes = []
}) {
  const maxScore =
    Math.max(
      fantasyRelevance,
      zooRelevance,
      watchRelevance,
      availableRelevance,
      opponentRelevance
    );

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  const criticalEvent =
    eventTypes.some(
      type =>
        [
          "INACTIVE",
          "INJURY",
          "PRACTICE",
          "TRANSACTION"
        ].includes(
          type
        )
    );

  const hasUrgentSignal =
    urgentKeywords.length >
    0;

  const directImpact =
    zooPlayers.length > 0 ||
    watchPlayers.length > 0 ||
    opponentPlayers.length > 0 ||
    (actionable && lflOwnedPlayers.length > 0);

  if (
    criticalEvent &&
    hasUrgentSignal &&
    (
      zooPlayers.length > 0 ||
      availablePlayers.length >
        0 ||
      watchPlayers.length > 0
    ) &&
    maxScore >= 78
  ) {
    return "ACT NOW";
  }

  if (
    directImpact ||
    (
      actionable &&
      availableRelevance >=
        60
    ) ||
    maxScore >= 75
  ) {
    if (actionable && lflOwnedPlayers.length > 0 && maxScore < 55 &&
        !zooPlayers.length && !watchPlayers.length && !opponentPlayers.length) {
      return "FYI";
    }
    return "MONITOR";
  }

  if (
    fantasyRelevance >= 48 ||
    (
      actionable &&
      availableRelevance >=
        55
    )
  ) {
    return "FYI";
  }

  return "NOISE";
}

function getPrimaryCategory({
  actionTier,
  zooPlayers = [],
  watchPlayers = [],
  availablePlayers = [],
  opponentPlayers = [],
  lflOwnedPlayers = [],
  fantasyRelevance = 0,
  primaryEvent =
    "GENERAL_NEWS"
}) {
  if (
    actionTier === "NOISE"
  ) {
    return "NOISE";
  }

  if (
    zooPlayers.length > 0
  ) {
    return "ZOO IMPACT";
  }

  if (
    availablePlayers.length >
      0 &&
    watchPlayers.length > 0
  ) {
    return "WATCH LIST";
  }

  if (
    availablePlayers.length >
      0 &&
    ACTIONABLE_EVENTS.has(
      primaryEvent
    )
  ) {
    return "AVAILABLE OPPORTUNITY";
  }

  if (
    watchPlayers.length > 0
  ) {
    return "WATCH LIST";
  }

  if (
    opponentPlayers.length > 0
  ) {
    return "OPPONENT";
  }

  if (
    lflOwnedPlayers.length > 0
  ) {
    return "LFL NEWS";
  }

  if (
    primaryEvent ===
      "PERFORMANCE_ANALYSIS" ||
    fantasyRelevance >= 60
  ) {
    return "FANTASY TREND";
  }

  return "AROUND THE NFL";
}

function getRecommendation({
  actionTier,
  zooPlayers = [],
  watchPlayers = [],
  availablePlayers = [],
  opponentPlayers = [],
  lflOwnedPlayers = [],
  urgentKeywords = [],
  eventTypes = []
}) {
  const urgent =
    urgentKeywords.length >
    0;

  const actionable =
    hasActionableEvent(
      eventTypes
    );

  if (
    actionTier ===
      "ACT NOW" &&
    zooPlayers.length &&
    urgent
  ) {
    return "CHECK ZOO LINEUP";
  }

  if (
    actionTier ===
      "ACT NOW" &&
    availablePlayers.length &&
    actionable
  ) {
    return "REVIEW WAIVERS";
  }

  if (
    availablePlayers.length &&
    watchPlayers.length &&
    actionable
  ) {
    return "MONITOR FOR ADD";
  }

  if (
    availablePlayers.length &&
    actionable
  ) {
    return "REVIEW AVAILABLE PLAYER";
  }

  if (
    zooPlayers.length
  ) {
    return "MONITOR ZOO PLAYER";
  }

  if (
    opponentPlayers.length
  ) {
    return "MONITOR OPPONENT";
  }

  if (
    watchPlayers.length
  ) {
    return "MONITOR WATCH LIST";
  }

  if (
    lflOwnedPlayers.length &&
    actionable
  ) {
    return "MONITOR LFL PLAYER";
  }

  return "HOLD";
}

function getPriorityScore(
  post
) {
  const i =
    post.intelligence ||
    {};

  const tierWeight =
    {
      "ACT NOW": 400,
      "MONITOR": 300,
      "FYI": 200,
      "NOISE": 100
    }[
      i.actionTier
    ] || 0;

  const maxScore =
    Math.max(
      Number(
        i.fantasyRelevance ||
        0
      ),
      Number(
        i.zooRelevance ||
        0
      ),
      Number(
        i.watchRelevance ||
        0
      ),
      Number(
        i.availableRelevance ||
        0
      ),
      Number(
        i.opponentRelevance ||
        0
      )
    );

  const agePenalty =
    Math.min(
      getPostAgeHours(
        post.publishedAt
      ),
      72
    );

  return (
    tierWeight +
    maxScore -
    agePenalty
  );
}

function buildBrief(
  posts = []
) {
  const meaningful =
    posts
      .filter(
        post =>
          post.intelligence
            ?.actionTier !==
          "NOISE"
      )
      .sort(
        (a, b) =>
          getPriorityScore(
            b
          ) -
          getPriorityScore(
            a
          )
      );

  const actNow =
    meaningful.filter(
      post =>
        post.intelligence
          ?.actionTier ===
        "ACT NOW"
    );

  const zoo =
    meaningful.filter(
      post =>
        post.intelligence
          ?.zooImpact
    );

  const available =
    meaningful.filter(
      post =>
        post.intelligence
          ?.availablePlayerImpact
    );

  const watch =
    meaningful.filter(
      post =>
        post.intelligence
          ?.watchListImpact
    );

  const opponent =
    meaningful.filter(
      post =>
        post.intelligence
          ?.opponentImpact
    );

  let recommendation =
    "HOLD";

  if (
    actNow.some(
      post =>
        post.intelligence
          ?.recommendation ===
        "CHECK ZOO LINEUP"
    )
  ) {
    recommendation =
      "CHECK ZOO LINEUP";

  } else if (
    actNow.some(
      post =>
        post.intelligence
          ?.recommendation ===
        "REVIEW WAIVERS"
    )
  ) {
    recommendation =
      "REVIEW WAIVERS";

  } else if (
    available.some(
      post =>
        post.intelligence
          ?.watchListImpact
    )
  ) {
    recommendation =
      "MONITOR WAIVERS";

  } else if (
    zoo.length
  ) {
    recommendation =
      "MONITOR ZOO";
  }

  return {
    recommendation,

    relevantPosts:
      meaningful.length,

    noisePosts:
      posts.length -
      meaningful.length,

    actNowCount:
      actNow.length,

    zooImpactCount:
      zoo.length,

    availableOpportunityCount:
      available.length,

    watchListCount:
      watch.length,

    opponentCount:
      opponent.length,

    topItems:
      meaningful
        .slice(
          0,
          8
        )
        .map(
          post => ({
            author:
              post.author,

            handle:
              post.handle,

            text:
              post.text,

            link:
              post.link,

            publishedAt:
              post.publishedAt,

            actionTier:
              post.intelligence
                .actionTier,

            primaryCategory:
              post.intelligence
                .primaryCategory,

            recommendation:
              post.intelligence
                .recommendation,

            primaryEvent:
              post.intelligence
                .primaryEvent,

            eventTypes:
              post.intelligence
                .eventTypes,

            sourceAuthority:
              post.intelligence
                .sourceAuthority,

            contextImpact:
              post.intelligence
                .contextImpact,

            maxRelevance:
              Math.max(
                post.intelligence
                  .fantasyRelevance,

                post.intelligence
                  .zooRelevance,

                post.intelligence
                  .watchRelevance,

                post.intelligence
                  .availableRelevance,

                post.intelligence
                  .opponentRelevance
              ),

            players:
              post.intelligence
                .impactPlayers ||
              post.intelligence
                .players
          })
        )
  };
}

function getZooUpdateEvent(
  primaryEvent = "GENERAL_NEWS",
  eventTypes = [],
  text = ""
) {
  const n = normalize(text);

  if (primaryEvent === "DEPTH_CHART") {
    if (/(named starter|starter|starting|first team|first-team|qb1|rb1|wr1|te1)/.test(n)) {
      return "START";
    }
    if (/(benched|backup|second team|second-team)/.test(n)) {
      return "ROLE";
    }
  }

  if (primaryEvent === "ROLE_WORKLOAD") return "ROLE";
  if (primaryEvent === "TRANSACTION") return "TRANSACTION";
  if (primaryEvent === "INACTIVE") return "INACTIVE";
  if (primaryEvent === "INJURY") return "INJURY";
  if (primaryEvent === "PRACTICE") return "PRACTICE";
  if (primaryEvent === "PERFORMANCE_ANALYSIS") return "PERFORMANCE";
  if (primaryEvent === "FANTASY_STRATEGY") return "FANTASY";

  if (eventTypes.includes("DEPTH_CHART")) return "ROLE";
  if (eventTypes.includes("ROLE_WORKLOAD")) return "ROLE";
  return "UPDATE";
}

function getZooUpdateRecommendation(post = {}, player = {}) {
  const signal = directDecisionSignal(post, player.name);
  const effective = currentNewsAvailability(player, [post]).status;
  const starter = isZooStarter(player);
  if (["OUT","IR/PUP"].includes(signal.status) && ["OUT","IR/PUP"].includes(effective)) {
    return starter ? "CHANGE LINEUP" : "MONITOR";
  }
  if (["DOUBTFUL","QUESTIONABLE","DNP","LIMITED"].includes(signal.status) || signal.injury) {
    return starter ? "MONITOR LINEUP" : "MONITOR";
  }
  if (signal.role || playerDecisionContext(player).weeklyOpportunity > 0) return "MONITOR ROLE";
  return "HOLD";
}

function buildZooPlayerUpdates(
  posts = [],
  playerCatalog = [],
  windowHours = 12
) {
  const cutoff = Date.now() - (windowHours * 60 * 60 * 1000);
  const zooByName = new Map(
    playerCatalog
      .filter(player => player.ownershipStatus === "ZOO")
      .map(player => [normalize(player.name), player])
  );

  const updates = [];
  const seen = new Set();

  for (const post of posts) {
    const published = new Date(post.publishedAt || 0).getTime();
    if (!Number.isFinite(published) || published < cutoff) continue;

    const i = post.intelligence || {};
    const directNames = Array.isArray(i.directZooPlayers) ? i.directZooPlayers : [];
    if (!directNames.length) continue;

    const combined = `${post.title || ""} ${post.text || ""}`;
    const articleEvent = getZooUpdateEvent(i.primaryEvent, i.eventTypes || [], combined);

    for (const playerName of directNames) {
      const player = zooByName.get(normalize(playerName));
      if (!player) continue;
      const signal = directDecisionSignal(post, player.name);
      const current = currentNewsAvailability(player, posts).status;
      // A teammate's injury cannot become this player's OUT badge.
      const availabilityStatus = ["OUT","IR/PUP"].includes(signal.status) && current !== signal.status
        ? "" : signal.status;
      const event = signal.role ? "ROLE" : signal.injury ? "INJURY" :
        ["INACTIVE","INJURY","PRACTICE"].includes(articleEvent) && !availabilityStatus
          ? (playerDecisionContext(player).weeklyOpportunity > 0 ? "ROLE" : "UPDATE")
          : articleEvent;

      // Keep every direct tweet, suppressing only true duplicate items/stories.
      const storyText = normalize(post.text || post.title || "")
        .replace(/\bhttps?\S+/g, "")
        .slice(0, 220);
      const sourceKey = normalize(post.guid || post.link || "");
      const duplicateKey = sourceKey
        ? `${normalize(player.name)}|${sourceKey}`
        : `${normalize(player.name)}|${event}|${storyText}`;

      if (seen.has(duplicateKey)) continue;
      seen.add(duplicateKey);

      let recommendation = getZooUpdateRecommendation(post, player);
      let whatHappened = post.text || post.title || "Update";

      if (availabilityStatus) {
        if (["FULL", "CLEARED", "EXPECTED TO PLAY"].includes(availabilityStatus)) {
          recommendation = "HOLD";
        } else if (["OUT", "IR/PUP"].includes(availabilityStatus)) {
          recommendation = isZooStarter(player) ? "CHANGE LINEUP" : "MONITOR";
        } else if (["DNP", "LIMITED", "QUESTIONABLE", "GAME-TIME DECISION", "DOUBTFUL"].includes(availabilityStatus)) {
          recommendation = isZooStarter(player) ? "MONITOR LINEUP" : "MONITOR";
        }
      }

      updates.push({
        playerId: player.playerId || "",
        player: player.name,
        position: player.position || "",
        nflTeam: player.nflTeam || "",
        lineupStatus: player.lineupStatus || "",
        event: availabilityStatus || event,
        primaryEvent: event,
        availabilityStatus,
        direct: true,
        recommendation,
        whatHappened,
        source: post.author || post.handle || "Player News",
        author: post.author || post.handle || "Player News",
        publishedAt: post.publishedAt || "",
        link: post.link || "",
        guid: post.guid || "",
        sourceAuthority: i.sourceAuthority || {},
        zooRelevance: Number(i.zooRelevance || 0),
        actionTier: i.actionTier || "FYI"
      });
    }
  }

  return updates.sort(
    (a, b) =>
      new Date(b.publishedAt || 0).getTime() -
      new Date(a.publishedAt || 0).getTime()
  );
}

function buildPostIntelligence(
  post,
  playerCatalog
) {
  const combinedText =
    `${post.title} ${post.text}`;

  const anchoredPlayers = catalogPlayersForNames(playerCatalog, post.playerNames || []);
  const playerMatches = anchoredPlayers.length
    ? anchoredPlayers
    : findMatchingLeaguePlayers(combinedText, playerCatalog);

  const eventTypes =
    detectEventTypes(
      combinedText
    );

  const primaryEvent =
    getPrimaryEvent(
      eventTypes
    );

  const sourceAuthority =
    getSourceAuthority(
      post.handle,
      post.author
    );

  const contextImpact = post.sourceType === "EXPERT_RANKING"
    ? []
    : buildContextImpact(
        combinedText,
        playerMatches,
        playerCatalog,
        eventTypes
      );

  const fantasyKeywords =
    findKeywords(
      combinedText,
      FANTASY_KEYWORDS
    );

  const urgentKeywords =
    findKeywords(
      combinedText,
      URGENT_KEYWORDS
    );

  const fantasyRelevance =
    scoreFantasyRelevance(
      combinedText,
      playerMatches,
      eventTypes,
      sourceAuthority
    );

  const zooRelevance =
    scoreZooRelevance(
      combinedText,
      playerMatches,
      contextImpact,
      eventTypes,
      sourceAuthority
    );

  const watchRelevance =
    scoreWatchRelevance(
      combinedText,
      playerMatches,
      contextImpact,
      eventTypes,
      sourceAuthority
    );

  const availableRelevance =
    scoreAvailableRelevance(
      combinedText,
      playerMatches,
      eventTypes,
      sourceAuthority
    );

  const opponentRelevance =
    scoreOpponentRelevance(
      combinedText,
      playerMatches,
      contextImpact,
      eventTypes,
      sourceAuthority
    );

  const uniqueNames =
    (
      items = []
    ) => [
      ...new Set(
        items.filter(
          Boolean
        )
      )
    ];

  const directZooPlayers =
    playerMatches
      .filter(
        player =>
          player.ownershipStatus ===
          "ZOO"
      )
      .map(
        player =>
          player.name
      );

  const contextZooPlayers =
    contextImpact
      .filter(
        player =>
          player.ownershipStatus ===
          "ZOO"
      )
      .map(
        player =>
          player.name
      );

  const zooPlayers =
    uniqueNames(
      [
        ...directZooPlayers,
        ...contextZooPlayers
      ]
    );

  const directWatchPlayers =
    playerMatches
      .filter(
        player =>
          player.onWatchList
      )
      .map(
        player =>
          player.name
      );

  const contextWatchPlayers =
    contextImpact
      .filter(
        player =>
          player.onWatchList
      )
      .map(
        player =>
          player.name
      );

  const watchPlayers =
    uniqueNames(
      [
        ...directWatchPlayers,
        ...contextWatchPlayers
      ]
    );

  const availablePlayers =
    playerMatches
      .filter(
        player =>
          player.ownershipStatus ===
          "AVAILABLE"
      )
      .map(
        player =>
          player.name
      );

  const lflOwnedPlayers =
    playerMatches
      .filter(
        player =>
          player.ownershipStatus ===
          "LFL OWNED"
      )
      .map(
        player => ({
          name:
            player.name,

          lflTeam:
            player.lflTeam
        })
      );

  const directOpponentPlayers =
    playerMatches
      .filter(
        player =>
          player.opponentThisWeek
      )
      .map(
        player =>
          player.name
      );

  const contextOpponentPlayers =
    contextImpact
      .filter(
        player =>
          player.opponentThisWeek
      )
      .map(
        player =>
          player.name
      );

  const opponentPlayers =
    uniqueNames(
      [
        ...directOpponentPlayers,
        ...contextOpponentPlayers
      ]
    );

  const actionableAvailablePlayers =
    hasActionableEvent(
      eventTypes
    ) &&
    availableRelevance >= 55
      ? availablePlayers
      : [];

  const actionTier =
    getActionTier({
      fantasyRelevance,
      zooRelevance,
      watchRelevance,
      availableRelevance,
      opponentRelevance,
      urgentKeywords,
      zooPlayers,
      watchPlayers,

      availablePlayers:
        actionableAvailablePlayers,

      opponentPlayers,
      lflOwnedPlayers,
      eventTypes
    });

  const primaryCategory =
    getPrimaryCategory({
      actionTier,
      zooPlayers,
      watchPlayers,

      availablePlayers:
        actionableAvailablePlayers,

      opponentPlayers,
      lflOwnedPlayers,
      fantasyRelevance,
      primaryEvent
    });

  let recommendation =
    getRecommendation({
      actionTier,
      zooPlayers,
      watchPlayers,

      availablePlayers:
        actionableAvailablePlayers,

      opponentPlayers,
      lflOwnedPlayers,
      urgentKeywords,
      eventTypes
    });

  if (recommendation === "CHECK ZOO LINEUP" &&
      !playerMatches.some(player => player.ownershipStatus === "ZOO" &&
        (isNegativeAvailabilityStatus(directDecisionSignal(post, player.name).status) ||
         directDecisionSignal(post, player.name).injury))) {
    recommendation = "MONITOR ZOO PLAYER / ROLE";
  }

  const serializePlayer =
    (
      player,
      indirect = false
    ) => ({
      name:
        player.name,

      position:
        player.position,

      nflTeam:
        player.nflTeam,

      classification:
        player.classification,

      ownershipStatus:
        player.ownershipStatus,

      lflTeam:
        player.lflTeam,

      lineupStatus:
        player.lineupStatus,

      opponentThisWeek:
        player.opponentThisWeek,

      onWatchList:
        player.onWatchList,

      watchPriority:
        player.watchPriority,

      indirect,

      contextReason:
        player.contextReason ||
        ""
    });

  const directSerialized =
    playerMatches.map(
      player =>
        serializePlayer(
          player,
          false
        )
    );

  const contextSerialized =
    contextImpact.map(
      player =>
        serializePlayer(
          player,
          true
        )
    );

  return {
    ...post,

    intelligence: {
      players:
        directSerialized,

      contextImpact:
        contextSerialized,

      impactPlayers: [
        ...directSerialized,
        ...contextSerialized
      ],

      directZooPlayers,
      contextZooPlayers,
      zooPlayers,
      watchPlayers,
      availablePlayers,
      actionableAvailablePlayers,
      lflOwnedPlayers,
      opponentPlayers,

      fantasyKeywords,
      urgentKeywords,
      eventTypes,
      primaryEvent,
      sourceAuthority,

      fantasyRelevance,
      zooRelevance,
      watchRelevance,
      availableRelevance,
      opponentRelevance,

      actionTier,
      primaryCategory,
      recommendation,

      ageHours:
        Math.round(
          getPostAgeHours(
            post.publishedAt
          ) *
          10
        ) /
        10,

      alertLevel:
        getAlertLevel(
          fantasyRelevance,
          zooRelevance,
          watchRelevance,
          availableRelevance,
          opponentRelevance
        ),

      directZooImpact:
        directZooPlayers.length >
        0,

      indirectZooImpact:
        contextZooPlayers.length >
        0,

      zooImpact:
        zooPlayers.length >
        0,

      watchListImpact:
        watchPlayers.length >
        0,

      availablePlayerImpact:
        actionableAvailablePlayers.length >
        0,

      opponentImpact:
        opponentPlayers.length >
        0,

      hasActionableEvent:
        hasActionableEvent(
          eventTypes
        )
    }
  };
}

// -----------------------------------------------------------------------------
// NON-X SOURCE INGESTION
// -----------------------------------------------------------------------------
function decodeHtmlEntities(text = "") {
  return decodeXml(
    String(text)
      .replace(/&nbsp;/gi, " ")
      .replace(/&#8217;/g, "'")
      .replace(/&#8211;/g, "-")
      .replace(/&#8212;/g, "-")
      .replace(/&hellip;/gi, "...")
  );
}

function cleanSourceText(text = "") {
  return decodeHtmlEntities(
    String(text)
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function extractHtmlBlocks(html = "") {
  const blocks = [];
  const seen = new Set();

  const add = raw => {
    const text = cleanSourceText(raw);
    const key = normalize(text);
    if (text.length < 18 || key.length < 18 || seen.has(key)) return;
    seen.add(key);
    blocks.push(text);
  };

  for (const match of String(html).matchAll(
    /<(h1|h2|h3|h4|h5|p|li|blockquote|time)[^>]*>([\s\S]*?)<\/\1>/gi
  )) {
    add(match[2]);
  }

  // Fallback for pages whose useful content is rendered in div-based cards.
  if (blocks.length < 20) {
    const plain = cleanSourceText(html);
    for (const chunk of plain.split(/(?<=[.!?])\s+(?=[A-Z0-9])/)) {
      add(chunk);
    }
  }

  return blocks.slice(0, 1600);
}

function extractPagePublishedAt(html = "") {
  const text = String(html || "");

  const jsonDate =
    text.match(/"datePublished"\s*:\s*"([^"]+)"/i) ||
    text.match(/"dateModified"\s*:\s*"([^"]+)"/i);

  if (jsonDate && jsonDate[1]) {
    const time = new Date(jsonDate[1]).getTime();
    if (Number.isFinite(time)) return new Date(time).toISOString();
  }

  const timeTag = text.match(/<time[^>]+datetime=["']([^"']+)["']/i);
  if (timeTag && timeTag[1]) {
    const time = new Date(timeTag[1]).getTime();
    if (Number.isFinite(time)) return new Date(time).toISOString();
  }

  return "";
}

function parseNewsTimestamp(text = "", fallback = "") {
  const raw = String(text || "");

  // Rotoworld frequently publishes relative timestamps such as "2h ago",
  // "35m ago" or "1d ago" instead of a full calendar timestamp. Resolve
  // those first so fresh NBC stories are not discarded by Zoo GM's time filter.
  const relative = raw.match(
    /\b(\d{1,3})\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\s+ago\b/i
  );

  if (relative) {
    const amount = Number(relative[1]);
    const unit = String(relative[2] || "").toLowerCase();
    let multiplier = 0;

    if (unit.startsWith("m")) multiplier = 60 * 1000;
    else if (unit.startsWith("h")) multiplier = 60 * 60 * 1000;
    else if (unit.startsWith("d")) multiplier = 24 * 60 * 60 * 1000;

    if (Number.isFinite(amount) && multiplier > 0) {
      return new Date(Date.now() - (amount * multiplier)).toISOString();
    }
  }

  const match = raw.match(
    /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\s+([A-Z][a-z]{2})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,\s*(\d{4}))?\s+(\d{1,2}):(\d{2})\s*(am|pm)\s*(EDT|EST|CDT|CST|MDT|MST|PDT|PST)?\b/i
  );

  if (!match) return fallback || "";

  const monthMap = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11
  };

  const month = monthMap[
    match[1].charAt(0).toUpperCase() +
    match[1].slice(1, 3).toLowerCase()
  ];

  if (month == null) return fallback || "";

  const year = Number(match[3] || 2026);
  let hour = Number(match[4]);
  const minute = Number(match[5]);
  const ampm = String(match[6]).toLowerCase();

  if (ampm === "pm" && hour !== 12) hour += 12;
  if (ampm === "am" && hour === 12) hour = 0;

  const zone = String(match[7] || "EDT").toUpperCase();
  const offsets = {
    EDT: "-04:00", EST: "-05:00",
    CDT: "-05:00", CST: "-06:00",
    MDT: "-06:00", MST: "-07:00",
    PDT: "-07:00", PST: "-08:00"
  };

  const mm = String(month + 1).padStart(2, "0");
  const dd = String(Number(match[2])).padStart(2, "0");
  const hh = String(hour).padStart(2, "0");
  const min = String(minute).padStart(2, "0");

  const iso = `${year}-${mm}-${dd}T${hh}:${min}:00${offsets[zone] || "-04:00"}`;
  const time = new Date(iso).getTime();

  return Number.isFinite(time)
    ? new Date(time).toISOString()
    : (fallback || "");
}

function sourceFocusCatalog(playerCatalog = []) {
  // Runtime news matching covers every player who can materially affect Zoo:
  // Zoo, Watch List, weekly opponent, the expert-ranked news universe, and
  // the strongest available free agents. Ranked-news limits are applied after
  // the weekly expert consensus is built: Top 50 RB/WR/LB + Top 15 QB/TE.
  const protectedPlayers = playerCatalog.filter(player =>
    player.ownershipStatus === "ZOO" ||
    player.onWatchList ||
    player.opponentThisWeek ||
    player.newsRanked
  );

  const available = playerCatalog
    .filter(player => player.ownershipStatus === "AVAILABLE" && isActiveNflPlayer(player))
    .sort((a, b) =>
      playerMarketQuality(b) - playerMarketQuality(a)
    )
    .slice(0, 75);

  const merged = new Map();

  for (const player of [...protectedPlayers, ...available]) {
    const key = player.playerId
      ? `id:${player.playerId}`
      : `name:${normalize(player.name)}`;

    if (!merged.has(key)) merged.set(key, player);
  }

  return [...merged.values()];
}

function buildSourceContext(blocks = [], index = 0) {
  const parts = [];
  const start = Math.max(0, index - 1);
  const end = Math.min(blocks.length - 1, index + 1);

  for (let i = start; i <= end; i += 1) {
    if (blocks[i]) parts.push(blocks[i]);
  }

  return parts.join(" ").slice(0, 1200);
}

function extractFantasyProsStories(html = "") {
  const plain = cleanSourceText(String(html || "").slice(0, 450000));
  const marker = /(?:More News\s+)?([A-Z][A-Za-z0-9.'’\- ]{2,55})\s+([^]{0,110}?)\s+(Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+([A-Z][a-z]{2})\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{1,2}:\d{2}(?:am|pm))\s+(EDT|EST|CDT|CST|MDT|MST|PDT|PST)\s+By\s+/g;
  const matches = [...plain.matchAll(marker)].slice(0, 45);
  const stories = [];

  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    const next = matches[i + 1];
    const start = current.index || 0;
    const end = next?.index || Math.min(plain.length, start + 1400);
    const text = plain.slice(start, Math.min(end, start + 1400)).trim();
    if (text.length < 60) continue;
    stories.push(text);
  }

  return stories;
}

function extractNbcStories(html = "") {
  const raw = String(html || "");
  if (!raw) return [];

  const stories = [];
  const seen = new Set();
  const marker = /data-share-url=["']([^"']*\/fantasy\/football\/player-news\/[^"']+)["']/gi;
  const matches = [...raw.matchAll(marker)].slice(0, 100);

  for (let i = 0; i < matches.length; i += 1) {
    const storyUrl = String(matches[i][1] || "").replace(/&amp;/g, "&");
    if (!storyUrl || seen.has(storyUrl)) continue;

    const start = matches[i].index || 0;
    const end = matches[i + 1]?.index || Math.min(raw.length, start + 12000);
    const chunk = raw.slice(start, Math.min(end, start + 12000));

    let text = cleanSourceText(chunk)
      // chunk begins at the data-share-url attribute, which means the opening
      // <button> is outside the slice and normal HTML stripping cannot remove
      // the orphaned attribute. Strip it before headline detection.
      .replace(/^data-share-url=["'][^"']+["']\s*>?\s*/i, "")
      .replace(/Link copied to clipboard!/gi, " ")
      .replace(/\bPlayer Stats\b/gi, " ")
      .replace(/\bPersonalize your Rotoworld feed by favoriting players\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    // The Rotoworld card begins with its headline after the clipboard helper.
    // Stop before the next profile/category/navigation material if it leaked
    // into this bounded article chunk.
    const junkAt = text.search(/\s(?:More [A-Z][A-Za-zÀ-ÖØ-öø-ÿ0-9.'’\- ]{1,70} News|Player Stats|Footer Sections of the Site)\b/i);
    if (junkAt > 0) text = text.slice(0, junkAt).trim();
    if (text.length < 50) continue;

    const dateMatch = chunk.match(/data-date=["']([^"']+)["']/i);
    const publishedAt = dateMatch ? dateMatch[1] : "";

    // Headline is the first complete sentence in the card. This is the safest
    // subject boundary: players mentioned later in analysis are context only.
    const sentenceMatch = text.match(/^(.+?[.!?])(?:\s|$)/);
    const headline = (sentenceMatch ? sentenceMatch[1] : text.slice(0, 260)).trim();
    let remainder = text.slice(headline.length).trim();

    // Rotoworld places "- Author" after the analysis. Capture it and remove
    // category/profile spillover from the displayed analysis.
    let author = "";
    const authorMatch = remainder.match(/\s-\s+([A-Z][A-Za-z.'’\-]+(?:\s+[A-Z][A-Za-z.'’\-]+){1,3})(?:\s+(?:Injury|News|Transaction|Analysis|Rumor|Game Recap|Waivers?|Rankings?))?(?:\s|$)/i);
    if (authorMatch) {
      author = authorMatch[1].trim();
      remainder = remainder.slice(0, authorMatch.index).trim();
    }

    remainder = remainder
      .replace(/\s+(?:Injury|News|Transaction|Analysis|Rumor|Game Recap|Waivers?|Rankings?)\s*$/i, "")
      .trim();

    seen.add(storyUrl);
    stories.push({
      text: [headline, remainder].filter(Boolean).join(" "),
      headline,
      newsBody: remainder,
      author,
      link: storyUrl,
      publishedAt
    });
  }

  return stories.slice(0, 80);
}

function extractItemsFromSource(source = {}, html = "", playerCatalog = [], decisionMode = false) {
  const focusPlayers = decisionMode ? playerCatalog : sourceFocusCatalog(playerCatalog);
  const pagePublishedAt = extractPagePublishedAt(html);
  const items = [];
  const seen = new Set();

  let stories;
  if (source.key === "fantasypros") {
    stories = extractFantasyProsStories(html);
  } else if (source.key === "nbcsports") {
    stories = extractNbcStories(html);
  } else {
    stories = extractHtmlBlocks(String(html || "").slice(0, 350000)).slice(0, 180);
  }

  for (const storyRecord of stories) {
    const story = typeof storyRecord === "string" ? storyRecord : String(storyRecord?.text || "");
    const storyHeadline = typeof storyRecord === "string" ? "" : String(storyRecord?.headline || "");
    const direct = findMatchingLeaguePlayers(story, focusPlayers);
    if (!direct.length) continue;

    // For NBC, the headline determines the subject. Players mentioned only in
    // Rotoworld analysis are context and must not become the card's player.
    let matchedPlayers = direct;
    if (source.key === "nbcsports" && storyHeadline) {
      const headlinePlayers = direct.filter(player =>
        normalize(storyHeadline).includes(normalize(player.name))
      );
      if (headlinePlayers.length) matchedPlayers = [headlinePlayers[0]];
    }

    const playerNames = [...new Set(matchedPlayers.map(player => player.name).filter(Boolean))].slice(0, source.key === "nbcsports" ? 1 : 5);
    if (!playerNames.length) continue;

    let publishedAt;

if (source.type === "PLAYER_NEWS") {
  if (source.key === "nbcsports") {
    publishedAt =
      (typeof storyRecord === "object" && storyRecord?.publishedAt) ||
      parseNewsTimestamp(story, "");
  } else {
    publishedAt =
      parseNewsTimestamp(story, "");
  }
} else {
  publishedAt =
    pagePublishedAt ||
    new Date().toISOString();
}

    const key = `${source.key}|${normalize(playerNames.join("|"))}|${normalize(story).slice(0, 320)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    items.push({
      author: (typeof storyRecord === "object" && storyRecord?.author) || source.label,
      handle: source.key,
      text: story.slice(0, 1400),
      headline: (typeof storyRecord === "object" && storyRecord?.headline) || "",
      newsBody: (typeof storyRecord === "object" && storyRecord?.newsBody) || "",
      title: `${source.label}: ${playerNames.join(", ")}`,
      link: (typeof storyRecord === "object" && storyRecord?.link) || source.url,
      publishedAt,
      guid: key,
      sourceType: source.type,
      sourceKey: source.key,
      sourceLabel: source.label,
      playerNames
    });

    if (items.length >= (decisionMode ? 80 : 25)) break;
  }

  return items;
}

async function fetchSourcePage(source = {}) {
  const cached = RUNTIME_CACHE.sourcePages.get(source.url);
  if (cached && cacheFresh(cached.at, CACHE_TTL.playerNewsMs)) {
    return { ...cached.value, cached: true };
  }

  // NBC has become much more selective about what it returns to obvious
  // server-side scrapers. Make the request look like a normal desktop browser
  // and, for Rotoworld only, fetch both the dedicated Player News page and the
  // Fantasy Football landing page. The landing page is an NBC/Rotoworld source
  // too and gives Zoo GM a second path to current player-news text if the
  // dedicated page returns a shell instead of the rendered feed.
  const browserHeaders = {
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    "Accept":
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
    "Referer": "https://www.nbcsports.com/fantasy/football"
  };

  async function fetchPage(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: source.key === "nbcsports"
          ? browserHeaders
          : {
              "User-Agent": "Mozilla/5.0 (compatible; Zoo-GM/3.1; +https://ma3dtribe.com)",
              "Accept": "text/html,application/xhtml+xml",
              "Accept-Language": "en-US,en;q=0.9",
              "Cache-Control": "no-cache"
            },
        redirect: "follow",
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const html = await response.text();
      if (!html || html.length < 500) {
        throw new Error("empty response");
      }

      return { ok: true, url, html };
    } catch (error) {
      return {
        ok: false,
        url,
        html: "",
        error: error.name === "AbortError" ? "timeout" : (error.message || String(error))
      };
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    const urls = source.key === "nbcsports"
      ? [
          source.url,
          "https://www.nbcsports.com/fantasy/football"
        ]
      : [source.url];

    // Run NBC's two fetches in parallel so the fallback does not make the
    // Netlify function twice as slow.
    const results = await Promise.all(urls.map(fetchPage));
    const successful = results.filter(result => result.ok && result.html);

    if (!successful.length) {
      const detail = results
        .map(result => `${result.url}: ${result.error || "failed"}`)
        .join(" | ");
      throw new Error(`${source.label} request failed: ${detail}`);
    }

    let html;

    if (source.key === "nbcsports") {
      const dedicated = results.find(
        result => result.ok && result.html && result.url === source.url
      );

      // Prefer the dedicated Rotoworld Player News page by itself. Only fall
      // back to the NBC Fantasy Football landing page if the dedicated page
      // actually failed. This keeps separate page markup from contaminating
      // Rotoworld card boundaries and player matching.
      html = dedicated
        ? dedicated.html
        : successful[0].html;
    } else {
      html = successful[0].html;
    }

    // If NBC sent a consent/interstitial shell, strip the most common script
    // noise before the existing Rotoworld parser sees it. We intentionally do
    // not fabricate or substitute non-NBC stories here.
    if (source.key === "nbcsports") {
      html = html
        .replace(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, match => match)
        .replace(/<script(?![^>]*type=["']application\/ld\+json["'])[^>]*>[\s\S]*?<\/script>/gi, " ");
    }

    const value = {
      ok: true,
      source,
      html,
      fetchedUrls: successful.map(result => result.url),
      fetchErrors: results.filter(result => !result.ok).map(result => ({
        url: result.url,
        error: result.error || "failed"
      }))
    };

    RUNTIME_CACHE.sourcePages.set(source.url, { value, at: Date.now() });
    return value;
  } catch (error) {
    return {
      ok: false,
      source,
      error: error.name === "AbortError" ? "timeout" : (error.message || String(error))
    };
  }
}

function zooIsTeamDefenseNews(item = {}) {
  const title = String(item.title || "").trim();

  // Only filter articles explicitly about a team defense.
  // Individual LB, DL, CB and S player news remains eligible.
  const teamDefense =
    /\b(?:D\/ST|DST|team defense|team defenses|defense\/special teams)\b/i;

  const teamDefenseTitle =
    /\b(?:defense|defences|defenses)\b.*\b(?:fantasy|stream|rank|start|sit)\b/i;

  return teamDefense.test(title) ||
    teamDefenseTitle.test(title);
}

async function fetchFantasyProsApiNews() {
  if (!FANTASYPROS_API_KEY) return [];

  if (
    Array.isArray(RUNTIME_CACHE.fantasyProsApi.value) &&
    cacheFresh(RUNTIME_CACHE.fantasyProsApi.at, CACHE_TTL.fantasyProsApiMs)
  ) {
    return RUNTIME_CACHE.fantasyProsApi.value;
  }

  try {
    const data = await fetchJson(
      "https://api.fantasypros.com/v2/json/nfl/news?limit=100",
      "FantasyPros API",
      {
        headers: { "x-api-key": FANTASYPROS_API_KEY },
        timeoutMs: 2800
      }
    );

    const items = (data.items || [])
      .filter(item => !zooIsTeamDefenseNews(item))
      .map(item => ({
      author: "FantasyPros",
      handle: "fantasypros",
      text: cleanSourceText(item.desc || item.description || item.title || ""),
      title: item.title || "FantasyPros Player News",
      link: item.link || "https://www.fantasypros.com/nfl/player-news.php",
      publishedAt: item.created || item.created_formated || "",
      guid: `fantasypros-api-${item.id || normalize(item.title || "")}`,
      sourceType: "PLAYER_NEWS",
      sourceKey: "fantasypros",
      sourceLabel: "FantasyPros Player News"
    }));

    RUNTIME_CACHE.fantasyProsApi = { value: items, at: Date.now() };
    return items;
  } catch (error) {
    console.warn("FantasyPros API unavailable:", error.message);
    return [];
  }
}

function normalizeExpertRankingsPayload(payload = {}) {
  if (!payload || typeof payload !== "object") {
    return {
      week: null,
      experts: []
    };
  }

  const experts = Array.isArray(payload.experts)
    ? payload.experts.filter(expert => expert && expert.name && expert.rankings)
    : [];

  return {
    week: payload.week ?? payload.scoringPeriodId ?? null,
    experts
  };
}

function rankingFocusCatalog(playerCatalog = [], allowedPositions = []) {
  // We only need enough candidates to reliably identify the weekly Top 50/15
  // universe. Restricting the matcher prevents thousands of unnecessary string
  // scans while still leaving a generous buffer around every requested cutoff.
  const allowed = new Set((allowedPositions || []).map(canonicalPosition).filter(Boolean));
  const limits = {
    QB: 80, RB: 160, WR: 160, TE: 80, K: 60,
    LB: 160, DL: 120, CB: 120, S: 120
  };

  const grouped = new Map();
  for (const player of playerCatalog) {
    if (!player || !player.name) continue;
    const position = canonicalPosition(player.position);
    if (!limits[position]) continue;
    if (allowed.size && !allowed.has(position)) continue;
    if (!grouped.has(position)) grouped.set(position, []);
    grouped.get(position).push(player);
  }

  const output = [];
  for (const [position, players] of grouped.entries()) {
    players.sort((a, b) =>
      Number(b.ownershipStatus === "ZOO") - Number(a.ownershipStatus === "ZOO") ||
      playerMarketQuality(b) - playerMarketQuality(a)
    );
    output.push(...players.slice(0, limits[position]));
  }
  return output;
}


// Normalize punctuation differences for ranking name matching only.
function zooRankingName(value = "") {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019\u02bc\u02bb']/g, "")
    .replace(/\./g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchRankedPlayerFromRow(rowText = "", focus = []) {
  const text = ` ${zooRankingName(rowText)} `;
  if (!text.trim()) return null;

  const stripSuffix = value => String(value || "")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const player of focus) {
    const rawName = zooRankingName(player.name || "");
    if (!rawName) continue;

    // Exact catalog name first.
    if (text.includes(` ${rawName} `)) return player;

    // CBS frequently inserts a middle initial (Ka'imi K. Fairbairn) or omits a
    // suffix (Marvin Harrison Jr.). Match first + optional middle token + last.
    const baseName = stripSuffix(rawName);
    const parts = baseName.split(/\s+/).filter(Boolean);
    if (parts.length < 2) continue;

    const first = parts[0];
    const last = parts[parts.length - 1];
    const middle = parts.slice(1, -1).map(escapeRegExp).join('\\s+');
    const between = middle
      ? `\\s+${middle}(?:\\s+[a-z])?\\s+`
      : `(?:\\s+[a-z])?\\s+`;
    const suffix = `(?:\\s+(?:jr|sr|ii|iii|iv|v))?`;
    const pattern = new RegExp(
      `(?:^|\\s)${escapeRegExp(first)}${between}${escapeRegExp(last)}${suffix}(?=\\s|$)`
    );
    if (pattern.test(text)) return player;

    // Final safe fallback: unique first + last sequence with up to two short
    // middle-name/initial tokens. This handles CBS non-breaking-space markup.
    const loose = new RegExp(
      `(?:^|\\s)${escapeRegExp(first)}(?:\\s+[a-z0-9-]{1,18}){0,2}\\s+${escapeRegExp(last)}${suffix}(?=\\s|$)`
    );
    if (loose.test(text)) return player;
  }
  return null;
}

function rankingsFromTableRows(source = {}, html = "", playerCatalog = []) {
  const allowedPositions = (source.positions || []).map(canonicalPosition).filter(Boolean);
  const focus = rankingFocusCatalog(playerCatalog, allowedPositions);
  if (!focus.length) return {};

  const cleanHtml = String(html || "")
    .replace(/\\"/g, '"')
    .replace(/\\</g, "<")
    .replace(/\\>/g, ">")
    .replace(/\\n/g, " ");

  const rows = cleanHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const rankings = {};

  for (const row of rows) {
    const rowText = cleanSourceText(row);
    if (!rowText) continue;

    let rank = null;
    if (source.key === "ffc_rankings") {
      const match = rowText.match(/^(\d{1,3})\.?\s+/);
      if (match) rank = Number(match[1]);
    } else if (source.key === "jamey" || source.key === "heath") {
      const match = row.match(/FantasyRankingsTable-td--rank[^>]*>\s*(\d{1,3})\s*<\/td>/i)
        || row.match(/<td\b[^>]*class=["'][^"']*(?:--rank|rank)[^"']*["'][^>]*>\s*(?:<[^>]+>\s*)*(\d{1,3})/i);
      if (match) rank = Number(match[1]);
    } else if (source.key === "fabiano") {
      const cells = [...row.matchAll(/<td[^>]*>[\s\S]*?<p[^>]*>\s*([^<]+?)\s*<\/p>[\s\S]*?<\/td>/gi)]
        .map(match => cleanSourceText(match[1]));
      if (cells.length && /^\d{1,3}$/.test(cells[0])) rank = Number(cells[0]);
    } else {
      const match = normalize(rowText).match(/(?:^|\s)(\d{1,3})(?=\s)/);
      if (match) rank = Number(match[1]);
    }

    if (!rank || rank > 200) continue;
    let player = null;

    // CBS encodes apostrophes in player names as &#039; (e.g. D&#039;Andre).
    // Decode numeric HTML entities and match the player-name spans directly,
    // rather than searching the entire row, which may include other names.
    if (source.key === "jamey" || source.key === "heath") {
      const decodeCbsName = value => cleanSourceText(String(value || "")
        .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (entity, hex, decimal) => {
          const code = parseInt(hex || decimal, hex ? 16 : 10);
          return code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code) : entity;
        }));
      const firstMatch = row.match(/FantasyRankingsTable-firstName[^>]*>([\s\S]*?)<\/span>/i);
      const lastMatch = row.match(/FantasyRankingsTable-lastName[^>]*>([\s\S]*?)<\/span>/i);
      if (firstMatch && lastMatch) {
        const cbsName = zooRankingName(
          `${decodeCbsName(firstMatch[1])} ${decodeCbsName(lastMatch[1])}`
        );
        const candidates = focus.filter(candidate => {
          const candidateName = zooRankingName(candidate.name);
          if (candidateName === cbsName) return true;
          const parts = candidateName.split(/\s+/);
          return parts.length >= 2 &&
            new RegExp(`^${escapeRegExp(parts[0])}(?:\\s+[a-z])?\\s+${escapeRegExp(parts[parts.length - 1])}$`).test(cbsName);
        });
        player = candidates.find(candidate => candidate.ownershipStatus === "ZOO") || candidates[0] || null;
      }
      if (!player) {
        const playerLink = row.match(/<a\b[^>]*href=["'][^"']*\/players\/[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
        if (playerLink) player = matchRankedPlayerFromRow(decodeCbsName(playerLink[1]), focus);
      }
      if (!player) {
        const decodedRowText = decodeCbsName(row);
        player = matchRankedPlayerFromRow(decodedRowText, focus);
      }
    }

    // Preserve existing matching for all other sources.
    if (!player) {
      player = matchRankedPlayerFromRow(rowText, focus);
    }
    if (!player) continue;
    const position = canonicalPosition(player.position);
    if (allowedPositions.length && !allowedPositions.includes(position)) continue;
    if (!rankings[position]) rankings[position] = [];
    if (!rankings[position][rank - 1]) rankings[position][rank - 1] = player.name;
  }

  return rankings;
}

function rankingsFromEspnPage(source = {}, html = "", playerCatalog = []) {
  const allowedPositions = (source.positions || []).map(canonicalPosition).filter(Boolean);
  const focus = rankingFocusCatalog(playerCatalog, allowedPositions);
  if (!focus.length) return {};

  const rankings = {};
  const re = /<div class="rank">\s*(\d{1,3})[\s\S]{0,1800}?(?=<div class="rank">|$)/gi;
  let match;
  while ((match = re.exec(String(html || ""))) !== null) {
    const rank = Number(match[1]);
    if (!rank || rank > 200) continue;
    const block = match[0];
    const player = matchRankedPlayerFromRow(cleanSourceText(block), focus);
    if (!player) continue;
    const position = canonicalPosition(player.position);
    if (!rankings[position]) rankings[position] = [];
    if (!rankings[position][rank - 1]) rankings[position][rank - 1] = player.name;
  }
  return rankings;
}

function rankingsFromPage(source = {}, html = "", playerCatalog = []) {
  if (source.key === "espn_rankings") {
    return rankingsFromEspnPage(source, html, playerCatalog);
  }
  return rankingsFromTableRows(source, html, playerCatalog);
}

function buildExpertRankingPages(source = {}, week = 1) {
  const currentWeek = Number(week) || 1;

  if (source.cbsExpertSlug) {
    return (source.positions || []).map(position => ({
      url: `https://www.cbssports.com/fantasy/football/rankings/ppr/${position}/${source.cbsExpertSlug}/`,
      positions: [position]
    }));
  }

  if (source.key === "fabiano") {
    const base = `https://www.si.com/fantasy/week-${currentWeek}`;
    return [
      { url: `${base}-quarterback-rankings`, positions: ["QB"] },
      { url: `${base}-running-back-rankings`, positions: ["RB"] },
      { url: `${base}-wide-receiver-rankings`, positions: ["WR"] },
      { url: `${base}-tight-end-rankings`, positions: ["TE"] },
      { url: `${base}-kicker-rankings`, positions: ["K"] }
    ];
  }

  if (source.key === "espn_rankings") {
    const slots = { QB: 0, RB: 2, WR: 4, TE: 6 };
    return Object.entries(slots).map(([position, slotCategoryId]) => ({
      url: `https://fantasy.espn.com/football/tools/fantasyRankings?slotCategoryId=${slotCategoryId}&scoringPeriodId=${currentWeek}&seasonId=2026&rankType=ppr&count=100&rand=${currentWeek}`,
      positions: [position]
    }));
  }

  if (source.key === "ffc_rankings") {
    const slugs = { QB: "qb", RB: "rb", WR: "wr", TE: "te", K: "kicker" };
    return Object.entries(slugs).map(([position, slug]) => ({
      url: `https://fantasyfootballcalculator.com/rankings/ppr/${slug}`,
      positions: [position]
    }));
  }

  if (Array.isArray(source.pages) && source.pages.length) return source.pages;
  return source.url ? [{ url: source.url, positions: source.positions || [] }] : [];
}

function mergePositionRankings(target = {}, incoming = {}) {
  for (const [position, names] of Object.entries(incoming || {})) {
    if (!Array.isArray(names) || !names.some(Boolean)) continue;
    if (!target[position]) target[position] = [];
    names.forEach((name, index) => {
      if (!name || target[position][index]) return;
      target[position][index] = name;
    });
  }
  return target;
}

async function fetchExpertRankingPage(source = {}, page = {}, playerCatalog = []) {
  const timeoutMs = source.key === "espn_rankings" ? 8500 : 6500;
  let lastError = "";
  let htmlLength = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(page.url, {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; Zoo-GM/2.3; +https://ma3dtribe.com)",
          "Accept": "text/html,application/xhtml+xml"
        },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      htmlLength = html.length;
      const rankings = rankingsFromPage(
        { ...source, positions: page.positions || source.positions || [] },
        html, playerCatalog
      );
      const playerCount = Object.values(rankings)
        .reduce((sum, names) => sum + names.filter(Boolean).length, 0);
      if (!playerCount) throw new Error(`no matched players (HTML ${htmlLength} chars)`);
      return { ok: true, url: page.url, positions: page.positions || [], rankings, playerCount, htmlLength };
    } catch (error) {
      lastError = error.name === "AbortError" ? "timeout" : (error.message || String(error));
      // Retry transient timeouts, but do not retry pages with no matching rows.
      if (attempt === 2 || (!/timeout|HTTP 5\d\d/.test(lastError))) break;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    ok: false, url: page.url, positions: page.positions || [],
    rankings: {}, playerCount: 0, htmlLength, error: lastError
  };
}

async function discoverFabianoRankingPages(week = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3200);
  try {
    const response = await fetch("https://www.si.com/fantasy/player-rankings", {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Zoo-GM/2.3; +https://ma3dtribe.com)",
        "Accept": "text/html,application/xhtml+xml",
        "Cache-Control": "no-cache"
      },
      signal: controller.signal
    });
    if (!response.ok) return [];
    const html = await response.text();
    const links = [];
    const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = re.exec(html)) !== null) {
      const href = match[1] || "";
      const text = normalize(cleanSourceText(match[2] || ""));
      if (!href || !text.includes(`week ${Number(week) || 1}`)) continue;
      const position = text.includes("quarterback") ? "QB"
        : text.includes("running back") ? "RB"
        : text.includes("wide receiver") ? "WR"
        : text.includes("tight end") ? "TE"
        : text.includes("kicker") ? "K"
        : "";
      if (!position) continue;
      const url = href.startsWith("http") ? href : `https://www.si.com${href.startsWith("/") ? "" : "/"}${href}`;
      if (!links.some(item => item.positions[0] === position)) {
        links.push({ url, positions: [position] });
      }
    }
    return links;
  } catch (_) {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchExpertRankingSource(source = {}, playerCatalog = [], week = 1) {
  let pages = buildExpertRankingPages(source, week);
  if (source.key === "fabiano") {
    const discovered = await discoverFabianoRankingPages(week);
    if (discovered.length) pages = discovered;
  }
  const pageResults = await Promise.all(
    pages.map(page => fetchExpertRankingPage(source, page, playerCatalog))
  );

  const rankings = {};
  for (const result of pageResults) {
    if (result.ok) mergePositionRankings(rankings, result.rankings);
  }

  const playerCount = Object.values(rankings).reduce((sum, names) => sum + names.filter(Boolean).length, 0);
  const ok = playerCount > 0;

  return {
    ok,
    source,
    expert: ok ? { name: source.name, rankings } : null,
    playerCount,
    partial: pageResults.some(result => !result.ok),
    pageStatus: pageResults.map(result => ({
      url: result.url,
      positions: result.positions,
      ok: result.ok,
      playerCount: result.playerCount,
      htmlLength: result.htmlLength || 0,
      error: result.ok ? "" : result.error
    })),
    error: ok ? "" : "No current weekly ranking pages returned matched players"
  };
}


// -----------------------------------------------------------------------------
// IDP EXPERT CONSENSUS — FantasyPros + 4for4
// Safe, independent layer: failures here never stop the main Zoo GM feed.
// One valid source = use it at full value. Two = equal average. None = no
// expert ranking signal (expertRankingValueScore returns 0 for IDP).
// -----------------------------------------------------------------------------
const IDP_RANK_LIMITS = Object.freeze({ LB: 60, DL: 36, CB: 30, S: 36 });

function idpRankingKey(name = "", position = "") {
  return `${canonicalPosition(position)}|${normalize(name)}`;
}

function balancedJsonAfter(text = "", marker = "") {
  const markerIndex = String(text).indexOf(marker);
  if (markerIndex < 0) return null;

  const arrayStart = String(text).indexOf("[", markerIndex + marker.length);
  const objectStart = String(text).indexOf("{", markerIndex + marker.length);
  let start = arrayStart;
  let opener = "[";
  let closer = "]";

  if (objectStart >= 0 && (arrayStart < 0 || objectStart < arrayStart)) {
    start = objectStart;
    opener = "{";
    closer = "}";
  }
  if (start < 0) return null;

  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === opener) depth += 1;
    if (ch === closer) depth -= 1;
    if (depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch (_) {
        return null;
      }
    }
  }
  return null;
}

function parseFantasyProsIdpRanks(html = "", playerCatalog = []) {
  const data =
    balancedJsonAfter(html, "var ecrData =") ||
    balancedJsonAfter(html, "var ecrData=");

  if (!data) return new Map();

  let records = [];
  if (Array.isArray(data)) {
    records = data;
  } else {
    for (const value of Object.values(data)) {
      if (Array.isArray(value) && value.length > records.length) records = value;
    }
  }

  const catalogByName = new Map();
  for (const player of playerCatalog || []) {
    const position = canonicalPosition(player?.position);
    if (!player?.name || !IDP_RANK_LIMITS[position]) continue;
    const nameKey = normalize(player.name);
    if (!catalogByName.has(nameKey)) catalogByName.set(nameKey, player);
  }

  const candidates = [];
  for (const row of records) {
    if (!row || typeof row !== "object") continue;
    const name = row.player_name || row.playerName || row.name || row.player || "";
    if (!name) continue;

    const player = catalogByName.get(normalize(name));
    if (!player) continue;

    const position = canonicalPosition(player.position);
    if (!IDP_RANK_LIMITS[position]) continue;

    const overallRank = Number(
      row.rank_ecr ?? row.ecr ?? row.rank ?? row.consensus_rank ?? 0
    );
    if (!Number.isFinite(overallRank) || overallRank <= 0) continue;

    candidates.push({ name: player.name, position, overallRank });
  }

  candidates.sort((a, b) => a.overallRank - b.overallRank);
  const counters = { LB: 0, DL: 0, CB: 0, S: 0 };
  const output = new Map();

  for (const row of candidates) {
    counters[row.position] += 1;
    const key = idpRankingKey(row.name, row.position);
    if (!output.has(key)) output.set(key, counters[row.position]);
  }

  return output;
}

function parse4for4IdpRanks(html = "", playerCatalog = []) {
  const output = new Map();
  const rows = String(html).match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const idpPlayers = (playerCatalog || []).filter(player =>
    player?.name && IDP_RANK_LIMITS[canonicalPosition(player.position)]
  );

  const found = [];
  for (const row of rows) {
    const text = stripHtml(row);
    if (!text) continue;
    const normalizedRow = ` ${normalize(text)} `;

    let matched = null;
    for (const player of idpPlayers) {
      const playerName = normalize(player.name);
      if (playerName && normalizedRow.includes(` ${playerName} `)) {
        matched = player;
        break;
      }
    }
    if (!matched) continue;

    const numbers = text.match(/\b\d{1,3}\b/g) || [];
    if (!numbers.length) continue;
    const rank = Number(numbers[0]);
    if (!Number.isFinite(rank) || rank <= 0 || rank > 200) continue;

    found.push({
      name: matched.name,
      position: canonicalPosition(matched.position),
      rank
    });
  }

  found.sort((a, b) => a.rank - b.rank);
  const counters = { LB: 0, DL: 0, CB: 0, S: 0 };

  for (const row of found) {
    counters[row.position] += 1;
    const key = idpRankingKey(row.name, row.position);
    if (!output.has(key)) output.set(key, counters[row.position]);
  }

  return output;
}

async function fetchIdpRankingPage(url = "", label = "") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; Zoo-GM/2.3; +https://ma3dtribe.com)",
        "Accept": "text/html,application/xhtml+xml",
        "Cache-Control": "no-cache"
      },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { ok: true, status: response.status, html: await response.text(), error: "" };
  } catch (error) {
    console.warn(`${label} IDP rankings unavailable:`, error.message);
    return { ok: false, status: 0, html: "", error: error.message };
  } finally {
    clearTimeout(timer);
  }
}

async function loadIdpExpertConsensus(playerCatalog = [], currentWeek = 1) {
  const week = Number(currentWeek) || 1;
  const season = 2026;
  const fantasyProsUrl = "https://www.fantasypros.com/nfl/rankings/idp.php";
  const fourForFourUrl =
    `https://www.4for4.com/fantasy-football-rankings/idp/${season}/week${week}`;

  try {
    const [fpResult, f4Result] = await Promise.all([
      fetchIdpRankingPage(fantasyProsUrl, "FantasyPros"),
      fetchIdpRankingPage(fourForFourUrl, "4for4")
    ]);

    const fpRanks = fpResult.ok
      ? parseFantasyProsIdpRanks(fpResult.html, playerCatalog)
      : new Map();

    const f4Ranks = f4Result.ok
      ? parse4for4IdpRanks(f4Result.html, playerCatalog)
      : new Map();

    const consensus = [];
    for (const player of playerCatalog || []) {
      if (!player?.name) continue;
      const position = canonicalPosition(player.position);
      if (!IDP_RANK_LIMITS[position]) continue;

      const key = idpRankingKey(player.name, position);
      const fpRank = fpRanks.has(key) ? Number(fpRanks.get(key)) : null;
      const f4Rank = f4Ranks.has(key) ? Number(f4Ranks.get(key)) : null;

      const validRanks = [fpRank, f4Rank].filter(value =>
        value !== null &&
        value !== undefined &&
        value !== "" &&
        Number.isFinite(Number(value)) &&
        Number(value) > 0
      );

      if (!validRanks.length) continue;

      const averageRank =
        validRanks.reduce((sum, value) => sum + Number(value), 0) /
        validRanks.length;

      const experts = [];
      if (fpRank !== null && Number.isFinite(fpRank) && fpRank > 0) {
        experts.push({ expert: "FantasyPros IDP", rank: fpRank });
      }
      if (f4Rank !== null && Number.isFinite(f4Rank) && f4Rank > 0) {
        experts.push({ expert: "4for4 IDP", rank: f4Rank });
      }

      consensus.push({
        name: player.name,
        position,
        ranks: validRanks,
        experts,
        averageRank: Math.round(averageRank * 100) / 100,
        adjustedRank: Math.round(averageRank * 100) / 100,
        expertCount: validRanks.length,
        availableExpertCount: validRanks.length,
        confidence: 100,
        playerId: player.playerId || "",
        nflTeam: normalizeNflTeam(player.nflTeam || ""),
        ownershipStatus: player.ownershipStatus || "UNKNOWN",
        lflTeam: player.lflTeam || "",
        onWatchList: Boolean(player.onWatchList),
        opponentThisWeek: Boolean(player.opponentThisWeek)
      });
    }

    const grouped = new Map();
    for (const item of consensus) {
      if (!grouped.has(item.position)) grouped.set(item.position, []);
      grouped.get(item.position).push(item);
    }

    const rankedConsensus = [];
    for (const [position, items] of grouped.entries()) {
      items
        .sort((a, b) =>
          a.averageRank - b.averageRank ||
          b.expertCount - a.expertCount ||
          a.name.localeCompare(b.name)
        )
        .forEach((item, index) => {
          rankedConsensus.push({ ...item, consensusRank: index + 1 });
        });
    }

    return {
      week,
      consensus: rankedConsensus,
      sourceStatus: [
        {
          key: "fantasypros_idp_rankings",
          name: "FantasyPros IDP",
          url: fantasyProsUrl,
          ok: fpResult.ok,
          playerCount: fpRanks.size,
          error: fpResult.ok ? "" : fpResult.error
        },
        {
          key: "fourforfour_idp_rankings",
          name: "4for4 IDP",
          url: fourForFourUrl,
          ok: f4Result.ok,
          playerCount: f4Ranks.size,
          error: f4Result.ok ? "" : f4Result.error
        }
      ]
    };
  } catch (error) {
    console.warn("IDP expert consensus unavailable:", error.message);
    return {
      week,
      consensus: [],
      sourceStatus: [
        {
          key: "idp_rankings",
          name: "FantasyPros + 4for4 IDP",
          url: "",
          ok: false,
          playerCount: 0,
          error: error.message
        }
      ]
    };
  }
}

async function loadExpertRankings(playerCatalog = [], currentWeek = 1) {
  const weekKey = `rankings-ffc-v2-${String(Number(currentWeek) || 1)}`;
  const cached = RUNTIME_CACHE.expertRankings.get(weekKey);
  if (cached && cacheFresh(cached.at, CACHE_TTL.expertRankingsMs)) {
    return { ...cached.value, cached: true };
  }

  if (EXPERT_RANKINGS_URL) {
    try {
      const remote = await fetchJson(
        EXPERT_RANKINGS_URL,
        "Zoo GM expert rankings",
        { timeoutMs: 3000 }
      );

      const normalized = normalizeExpertRankingsPayload(remote);
      if (normalized.experts.length) {
        const value = {
          ...normalized,
          source: "REMOTE JSON",
          expectedExperts: EXPECTED_EXPERTS,
          sourceStatus: []
        };
        RUNTIME_CACHE.expertRankings.set(weekKey, { value, at: Date.now() });
        return value;
      }
    } catch (error) {
      console.warn("Expert rankings JSON unavailable:", error.message);
    }
  }

  const week = Number(currentWeek) || Number(INLINE_WEEKLY_EXPERT_RANKINGS.week) || 1;
  const results = await Promise.all(
    EXPERT_RANKING_SOURCES.map(source =>
      fetchExpertRankingSource(source, playerCatalog, week)
    )
  );

  const experts = results
    .filter(result => result.ok && result.expert)
    .map(result => result.expert);

  if (experts.length) {
    const value = {
      week,
      experts,
      source: "LIVE WEEKLY WEB",
      expectedExperts: EXPECTED_EXPERTS,
      sourceStatus: [
        ...results.map(result => ({
          key: result.source.key,
          name: result.source.name,
          url: result.pageStatus?.[0]?.url || result.source.url || "",
          ok: result.ok,
          partial: Boolean(result.partial),
          playerCount: result.playerCount || 0,
          pageStatus: result.pageStatus || [],
          error: result.ok ? "" : result.error
        }))
      ]
    };
    RUNTIME_CACHE.expertRankings.set(weekKey, { value, at: Date.now() });
    return value;
  }

  const value = {
    ...normalizeExpertRankingsPayload(INLINE_WEEKLY_EXPERT_RANKINGS),
    week,
    source: "INLINE",
    expectedExperts: EXPECTED_EXPERTS,
    sourceStatus: [
      ...results.map(result => ({
        key: result.source.key,
        name: result.source.name,
        url: result.pageStatus?.[0]?.url || result.source.url || "",
        ok: result.ok,
        playerCount: result.playerCount || 0,
        pageStatus: result.pageStatus || [],
        error: result.ok ? "" : result.error
      }))
    ]
  };
  RUNTIME_CACHE.expertRankings.set(weekKey, { value, at: Date.now() });
  return value;
}

function buildExpertRankingConsensus(expertRankings = {}, playerCatalog = []) {
  const minimumCoverage = {
    QB: 8, RB: 20, WR: 20, TE: 8, K: 8,
    LB: 20, DL: 10, CB: 5, S: 10
  };

  const healthyByPosition = new Map();
  for (const expert of expertRankings.experts || []) {
    for (const [rawPosition, names] of Object.entries(expert.rankings || {})) {
      const position = canonicalPosition(rawPosition);
      if (!Array.isArray(names)) continue;
      const captured = names.filter(Boolean).length;
      if (captured < (minimumCoverage[position] || 5)) continue;
      if (!healthyByPosition.has(position)) healthyByPosition.set(position, []);
      healthyByPosition.get(position).push(expert.name);
    }
  }

  const byPlayer = new Map();
  for (const expert of expertRankings.experts || []) {
    for (const [rawPosition, names] of Object.entries(expert.rankings || {})) {
      const position = canonicalPosition(rawPosition);
      if (!Array.isArray(names)) continue;
      const healthyExperts = healthyByPosition.get(position) || [];
      if (!healthyExperts.includes(expert.name)) continue;

      names.forEach((name, index) => {
        if (!name) return;
        const key = `${position}|${normalize(name)}`;
        if (!normalize(name)) return;
        const current = byPlayer.get(key) || {
          name,
          position,
          ranks: [],
          experts: []
        };
        const actualRank = index + 1;
        current.ranks.push(actualRank);
        current.experts.push({ expert: expert.name, rank: actualRank });
        byPlayer.set(key, current);
      });
    }
  }

  const catalogByName = new Map(
    playerCatalog.map(player => [normalize(player.name), player])
  );

  const mapped = [...byPlayer.values()].map(item => {
    const avg = item.ranks.length
      ? item.ranks.reduce((sum, rank) => sum + rank, 0) / item.ranks.length
      : 999;
    const player = catalogByName.get(normalize(item.name)) || {};
    const availableExperts = healthyByPosition.get(item.position) || [];

    return {
      ...item,
      averageRank: Math.round(avg * 100) / 100,
      adjustedRank: Math.round(avg * 100) / 100,
      expertCount: item.ranks.length,
      availableExpertCount: availableExperts.length,
      confidence: availableExperts.length
        ? Math.round((item.ranks.length / availableExperts.length) * 100)
        : 0,
      playerId: player.playerId || "",
      nflTeam: normalizeNflTeam(player.nflTeam || ""),
      ownershipStatus: player.ownershipStatus || "UNKNOWN",
      lflTeam: player.lflTeam || "",
      onWatchList: Boolean(player.onWatchList),
      opponentThisWeek: Boolean(player.opponentThisWeek)
    };
  });

  const grouped = new Map();
  for (const item of mapped) {
    if (!grouped.has(item.position)) grouped.set(item.position, []);
    grouped.get(item.position).push(item);
  }

  const output = [];
  for (const [position, items] of grouped.entries()) {
    items
      .sort((a, b) =>
        (a.averageRank || 999) - (b.averageRank || 999) ||
        (b.expertCount || 0) - (a.expertCount || 0) ||
        a.name.localeCompare(b.name)
      )
      .forEach((item, index) => {
        output.push({ ...item, consensusRank: index + 1 });
      });
  }

  return output.sort((a, b) => {
    if (a.position !== b.position) return a.position.localeCompare(b.position);
    return a.consensusRank - b.consensusRank;
  });
}

function attachExpertRankingSignals(espnData = {}, playerCatalog = [], consensus = []) {
  const byKey = new Map();
  const byName = new Map();

  for (const item of consensus || []) {
    const key = `${canonicalPosition(item.position)}|${normalize(item.name)}`;
    byKey.set(key, item);
    if (!byName.has(normalize(item.name))) byName.set(normalize(item.name), item);
  }

  const attach = player => {
    if (!player?.name) return;
    const item = byKey.get(`${canonicalPosition(player.position)}|${normalize(player.name)}`) || byName.get(normalize(player.name));
    if (!item) {
      player.expertRanking = null;
      return;
    }
    player.expertRanking = {
      averageRank: item.averageRank,
      adjustedRank: item.adjustedRank,
      consensusRank: item.consensusRank,
      expertCount: item.expertCount,
      availableExpertCount: item.availableExpertCount,
      confidence: item.confidence,
      experts: item.experts || []
    };
  };

  for (const player of playerCatalog || []) attach(player);
  for (const player of espnData.availablePlayers || []) attach(player);
  for (const player of espnData.watchList || []) attach(player);
  if (espnData.zoo?.roster) for (const player of espnData.zoo.roster) attach(player);
  for (const team of espnData.teams || []) for (const player of team.roster || []) attach(player);
}

const NEWS_RANK_LIMITS = Object.freeze({
  RB: 50,
  WR: 50,
  LB: 50,
  QB: 15,
  TE: 15
});

function applyRankedNewsUniverse(playerCatalog = [], consensus = []) {
  // Reset flags so a warm Netlify invocation never carries stale weekly ranks.
  for (const player of playerCatalog) {
    player.newsRanked = false;
    player.newsConsensusRank = null;
    player.newsConsensusPosition = "";
  }

  const catalogByName = new Map(
    playerCatalog.map(player => [normalize(player.name), player])
  );

  const grouped = new Map();
  for (const item of consensus || []) {
    const position = canonicalPosition(item.position);
    if (!NEWS_RANK_LIMITS[position]) continue;
    if (!grouped.has(position)) grouped.set(position, []);
    grouped.get(position).push(item);
  }

  const rankedPlayers = [];

  for (const [position, limit] of Object.entries(NEWS_RANK_LIMITS)) {
    const items = (grouped.get(position) || [])
      .slice()
      .sort((a, b) =>
        (a.consensusRank || 999) - (b.consensusRank || 999) ||
        (a.adjustedRank || 999) - (b.adjustedRank || 999) ||
        (b.expertCount || 0) - (a.expertCount || 0)
      )
      .slice(0, limit);

    items.forEach((item, index) => {
      const player = catalogByName.get(normalize(item.name));
      if (!player) return;
      player.newsRanked = true;
      player.newsConsensusRank = item.consensusRank || (index + 1);
      player.newsConsensusPosition = position;
      rankedPlayers.push({
        name: player.name,
        playerId: player.playerId || "",
        position,
        consensusRank: item.consensusRank || (index + 1),
        averageRank: item.averageRank,
        adjustedRank: item.adjustedRank,
        expertCount: item.expertCount,
        availableExpertCount: item.availableExpertCount,
        confidence: item.confidence,
        ownershipStatus: player.ownershipStatus || "UNKNOWN",
        lflTeam: player.lflTeam || ""
      });
    });
  }

  return rankedPlayers.sort((a, b) => {
    if (a.position !== b.position) return a.position.localeCompare(b.position);
    return a.consensusRank - b.consensusRank;
  });
}

function filterNewsItemsToUniverse(items = [], playerCatalog = []) {
  const focus = sourceFocusCatalog(playerCatalog);
  const output = [];

  for (const item of items || []) {
    const matches = findMatchingLeaguePlayers(
      `${item.title || ""} ${item.text || ""}`,
      focus
    );
    if (!matches.length) continue;
    output.push({
      ...item,
      playerNames: [...new Set(matches.map(player => player.name).filter(Boolean))].slice(0, 5)
    });
  }
  return output;
}

function buildExpertRankingItems(consensus = [], week = null) {
  const now = new Date().toISOString();
  const decisionRelevant = consensus.filter(item => {
    const limit = NEWS_RANK_LIMITS[item.position] || 0;
    const rankedPriority = limit && Number(item.averageRank || 999) <= limit;
    return rankedPriority || item.ownershipStatus === "ZOO" || item.onWatchList || item.opponentThisWeek;
  });

  return decisionRelevant.slice(0, 220).map(item => ({
    author: "Zoo GM Expert Consensus",
    handle: "expert_consensus",
    text:
      `${item.name} is consensus ${item.position}${item.averageRank} ` +
      `across ${item.expertCount} expert ranking${item.expertCount === 1 ? "" : "s"} ` +
      `for Week ${week || "current"}.`,
    title: `Expert Consensus: ${item.name}`,
    link: "",
    publishedAt: now,
    guid: `expert-${week || "current"}-${normalize(item.position)}-${normalize(item.name)}`,
    sourceType: "EXPERT_RANKING",
    sourceKey: "expert_consensus",
    sourceLabel: "Zoo GM Expert Consensus",
    playerNames: [item.name]
  }));
}

function dedupeSourceItems(items = []) {
  const seen = new Set();
  const output = [];

  for (const item of items) {
    const key =
      normalize(item.guid || "") ||
      `${normalize(item.sourceKey || item.author || "")}|${normalize(item.title || "")}|${normalize(item.text || "").slice(0, 220)}`;

    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(item);
  }

  return output;
}

function buildEspnPlayerDiagnostic(espnData = {}) {
  const targets = new Set(["cedric gray", "justin jefferson"]);
  const matches = [];
  const seen = new Set();

  function add(player, location = "") {
    if (!player || typeof player !== "object") return;
    const name = normalize(player.name || player.fullName || player.displayName || "");
    if (!targets.has(name)) return;

    const key = `${location}|${player.playerId ?? player.id ?? ""}|${name}`;
    if (seen.has(key)) return;
    seen.add(key);

    matches.push({
      location,
      raw: player
    });
  }

  add(espnData?.zoo, "espnData.zoo");

  for (const player of espnData?.zoo?.roster || []) {
    add(player, "espnData.zoo.roster");
  }

  for (const team of espnData?.teams || []) {
    for (const player of team?.roster || []) {
      add(player, `espnData.teams[${team?.teamId ?? "?"}].roster`);
    }
  }

  for (const player of espnData?.availablePlayers || []) {
    add(player, "espnData.availablePlayers");
  }

  for (const player of espnData?.watchList || []) {
    add(player, "espnData.watchList");
  }

  return {
    purpose: "Temporary raw ESPN diagnostic for universal Zoo Player Score design",
    topLevelEspnKeys: Object.keys(espnData || {}).sort(),
    players: matches
  };
}

// ZOO_GM_BYE_PATCH_V3
async function loadZooByeTeams(espnData) {
  const season = Number(espnData.seasonId || 2026);
  const week = Number(
    espnData.matchupPeriodId ||
    espnData.scoringPeriodId ||
    espnData.reportWeek
  );

  if (!Number.isInteger(week) || week < 1 || week > 18)
    return null;

  try {
    const url =
      "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard" +
      "?dates=" + season +
      "&seasontype=2&week=" + week + "&limit=100";

    const response = await fetch(url, {
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;

    const data = await response.json();
    if (Number(data.week?.number) !== week ||
        !Array.isArray(data.week?.teamsOnBye))
      return null;

    return new Set(
      data.week.teamsOnBye.map(t =>
        normalizeNflTeam(t.abbreviation || "")
      )
    );
  } catch {
    return null;
  }
}

function zooPlayerOnBye(player, byeTeams) {
  if (!(byeTeams instanceof Set)) return false;
  const team = normalizeNflTeam(player.nflTeam || "");
  return Boolean(team && byeTeams.has(team));
}

exports.handler = async function () {
  const runStartedAt = Date.now();

  if (
    RUNTIME_CACHE.finalResponse &&
    cacheFresh(RUNTIME_CACHE.finalResponseAt, CACHE_TTL.finalResponseMs)
  ) {
    return {
      ...RUNTIME_CACHE.finalResponse,
      headers: {
        ...(RUNTIME_CACHE.finalResponse.headers || {}),
        "X-Zoo-GM-Cache": "HIT"
      }
    };
  }

  try {
    // Start independent public-source requests immediately so their network
    // time overlaps the ESPN fetch and weekly ranking work.
    const sourceResultsPromise = Promise.all(
      INTELLIGENCE_SOURCES
        .filter(source => source.enabled)
        .map(fetchSourcePage)
    );
    const fantasyProsApiPromise = fetchFantasyProsApiNews();

    const espnData =
      await fetchJson(
        ESPN_ENDPOINT,
        "Zoo GM ESPN",
        { timeoutMs: 6500 }
      );

    if (
      !espnData ||
      !espnData.ok
    ) {
      throw new Error(
        espnData &&
        espnData.error
          ? espnData.error
          : "Zoo GM ESPN data unavailable"
      );
    }

    const availabilityVerification = verifyLflAvailability(espnData);
    espnData.availablePlayers = availabilityVerification.players;
    espnData.availablePlayerCount = availabilityVerification.players.length;
    const watchList =
      Array.isArray(
        espnData.watchList
      )
        ? espnData.watchList.filter(
            player =>
              player &&
              player.name
          )
        : [];

    const playerCatalog =
      buildLeaguePlayerCatalog(
        espnData,
        watchList
      );

    const currentWeek = Number(
      espnData.matchupPeriodId ||
      espnData.scoringPeriodId ||
      espnData.currentMatchupPeriodId ||
      1
    ) || 1;

      const zooByeTeams = await loadZooByeTeams(espnData);
      const zooOnBye = player => zooPlayerOnBye(player, zooByeTeams);

    const expertRankings =
      await loadExpertRankings(
        playerCatalog,
        currentWeek
      );

    const offensiveExpertRankingConsensus =
      buildExpertRankingConsensus(
        expertRankings,
        playerCatalog
      );

    // IDP rankings are intentionally isolated from the offensive expert loader.
    // A FantasyPros/4for4 failure cannot crash or erase the offensive rankings.
    const idpExpertRankings =
      await loadIdpExpertConsensus(
        playerCatalog,
        currentWeek
      );

    const expertRankingConsensus = [
      ...offensiveExpertRankingConsensus.filter(
        item => !["LB", "DL", "CB", "S"].includes(canonicalPosition(item.position))
      ),
      ...(idpExpertRankings.consensus || [])
    ];

    attachExpertRankingSignals(
      espnData,
      playerCatalog,
      expertRankingConsensus
    );

    // Expand live player-news monitoring from Zoo-only relevance to the weekly
    // expert-ranked universe requested for Zoo GM: Top 50 RB/WR/LB and
    // Top 15 QB/TE, regardless of which LFL team currently owns the player.
    const rankedNewsUniverse =
      applyRankedNewsUniverse(
        playerCatalog,
        expertRankingConsensus
      );

    const sourceResults = await sourceResultsPromise;

    const sourceStatus =
      sourceResults.map(result => ({
        key: result.source.key,
        label: result.source.label,
        type: result.source.type,
        url: result.source.url,
        ok: result.ok,
        error: result.ok ? "" : result.error
      }));

    const scrapedItems = [];
    const decisionScrapedItems = [];

    for (const result of sourceResults) {
      if (!result.ok) continue;

      const extracted = extractItemsFromSource(result.source, result.html, playerCatalog);
      scrapedItems.push(...extracted);
      // The decision feed also includes injured teammates who might be absent
      // from the ranked news universe; it cannot change feed counts.
      decisionScrapedItems.push(...extractItemsFromSource(result.source, result.html, playerCatalog, true));
    }

    const allFantasyProsApiItems = await fantasyProsApiPromise;
    const fantasyProsApiItems = filterNewsItemsToUniverse(allFantasyProsApiItems, playerCatalog);
    const decisionHistory = retainDecisionNews(dedupeSourceItems([
      ...allFantasyProsApiItems, ...decisionScrapedItems, ...scrapedItems
    ]));
    buildDecisionContexts(espnData, playerCatalog, decisionHistory, Number(espnData.scoringPeriodId || currentWeek));

    // Keep both FantasyPros paths: the API can omit articles present on the
    // public player-news page. The existing deduper removes overlap.
    const filteredScrapedItems = scrapedItems;

    const newsCutoff = Date.now() - (12 * 60 * 60 * 1000);

    const rawPosts =
      dedupeSourceItems([
        ...fantasyProsApiItems,
        ...filteredScrapedItems
      ]).filter(item => {
        const published = new Date(item.publishedAt || 0).getTime();
        return Number.isFinite(published) && published >= newsCutoff && published <= Date.now() + 5 * 60000;
      });

    const posts =
      rawPosts
        .map(
          post =>
            buildPostIntelligence(
              post,
              playerCatalog
            )
        )
        .sort(
          (
            a,
            b
          ) => {
            const aTime =
              new Date(
                a.publishedAt
              ).getTime() ||
              0;

            const bTime =
              new Date(
                b.publishedAt
              ).getTime() ||
              0;

            return (
              bTime -
              aTime
            );
          }
        );

    const zooPlayerUpdates =
      buildZooPlayerUpdates(
        posts,
        playerCatalog,
        12
      );

    const brief =
      buildBrief(
        posts
      );

    const watchListIntelligence =
      buildWatchListIntelligence(
        watchList,
        playerCatalog,
        espnData,
        posts,
        zooByeTeams
      );

    const suggestedWatchList =
      buildSuggestedWatchList(
        watchList,
        espnData,
        posts,
        8,
        watchListIntelligence,
        zooByeTeams
      );

    // Give every Zoo roster player the exact same universal 0-100 Player Score
    // used everywhere else in Zoo GM. Roster status does not change the score.
    const zooRosterScores = getZooRoster(espnData).map(player => {
      const universal = universalPlayerScore(player, posts);
      const weekly = weeklyAdviceRating(player, posts);
      return {
        playerId: player.playerId || null,
        name: player.name || "",
        position: canonicalPosition(player.position),
        nflTeam: player.nflTeam || "",
        playerScore: universal.score,
        seasonLongRating: universal.score,
        weeklyAdviceRating: zooOnBye(player) ? 0 : weekly.score,
          weeklyStatus: zooOnBye(player) ? "BYE" : weekly.components.status,
        components: universal.components,
        weeklyComponents: weekly.components
      };
    });

    // Weekly ratings are also exposed as a lookup list for Zoo, Watch List and
    // available-player UI cards without changing the existing Season Player Score.
    const weeklyAdviceCandidates = [
      ...getZooRoster(espnData),
      ...(Array.isArray(watchList) ? watchList : []),
      ...(Array.isArray(espnData?.availablePlayers) ? espnData.availablePlayers : [])
    ];
    const weeklyAdviceSeen = new Set();
    const weeklyAdviceScores = weeklyAdviceCandidates
      .filter(player => {
        const key = `${player?.playerId || ""}|${String(player?.name || "").toLowerCase()}|${canonicalPosition(player?.position)}`;
        if (!player?.name || weeklyAdviceSeen.has(key)) return false;
        weeklyAdviceSeen.add(key);
        return true;
      })
      .map(player => {
        const fullPlayer = playerCatalog.find(p => (player.playerId && String(p.playerId) === String(player.playerId)) || normalize(p.name) === normalize(player.name)) || player;
        const weekly = weeklyAdviceRating(fullPlayer, posts);
        return {
          playerId: player.playerId || null,
          name: player.name || "",
          position: canonicalPosition(player.position),
          nflTeam: player.nflTeam || "",
          weeklyAdviceRating: zooOnBye(fullPlayer) ? 0 : weekly.score,
          weeklyStatus: zooOnBye(fullPlayer) ? "BYE" : weekly.components.status,
          components: weekly.components
        };
      });

    const expendability =
      buildExpendability(
        espnData,
        posts,
        watchListIntelligence,
        playerCatalog
      );

    const lineupAlerts =
      buildStartingLineupAlerts(
          espnData,
          posts,
          zooByeTeams
        );

    const replacementRecommendations =
      buildReplacementRecommendations(
        espnData,
        posts,
        watchListIntelligence,
          lineupAlerts,
          zooByeTeams
        );

    const addDropDecisions =
      buildAddDropDecisions(
        espnData,
        posts,
        watchListIntelligence,
        expendability
      );

    const opponentIntelligence =
      buildOpponentIntelligence(
        posts,
        12
      );

    const opportunityAlerts =
      buildOpportunityAlerts(
        espnData,
        posts,
        suggestedWatchList,
        watchListIntelligence
      );

    const leagueIntelligence = {
      leagueSize: LFL_CONFIG.leagueSize,
      rosterSize: LFL_CONFIG.rosterSize,
      starters: LFL_CONFIG.starters,
      bench: LFL_CONFIG.bench,
      ir: LFL_CONFIG.ir,
      startingSlots: LFL_CONFIG.startingSlots,
      preferredRosterCounts: LFL_CONFIG.preferredRosterCounts,
      philosophy: LFL_CONFIG.philosophy,
      positionProfiles: Object.fromEntries(
        Object.entries(LFL_CONFIG.positionProfiles).map(([position, profile]) => [
          position,
          {
            ...profile,
            historicalThreeYearAverage: historicalPositionAverage(position)
          }
        ])
      ),
      scoring: LFL_CONFIG.scoring
    };

    const summary = {
      postsReviewed:
        posts.length,

      intelligenceItemsReviewed:
        posts.length,

      sourcesAttempted:
        sourceStatus.length,

      sourcesOnline:
        sourceStatus.filter(source => source.ok).length,

      expertsLoaded:
        expertRankings.experts.length,

      relevantPosts:
        brief.relevantPosts,

      noisePosts:
        brief.noisePosts,

      actNow:
        brief.actNowCount,

      monitor:
        posts.filter(
          post =>
            post.intelligence
              .actionTier ===
            "MONITOR"
        ).length,

      fyi:
        posts.filter(
          post =>
            post.intelligence
              .actionTier ===
            "FYI"
        ).length,

      fantasyRelevant:
        posts.filter(
          post =>
            post.intelligence
              .fantasyRelevance >=
            60
        ).length,

      zooRelevant:
        posts.filter(
          post =>
            post.intelligence
              .zooRelevance >=
            60
        ).length,

      watchListRelevant:
        posts.filter(
          post =>
            post.intelligence
              .watchRelevance >=
            60
        ).length,

      availablePlayerRelevant:
        posts.filter(
          post =>
            post.intelligence
              .availableRelevance >=
            60
        ).length,

      opponentRelevant:
        posts.filter(
          post =>
            post.intelligence
              .opponentRelevance >=
            60
        ).length,

      indirectZooImpact:
        posts.filter(
          post =>
            post.intelligence
              .indirectZooImpact
        ).length,

      actionableEvents:
        posts.filter(
          post =>
            post.intelligence
              .hasActionableEvent
        ).length,

      urgent:
        posts.filter(
          post =>
            post.intelligence
              .alertLevel ===
            "URGENT"
        ).length,

      important:
        posts.filter(
          post =>
            post.intelligence
              .alertLevel ===
            "IMPORTANT"
        ).length,

      zooRosterLoaded:
        espnData.zooRosterSize ??
        (
          espnData.zoo &&
          espnData.zoo.roster
            ? espnData.zoo
                .roster.length
            : 0
        ),

      lflTeamsLoaded:
        espnData.teamCount ??
        (
          espnData.teams ||
          []
        ).length,

      rosteredPlayersLoaded:
        espnData
          .rosteredPlayerCount ??
        0,

      availablePlayersLoaded:
        espnData
          .availablePlayerCount ??
        (
          espnData
            .availablePlayers ||
          []
        ).length,

      watchListLoaded:
        watchList.length,

      watchListAddNow:
        watchListIntelligence.filter(
          player => player.recommendation === "ADD NOW"
        ).length,

      watchListWatchClosely:
        watchListIntelligence.filter(
          player => player.recommendation === "WATCH CLOSELY"
        ).length,

      suggestedWatchListLoaded:
        suggestedWatchList.length,

      topSuggestedWatch:
        suggestedWatchList[0]?.name || "",

      topExpendable:
        expendability.top3[0]?.name ||
        "",

      lineupAlerts:
        lineupAlerts.length,

      replacementRecommendations:
        replacementRecommendations.length,

      addDropDecisions:
        addDropDecisions.length,

      opportunityAlerts:
        opportunityAlerts.length,

      opponentActionableUpdates:
        opponentIntelligence.length,

      playerCatalogLoaded:
        playerCatalog.length,

      rankedNewsUniverseLoaded:
        rankedNewsUniverse.length,

      rankedNewsUniverseByPosition:
        Object.fromEntries(
          Object.keys(NEWS_RANK_LIMITS).map(position => [
            position,
            rankedNewsUniverse.filter(player => player.position === position).length
          ])
        ),

      runtimeMs: Date.now() - runStartedAt,
      rankingCacheHit: Boolean(expertRankings.cached),
      newsPagesCached: sourceResults.filter(result => result.cached).length
    };

    const payload = {
          ok:
            true,

          source:
            "Zoo GM Fantasy Intelligence",

          dataSources: {
            playerNews:
              "NBC Sports Rotoworld + FantasyPros",

            weeklyIdp:
              "FantasyPros + 4for4 live IDP expert rankings",

            expertRankings:
              expertRankings.experts.length
                ? `${expertRankings.experts.length} weekly expert sets`
                : "Awaiting weekly expert rankings",

            espnLeague:
              "Live Zoo GM ESPN Sync",

            watchList:
              "ESPN Watch List"
          },

          sourceStatus,
          availabilityVerification: {
            complete: availabilityVerification.complete,
            verifiedTeams: availabilityVerification.verifiedTeams,
            expectedTeams: availabilityVerification.expectedTeams,
            excludedRostered: availabilityVerification.excludedRostered,
            excludedDuplicates: availabilityVerification.excludedDuplicates,
            rawCount: availabilityVerification.rawCount,
            verifiedCount: availabilityVerification.players.length
          },
          diagnosticEspnPlayers: buildEspnPlayerDiagnostic(espnData),
          expertRankings: {
            week: expertRankings.week,
            source: expertRankings.source,
            expertsLoaded: expertRankings.experts.map(expert => expert.name),
            expectedExperts: expertRankings.expectedExperts,
            note: "Offense keeps the existing weekly expert consensus. IDP uses FantasyPros + 4for4 only; one valid source is used at full value and two valid sources are averaged equally.",
            sourceStatus: [
              ...(expertRankings.sourceStatus || []),
              ...(idpExpertRankings.sourceStatus || [])
            ],
            idpSources: idpExpertRankings.sourceStatus || [],
            consensus: expertRankingConsensus
          },

          playerNewsUniverse: {
            rule: "Top 50 RB/WR/LB + Top 15 QB/TE, plus Zoo, Watch List, opponent and top available players",
            limits: NEWS_RANK_LIMITS,
            rankedPlayers: rankedNewsUniverse
          },

          summary,
          brief,
          leagueIntelligence,
          watchList,
          watchListIntelligence,
          suggestedWatchList,
          zooRosterScores,
          weeklyAdviceScores,
          expendability,
          lineupAlerts,
          replacementRecommendations,
          addDropDecisions,
          opponentIntelligence,
          opponentActionableUpdates: opponentIntelligence,
          opportunityAlerts,
          situationChanges: buildSituationChanges(espnData, posts),
          zooPlayerUpdates,
          posts
        };

    const response = {
      statusCode:
        200,

      headers: {
        "Content-Type":
          "application/json",

        "Cache-Control":
          "public, max-age=30, s-maxage=30, stale-while-revalidate=120",

        "X-Zoo-GM-Cache":
          "MISS"
      },

      body:
        JSON.stringify(payload)
    };

    RUNTIME_CACHE.finalResponse = response;
    RUNTIME_CACHE.finalResponseAt = Date.now();
    return response;


  } catch (
    error
  ) {
    console.error(
      "Zoo GM Intelligence Error:",
      error
    );

    return {
      statusCode:
        500,

      headers: {
        "Content-Type":
          "application/json",

        "Cache-Control":
          "no-store"
      },

      body:
        JSON.stringify({
          ok:
            false,

          error:
            "Unable to retrieve or analyze Zoo GM intelligence.",

          detail:
            error.message
        })
    };
  }
};
