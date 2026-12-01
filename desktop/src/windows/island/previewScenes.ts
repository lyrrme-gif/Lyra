// Made-up content for the island preview scenes that show search, YouTube, the player and the approval card
// (the website, and Settings if it ever wants them). Used only by preview.ts, never inside the real island.
// Nothing here is real: the sites end in .example, the channels and the videos do not exist, and every picture is drawn on a
// canvas right here (no network, no copyrighted artwork).

/** The video ids are 11 characters like real ones, so the result deck and the Watch tab treat them as normal YouTube links. */
export const DEMO_VIDEO_IDS = ["lyraDemo001", "lyraDemo002", "lyraDemo003", "lyraDemo004"];

/** The command the approval card asks about, and what the live terminal card then prints (made up, no real run). */
export const DEMO_APPROVAL = { id: "demo-approval", command: "pip install yt-dlp" };
export const DEMO_TERMINAL_LINES = [
  "Collecting yt-dlp",
  "  Downloading yt_dlp-py3-none-any.whl (3.2 MB)",
  "Installing collected packages: yt-dlp",
  "Successfully installed yt-dlp",
];

const PALETTES: Array<[string, string, string]> = [
  ["#7a3cff", "#ff5fa2", "#ffb36b"],
  ["#0ea5a4", "#3b82f6", "#a5b4fc"],
  ["#f97316", "#facc15", "#fb7185"],
  ["#ec4899", "#8b5cf6", "#38bdf8"],
];

/** A made-up video picture (gradient + soft clouds), as a data: address. */
export function demoThumb(i: number, w = 320, h = 180): string {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  if (!g) return "";
  const [a, b, d] = PALETTES[i % PALETTES.length];
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, a); grad.addColorStop(0.6, b); grad.addColorStop(1, d);
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.fillStyle = "rgba(255,255,255,.22)";
  const cloud = (x: number, y: number, r: number): void => {
    for (const [dx, dy, k] of [[0, 0, 1], [r * 0.9, r * 0.15, 0.8], [-r * 0.9, r * 0.2, 0.7], [r * 0.35, -r * 0.45, 0.75]] as const) {
      g.beginPath(); g.arc(x + dx, y + dy, r * k, 0, Math.PI * 2); g.fill();
    }
  };
  cloud(w * (0.25 + 0.1 * (i % 3)), h * 0.62, h * 0.2);
  cloud(w * 0.72, h * 0.38, h * 0.14);
  return c.toDataURL("image/jpeg", 0.82);
}

export interface DemoSearch {
  query: string;
  provider: string;
  results: Array<Record<string, unknown>>;
  related: string[];
}

/** A Google-style web search: a featured result and three rows. */
export function demoWebSearch(query = "how to make a sourdough starter"): DemoSearch {
  const r = (title: string, site: string, description: string) => ({ title, url: `https://${site}/`, source: site, description });
  return {
    query,
    provider: "Google",
    results: [
      r("Sourdough starter in 7 days: a beginner's guide", "bakery-notes.example", "Mix equal parts flour and water, feed it every day and watch it bubble. The daily schedule, what to expect, and how to wake up a sleepy starter."),
      r("Why isn't my sourdough starter rising?", "breadclub.example", "Five common reasons a starter stays flat, from a cold kitchen to chlorinated water, and the quick fix for each."),
      r("Feeding schedule and ratios explained", "loafandlearn.example", "1:1:1, 1:2:2 or 1:5:5? How the ratio changes the speed, the smell and the flavour."),
      r("Your first sourdough loaf, step by step", "wheatfield.example", "A simple first loaf with a ready starter, with timings that fit a normal day."),
    ],
    related: ["sourdough starter smells like acetone", "best flour for sourdough", "how long to feed a starter"],
  };
}

/** A YouTube search: four made-up videos with pictures, channels and lengths (the first one is the big card). */
export function demoYoutubeSearch(query = "lofi study mix"): DemoSearch {
  const v = (n: number, title: string, channel: string, duration: string) => ({
    title, channel, source: "YouTube", description: channel,
    url: `https://www.youtube.com/watch?v=${DEMO_VIDEO_IDS[n]}`, thumbnail: demoThumb(n), duration,
  });
  return {
    query,
    provider: "YouTube",
    results: [
      v(0, "Cozy lofi beats to study and relax", "Cozy Corner", "1:02:14"),
      v(1, "Rainy night focus mix (no ads)", "Night Owl Radio", "3:24:00"),
      v(2, "Soft piano for deep work", "Quiet Hours", "58:31"),
      v(3, "Morning coffee jazz, slow and warm", "Sunday Table", "2:11:45"),
    ],
    related: [],
  };
}
