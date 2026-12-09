import { useState, useEffect, useMemo, useCallback } from "react";
import {
  MapPin, AlertTriangle, Truck, ClipboardList, Activity,
  Trash2, Recycle, Leaf, Plus, X, RefreshCw, Radio,
  Camera, Navigation, Loader2, Video, Play,
} from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  AreaChart, Area,
} from "recharts";

/* =====================================================================
   BinPulse — Smart Waste Management
   A single-page app with two portals (Resident / Control Room) backed
   by a small "service layer" (below) that reads/writes persistent
   storage the way a real backend API would. Bin fill levels are
   derived live from sensor-style fill rates rather than hardcoded,
   so the dashboard behaves like a live feed even though the data is
   simulated.
===================================================================== */

const FONT_STYLE = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap');

  .bp-root {
    --bp-bg: #14171a;
    --bp-surface: #1f2420;
    --bp-surface-2: #272d27;
    --bp-border: #333a34;
    --bp-amber: #f0a83c;
    --bp-amber-dim: #6b4f28;
    --bp-pulse: #3fd6be;
    --bp-alert: #e6543d;
    --bp-text: #efebe2;
    --bp-text-dim: #9aa39a;
    font-family: 'IBM Plex Sans', sans-serif;
    background: var(--bp-bg);
    color: var(--bp-text);
    min-height: 100vh;
  }
  .bp-display { font-family: 'Space Grotesk', sans-serif; }
  .bp-mono { font-family: 'IBM Plex Mono', monospace; }
  .bp-root select, .bp-root textarea, .bp-root button { font-family: inherit; }
  .bp-root select:focus, .bp-root textarea:focus, .bp-root button:focus-visible {
    outline: 2px solid var(--bp-pulse);
    outline-offset: 2px;
  }

  @keyframes bp-scroll {
    from { transform: translateX(0); }
    to { transform: translateX(-50%); }
  }
  .bp-pulse-track { animation: bp-scroll 6s linear infinite; }
  @media (prefers-reduced-motion: reduce) {
    .bp-pulse-track { animation: none; }
  }
`;

/* ---------------------------------------------------------------------
   Domain constants
--------------------------------------------------------------------- */

const ZONES = [
  { id: "zone-a", name: "Zone A", area: "MG Road" },
  { id: "zone-b", name: "Zone B", area: "Lake View" },
  { id: "zone-c", name: "Zone C", area: "Station Road" },
  { id: "zone-d", name: "Zone D", area: "Civil Lines" },
  { id: "zone-e", name: "Zone E", area: "Riverside Colony" },
];

const WASTE_META = {
  general: { label: "General", Icon: Trash2 },
  recyclable: { label: "Recyclable", Icon: Recycle },
  organic: { label: "Organic", Icon: Leaf },
};

const ISSUE_CATEGORIES = [
  { id: "overflow", label: "Overflowing bin" },
  { id: "damage", label: "Damaged bin" },
  { id: "odor", label: "Persistent odor" },
  { id: "illegal_dumping", label: "Illegal dumping" },
];

const PICKUP_TYPES = [
  { id: "general", label: "General waste" },
  { id: "recyclable", label: "Recyclable" },
  { id: "organic", label: "Organic / garden waste" },
  { id: "bulk", label: "Bulk / furniture" },
];

const STATUS_META = {
  ok: { label: "Normal", color: "var(--bp-pulse)" },
  attention: { label: "Attention", color: "var(--bp-amber)" },
  critical: { label: "Critical", color: "var(--bp-alert)" },
};

const REPORT_STATUS_META = {
  open: { label: "Open", color: "var(--bp-alert)" },
  assigned: { label: "Assigned", color: "var(--bp-amber)" },
  resolved: { label: "Resolved", color: "var(--bp-pulse)" },
};

/* ---------------------------------------------------------------------
   Time + id helpers
--------------------------------------------------------------------- */

function hoursAgo(h) {
  return new Date(Date.now() - h * 60 * 60 * 1000).toISOString();
}

function daysAgo(d, hourOffset) {
  return new Date(Date.now() - d * 24 * 60 * 60 * 1000 - (hourOffset ?? 12) * 60 * 60 * 1000).toISOString();
}

function timeAgo(iso) {
  const ms = Date.now() - new Date(iso).getTime();
  const hrs = ms / (1000 * 60 * 60);
  if (hrs < 1) return "under 1h";
  if (hrs < 24) return `${Math.round(hrs)}h`;
  return `${Math.round(hrs / 24)}d`;
}

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

let idCounter = 0;
function makeReportId() {
  idCounter += 1;
  return "RPT-" + Date.now().toString(36).toUpperCase() + "-" + idCounter.toString(36).toUpperCase();
}

// Derived, government-grievance-style reference for issue reports — no
// separate field to store, just formatted from the report's own id.
function grievanceRef(report) {
  const year = new Date(report.createdAt).getFullYear();
  const token = report.id.split("-")[1] || report.id;
  return `GRV-${year}-${token}`;
}

function formatCoords(location) {
  if (!location) return "";
  const lat = Math.abs(location.lat).toFixed(4);
  const lng = Math.abs(location.lng).toFixed(4);
  const ns = location.lat >= 0 ? "N" : "S";
  const ew = location.lng >= 0 ? "E" : "W";
  return `${lat}°${ns}, ${lng}°${ew}`;
}

// GPS capture — wrapped in a promise with plain, specific error
// messages, since geolocation can be blocked or unavailable depending
// on the browser/device.
function captureLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject({ code: 0, message: "Location isn't available in this browser." });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        }),
      (err) => {
        if (err.code === 1) reject({ code: 1, message: "Location access was denied." });
        else reject({ code: err.code, message: "Couldn't get a location fix." });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

// Resizes + compresses an uploaded/captured photo client-side before
// it's stored, so evidence photos stay small.
function compressPhoto(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Couldn't read that file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Couldn't load that image."));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else if (height >= width && height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Video isn't persisted directly (too large for the storage layer) —
// this grabs a still frame and the duration, small enough to store like a
// photo. The clip stays playable for the session via an object URL.
function extractVideoThumbnail(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const videoEl = document.createElement("video");
    videoEl.preload = "metadata";
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.src = url;
    const cleanup = () => URL.revokeObjectURL(url);
    videoEl.onloadedmetadata = () => {
      videoEl.currentTime = Math.min(0.5, (videoEl.duration || 1) * 0.1);
    };
    videoEl.onseeked = () => {
      let width = videoEl.videoWidth;
      let height = videoEl.videoHeight;
      if (!width || !height) {
        cleanup();
        reject(new Error("Couldn't read that video."));
        return;
      }
      if (width > height && width > maxDim) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else if (height >= width && height > maxDim) {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(videoEl, 0, 0, width, height);
      const thumbnail = canvas.toDataURL("image/jpeg", quality);
      const duration = Math.round(videoEl.duration || 0);
      cleanup();
      resolve({ thumbnail, duration });
    };
    videoEl.onerror = () => {
      cleanup();
      reject(new Error("Couldn't load that video."));
    };
  });
}

/* ---------------------------------------------------------------------
   Derived sensor math — fill level is computed from elapsed time
   since last collection, not stored directly, so it behaves like a
   live feed on every render.
--------------------------------------------------------------------- */

function computeFillPercent(bin, now) {
  const hoursSince = (now.getTime() - new Date(bin.lastCollected).getTime()) / (1000 * 60 * 60);
  return Math.max(0, Math.min(100, Math.round(hoursSince * bin.fillRatePerHour)));
}

function statusForFill(fill) {
  if (fill >= 85) return "critical";
  if (fill >= 60) return "attention";
  return "ok";
}

/* ---------------------------------------------------------------------
   Seed data
--------------------------------------------------------------------- */

function createSeedBins() {
  const specs = [
    ["zone-a", "MG Road Junction", "general", 2.6, 34, 240],
    ["zone-a", "MG Road Market", "recyclable", 1.4, 40, 360],
    ["zone-a", "MG Road Park Gate", "organic", 3.1, 15, 120],
    ["zone-b", "Lake View Promenade", "general", 1.1, 20, 240],
    ["zone-b", "Lake View Apartments", "recyclable", 0.9, 55, 360],
    ["zone-b", "Lake View School", "organic", 2.2, 30, 120],
    ["zone-c", "Station Road Entrance", "general", 3.4, 27, 240],
    ["zone-c", "Station Road Taxi Stand", "general", 2.8, 24, 240],
    ["zone-c", "Station Road Market", "recyclable", 1.6, 35, 360],
    ["zone-d", "Civil Lines Court Complex", "general", 1.2, 15, 240],
    ["zone-d", "Civil Lines Post Office", "recyclable", 0.8, 60, 360],
    ["zone-d", "Civil Lines Community Hall", "organic", 2.0, 32, 120],
    ["zone-e", "Riverside Ghat Road", "general", 2.4, 20, 240],
    ["zone-e", "Riverside Colony Gate 2", "recyclable", 1.0, 50, 360],
    ["zone-e", "Riverside Playground", "organic", 2.9, 10, 120],
  ];
  return specs.map(([zone, name, wasteType, rate, hrs, capacity], i) => ({
    id: `BIN-${String(i + 1).padStart(3, "0")}`,
    name,
    zone,
    wasteType,
    fillRatePerHour: rate,
    lastCollected: hoursAgo(hrs),
    capacityLiters: capacity,
  }));
}

function createSeedReports() {
  const resolved = [
    { daysBack: 6, type: "issue", category: "overflow", zone: "zone-a", binId: "BIN-002", note: "Bin overflowing near the market." },
    { daysBack: 6, type: "pickup", category: "organic", zone: "zone-c", binId: null, note: "Garden waste after tree trimming." },
    { daysBack: 5, type: "issue", category: "damage", zone: "zone-b", binId: "BIN-004", note: "Lid broken, hinge missing." },
    { daysBack: 4, type: "issue", category: "odor", zone: "zone-e", binId: "BIN-015", note: "Strong smell near the playground bin." },
    { daysBack: 3, type: "pickup", category: "general", zone: "zone-d", binId: null, note: "Bulk waste from house cleaning." },
    { daysBack: 3, type: "issue", category: "overflow", zone: "zone-c", binId: "BIN-007", note: "Overflow near station entrance." },
    { daysBack: 2, type: "issue", category: "illegal_dumping", zone: "zone-b", binId: null, note: "Construction debris dumped near promenade." },
    { daysBack: 1, type: "pickup", category: "recyclable", zone: "zone-a", binId: null, note: "Large cardboard pile from shop." },
  ];
  const open = [
    { daysBack: 0, hourOffset: 3, type: "issue", category: "overflow", zone: "zone-a", binId: "BIN-001", note: "Bin full since morning, needs urgent pickup." },
    { daysBack: 0, hourOffset: 8, type: "issue", category: "illegal_dumping", zone: "zone-c", binId: null, note: "Waste dumped beside the taxi stand." },
    { daysBack: 1, hourOffset: 2, type: "pickup", category: "organic", zone: "zone-d", binId: null, note: "Community hall event waste." },
    { daysBack: 0, hourOffset: 20, type: "issue", category: "damage", zone: "zone-e", binId: "BIN-013", note: "Bin tipped over, needs resetting." },
  ];

  const toReport = (r, status) => ({
    id: makeReportId(),
    type: r.type,
    category: r.category,
    binId: r.binId,
    zone: r.zone,
    note: r.note,
    status,
    createdAt: daysAgo(r.daysBack, r.hourOffset),
    resolvedAt: status === "resolved" ? daysAgo(Math.max(0, r.daysBack - 1), 10) : null,
  });

  return [
    ...resolved.map((r) => toReport(r, "resolved")),
    ...open.map((r) => toReport(r, "open")),
  ];
}

/* ---------------------------------------------------------------------
   Service layer — this is the "backend": the only place that talks to
   persistent storage. UI components never touch window.storage
   directly.
--------------------------------------------------------------------- */

async function loadBins() {
  try {
    const res = await window.storage.get("bp_bins_v1", true);
    if (res && res.value) {
      const parsed = JSON.parse(res.value);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch (e) {
    // key not present yet — fall through to seeding
  }
  const seeded = createSeedBins();
  saveBins(seeded);
  return seeded;
}

async function loadReports() {
  try {
    const res = await window.storage.get("bp_reports_v1", true);
    if (res && res.value) {
      const parsed = JSON.parse(res.value);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    // key not present yet — fall through to seeding
  }
  const seeded = createSeedReports();
  saveReports(seeded);
  return seeded;
}

async function saveBins(bins) {
  try {
    await window.storage.set("bp_bins_v1", JSON.stringify(bins), true);
  } catch (e) {
    console.error("saveBins failed", e);
  }
}

async function saveReports(reports) {
  try {
    await window.storage.set("bp_reports_v1", JSON.stringify(reports), true);
  } catch (e) {
    console.error("saveReports failed", e);
  }
}

function dispatchZone(bins, zoneId, now) {
  return bins.map((b) => (b.zone === zoneId ? { ...b, lastCollected: now.toISOString() } : b));
}

function updateReportStatus(reports, id, status) {
  return reports.map((r) =>
    r.id === id ? { ...r, status, resolvedAt: status === "resolved" ? new Date().toISOString() : r.resolvedAt } : r
  );
}

function makeReport(payload) {
  return {
    id: makeReportId(),
    type: payload.type,
    category: payload.category,
    binId: payload.binId || null,
    zone: payload.zone,
    note: payload.note || "",
    photo: payload.photo || null,
    video: payload.video || null,
    location: payload.location || null,
    status: "open",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };
}

function buildTrend(reports) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    days.push({ key: d.toDateString(), day: d.toLocaleDateString(undefined, { weekday: "short" }), count: 0 });
  }
  reports.forEach((r) => {
    const key = new Date(r.createdAt).toDateString();
    const bucket = days.find((d) => d.key === key);
    if (bucket) bucket.count += 1;
  });
  return days.map(({ day, count }) => ({ day, count }));
}

/* ---------------------------------------------------------------------
   Small UI atoms
--------------------------------------------------------------------- */

function FillBar({ percent, status }) {
  const color = STATUS_META[status].color;
  return (
    <div style={{ background: "var(--bp-surface-2)", borderRadius: 999, height: 8, overflow: "hidden" }}>
      <div style={{ width: `${percent}%`, background: color, height: "100%", transition: "width 0.6s ease" }} />
    </div>
  );
}

function StatusPill({ status }) {
  const meta = STATUS_META[status];
  return (
    <span
      className="bp-mono"
      style={{
        fontSize: 11,
        padding: "2px 8px",
        borderRadius: 999,
        border: `1px solid ${meta.color}`,
        color: meta.color,
        letterSpacing: 0.5,
        textTransform: "uppercase",
        whiteSpace: "nowrap",
      }}
    >
      {meta.label}
    </span>
  );
}

function StatusBadgeReport({ status }) {
  const meta = REPORT_STATUS_META[status];
  return (
    <span
      className="bp-mono"
      style={{
        fontSize: 10,
        padding: "2px 7px",
        borderRadius: 999,
        border: `1px solid ${meta.color}`,
        color: meta.color,
        textTransform: "uppercase",
        whiteSpace: "nowrap",
      }}
    >
      {meta.label}
    </span>
  );
}

function StatCard({ label, value, Icon, accent }) {
  return (
    <div className="rounded-2xl p-4 flex items-center gap-3" style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)" }}>
      <div className="rounded-xl p-2" style={{ background: "var(--bp-surface-2)", color: accent || "var(--bp-pulse)" }}>
        <Icon size={18} />
      </div>
      <div>
        <div className="bp-display" style={{ fontSize: 22, fontWeight: 600, lineHeight: 1 }}>{value}</div>
        <div style={{ fontSize: 12, color: "var(--bp-text-dim)" }}>{label}</div>
      </div>
    </div>
  );
}

function ZoneChip({ active, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full px-3 py-1.5 whitespace-nowrap text-sm"
      style={{
        background: active ? "var(--bp-amber)" : "var(--bp-surface-2)",
        color: active ? "#1a1a1a" : "var(--bp-text-dim)",
        border: "1px solid var(--bp-border)",
      }}
    >
      {label}
    </button>
  );
}

function EmptyNote({ text }) {
  return (
    <div className="rounded-xl p-4 text-sm" style={{ background: "var(--bp-surface)", border: "1px dashed var(--bp-border)", color: "var(--bp-text-dim)" }}>
      {text}
    </div>
  );
}

function ChartPanel({ title, children }) {
  return (
    <div className="rounded-2xl p-4" style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)" }}>
      <div style={{ fontSize: 13, color: "var(--bp-text-dim)", marginBottom: 8 }}>{title}</div>
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------------
   Signature element — a live "pulse" strip. Its jitter reflects the
   share of bins in critical state: a calm city reads as a gentle
   wave, a stressed one spikes.
--------------------------------------------------------------------- */

function PulseStrip({ criticalRatio, tick }) {
  const points = useMemo(() => {
    const amplitude = 6 + criticalRatio * 22;
    const steps = 40;
    let d = "";
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * 300;
      const wobble = Math.sin(i * 1.3 + tick * 0.001) * 0.5 + (Math.random() - 0.5) * (criticalRatio > 0.15 ? 0.9 : 0.3);
      const y = 20 + wobble * amplitude;
      d += `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)} `;
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [criticalRatio, tick]);

  return (
    <div style={{ width: 120, height: 34, overflow: "hidden" }} aria-hidden="true">
      <div className="bp-pulse-track" style={{ display: "flex", width: 600 }}>
        <svg width="300" height="34" viewBox="0 0 300 40">
          <path d={points} fill="none" stroke="var(--bp-pulse)" strokeWidth="1.5" opacity="0.85" />
        </svg>
        <svg width="300" height="34" viewBox="0 0 300 40">
          <path d={points} fill="none" stroke="var(--bp-pulse)" strokeWidth="1.5" opacity="0.85" />
        </svg>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------
   Resident-facing pieces
--------------------------------------------------------------------- */

function BinCard({ bin }) {
  const meta = WASTE_META[bin.wasteType];
  const Icon = meta.Icon;
  return (
    <div className="rounded-2xl p-4" style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)" }}>
      <div className="flex items-start justify-between mb-2 gap-2">
        <div className="flex items-center gap-2">
          <div className="rounded-lg p-1.5" style={{ background: "var(--bp-surface-2)" }}>
            <Icon size={14} />
          </div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 500 }}>{bin.name}</div>
            <div className="bp-mono" style={{ fontSize: 11, color: "var(--bp-text-dim)" }}>{bin.id} · {meta.label}</div>
          </div>
        </div>
        <StatusPill status={bin.status} />
      </div>
      <FillBar percent={bin.fill} status={bin.status} />
      <div className="flex justify-between mt-1.5 bp-mono" style={{ fontSize: 11, color: "var(--bp-text-dim)" }}>
        <span>{bin.fill}% full</span>
        <span>{timeAgo(bin.lastCollected)} since collection</span>
      </div>
    </div>
  );
}

function ActivityRow({ report }) {
  const zoneName = ZONES.find((z) => z.id === report.zone)?.name ?? report.zone;
  const label =
    report.type === "issue"
      ? ISSUE_CATEGORIES.find((c) => c.id === report.category)?.label ?? report.category
      : `Pickup — ${PICKUP_TYPES.find((c) => c.id === report.category)?.label ?? report.category}`;
  const thumb = report.photo || report.video?.thumbnail;
  const isVideoThumb = !report.photo && !!report.video;
  return (
    <div className="rounded-xl p-3 flex items-center justify-between gap-3" style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)" }}>
      <div className="flex items-center gap-3">
        {thumb && (
          <div className="relative flex-shrink-0">
            <img src={thumb} alt="" className="rounded-lg" style={{ width: 40, height: 40, objectFit: "cover", border: "1px solid var(--bp-border)" }} />
            {isVideoThumb && (
              <div className="rounded-full flex items-center justify-center" style={{ position: "absolute", inset: 0, margin: "auto", width: 16, height: 16, background: "rgba(0,0,0,0.55)" }}>
                <Play size={8} style={{ color: "#fff" }} fill="#fff" />
              </div>
            )}
          </div>
        )}
        <div>
          <div style={{ fontSize: 13 }}>{label}</div>
          <div style={{ fontSize: 11, color: "var(--bp-text-dim)" }} className="flex items-center gap-1">
            <span>{zoneName} · {timeAgo(report.createdAt)} ago</span>
            {report.location && <MapPin size={11} style={{ color: "var(--bp-pulse)" }} />}
          </div>
        </div>
      </div>
      <StatusBadgeReport status={report.status} />
    </div>
  );
}

function ReportModal({ bins, onClose, onSubmit }) {
  const [mode, setMode] = useState("issue");
  const [zone, setZone] = useState(ZONES[0].id);
  const [binId, setBinId] = useState("");
  const [category, setCategory] = useState(ISSUE_CATEGORIES[0].id);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState(null);
  const [photoStatus, setPhotoStatus] = useState("idle");
  const [video, setVideo] = useState(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState(null);
  const [videoThumbnail, setVideoThumbnail] = useState(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoStatus, setVideoStatus] = useState("idle");
  const [location, setLocation] = useState(null);
  const [locationStatus, setLocationStatus] = useState("idle");
  const [locationMessage, setLocationMessage] = useState("");

  const categories = mode === "issue" ? ISSUE_CATEGORIES : PICKUP_TYPES;

  useEffect(() => {
    setCategory(categories[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    setBinId("");
  }, [zone]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [videoPreviewUrl]);

  const zoneBins = bins.filter((b) => b.zone === zone);

  async function handlePhotoChange(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setPhotoStatus("loading");
    try {
      const dataUrl = await compressPhoto(file, 480, 0.6);
      setPhoto(dataUrl);
      setPhotoStatus("done");
    } catch (err) {
      setPhotoStatus("error");
    }
  }

  async function handleVideoChange(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setVideoStatus("loading");
    try {
      const { thumbnail, duration } = await extractVideoThumbnail(file, 480, 0.6);
      setVideo(file);
      setVideoPreviewUrl(URL.createObjectURL(file));
      setVideoThumbnail(thumbnail);
      setVideoDuration(duration);
      setVideoStatus("done");
    } catch (err) {
      setVideoStatus("error");
    }
  }

  function handleRemoveVideo() {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideo(null);
    setVideoPreviewUrl(null);
    setVideoThumbnail(null);
    setVideoDuration(0);
    setVideoStatus("idle");
  }

  async function handleAttachLocation() {
    setLocationStatus("loading");
    setLocationMessage("");
    try {
      const loc = await captureLocation();
      setLocation(loc);
      setLocationStatus("done");
    } catch (err) {
      setLocationStatus("error");
      setLocationMessage(err.message || "Couldn't get your location.");
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    onSubmit({
      type: mode,
      category,
      zone,
      binId: mode === "issue" ? binId || null : null,
      note: note.trim(),
      photo,
      video: videoThumbnail ? { thumbnail: videoThumbnail, duration: videoDuration, fileName: video ? video.name : null } : null,
      location,
    });
    onClose();
  }

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(10,12,10,0.6)", display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 50 }}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-6"
        style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)", maxHeight: "85vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="bp-display" style={{ fontSize: 18, fontWeight: 600 }}>
            {mode === "issue" ? "Report a bin issue" : "Request a pickup"}
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" style={{ color: "var(--bp-text-dim)" }}>
            <X size={20} />
          </button>
        </div>

        <div className="flex gap-2 mb-4">
          <button
            type="button"
            onClick={() => setMode("issue")}
            className="flex-1 rounded-xl py-2 text-sm"
            style={{ background: mode === "issue" ? "var(--bp-amber)" : "var(--bp-surface-2)", color: mode === "issue" ? "#1a1a1a" : "var(--bp-text-dim)" }}
          >
            Report issue
          </button>
          <button
            type="button"
            onClick={() => setMode("pickup")}
            className="flex-1 rounded-xl py-2 text-sm"
            style={{ background: mode === "pickup" ? "var(--bp-amber)" : "var(--bp-surface-2)", color: mode === "pickup" ? "#1a1a1a" : "var(--bp-text-dim)" }}
          >
            Request pickup
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <label className="text-sm" style={{ color: "var(--bp-text-dim)" }}>
            Zone
            <select
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              className="w-full mt-1 rounded-xl p-2"
              style={{ background: "var(--bp-surface-2)", color: "var(--bp-text)", border: "1px solid var(--bp-border)" }}
            >
              {ZONES.map((z) => (
                <option key={z.id} value={z.id}>{z.name} — {z.area}</option>
              ))}
            </select>
          </label>

          {mode === "issue" && (
            <label className="text-sm" style={{ color: "var(--bp-text-dim)" }}>
              Bin (optional)
              <select
                value={binId}
                onChange={(e) => setBinId(e.target.value)}
                className="w-full mt-1 rounded-xl p-2"
                style={{ background: "var(--bp-surface-2)", color: "var(--bp-text)", border: "1px solid var(--bp-border)" }}
              >
                <option value="">Not sure / no specific bin</option>
                {zoneBins.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
          )}

          <label className="text-sm" style={{ color: "var(--bp-text-dim)" }}>
            {mode === "issue" ? "What's wrong" : "Waste type"}
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full mt-1 rounded-xl p-2"
              style={{ background: "var(--bp-surface-2)", color: "var(--bp-text)", border: "1px solid var(--bp-border)" }}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>

          <label className="text-sm" style={{ color: "var(--bp-text-dim)" }}>
            Details
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="Add anything that helps the crew find and fix it."
              className="w-full mt-1 rounded-xl p-2"
              style={{ background: "var(--bp-surface-2)", color: "var(--bp-text)", border: "1px solid var(--bp-border)" }}
            />
          </label>

          <div className="flex flex-col gap-2">
            <span className="text-sm" style={{ color: "var(--bp-text-dim)" }}>Evidence (optional)</span>
            <div className="flex items-center gap-3 flex-wrap">
              {photo ? (
                <div className="relative">
                  <img src={photo} alt="Attached evidence" className="rounded-xl" style={{ width: 64, height: 64, objectFit: "cover", border: "1px solid var(--bp-border)" }} />
                  <button
                    type="button"
                    onClick={() => { setPhoto(null); setPhotoStatus("idle"); }}
                    aria-label="Remove photo"
                    className="rounded-full flex items-center justify-center"
                    style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, background: "var(--bp-alert)", color: "#fff" }}
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="bp-photo-input"
                  className="rounded-xl flex flex-col items-center justify-center gap-1 text-xs"
                  style={{ width: 64, height: 64, background: "var(--bp-surface-2)", color: "var(--bp-text-dim)", border: "1px dashed var(--bp-border)", cursor: "pointer" }}
                >
                  {photoStatus === "loading" ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
                  Add photo
                </label>
              )}
              <input id="bp-photo-input" type="file" accept="image/*" capture="environment" onChange={handlePhotoChange} style={{ display: "none" }} />

              {video ? (
                <div className="relative">
                  <img src={videoThumbnail} alt="Video evidence preview" className="rounded-xl" style={{ width: 64, height: 64, objectFit: "cover", border: "1px solid var(--bp-border)" }} />
                  <div className="rounded-full flex items-center justify-center" style={{ position: "absolute", inset: 0, margin: "auto", width: 22, height: 22, background: "rgba(0,0,0,0.55)", pointerEvents: "none" }}>
                    <Play size={11} style={{ color: "#fff", marginLeft: 1 }} fill="#fff" />
                  </div>
                  {videoDuration ? (
                    <span className="bp-mono" style={{ position: "absolute", bottom: 2, right: 3, fontSize: 9, color: "#fff", background: "rgba(0,0,0,0.6)", padding: "0 3px", borderRadius: 4 }}>
                      {formatDuration(videoDuration)}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleRemoveVideo}
                    aria-label="Remove video"
                    className="rounded-full flex items-center justify-center"
                    style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, background: "var(--bp-alert)", color: "#fff" }}
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <label
                  htmlFor="bp-video-input"
                  className="rounded-xl flex flex-col items-center justify-center gap-1 text-xs"
                  style={{ width: 64, height: 64, background: "var(--bp-surface-2)", color: "var(--bp-text-dim)", border: "1px dashed var(--bp-border)", cursor: "pointer" }}
                >
                  {videoStatus === "loading" ? <Loader2 size={16} className="animate-spin" /> : <Video size={16} />}
                  Add video
                </label>
              )}
              <input id="bp-video-input" type="file" accept="video/*" capture="environment" onChange={handleVideoChange} style={{ display: "none" }} />

              <button
                type="button"
                onClick={handleAttachLocation}
                disabled={locationStatus === "loading"}
                className="rounded-xl px-3 py-2 text-xs flex items-center gap-1.5"
                style={{
                  background: "var(--bp-surface-2)",
                  color: locationStatus === "done" ? "var(--bp-pulse)" : "var(--bp-text-dim)",
                  border: "1px solid var(--bp-border)",
                }}
              >
                {locationStatus === "loading" ? <Loader2 size={14} className="animate-spin" /> : <Navigation size={14} />}
                {locationStatus === "done" ? formatCoords(location) : "Attach location"}
              </button>
            </div>
            {videoPreviewUrl && (
              <video controls src={videoPreviewUrl} style={{ width: "100%", maxHeight: 160, borderRadius: 12, marginTop: 8, background: "#000" }} />
            )}
            {videoStatus === "error" && <span style={{ fontSize: 11, color: "var(--bp-alert)" }}>Couldn't load that video — try another.</span>}
            {photoStatus === "error" && <span style={{ fontSize: 11, color: "var(--bp-alert)" }}>Couldn't load that photo — try another.</span>}
            {locationStatus === "error" && <span style={{ fontSize: 11, color: "var(--bp-alert)" }}>{locationMessage} You can still submit without it.</span>}
            {mode === "issue" && (
              <span style={{ fontSize: 11, color: "var(--bp-text-dim)" }}>Photo, video, and GPS location are attached to the complaint sent to the control room, so the crew can verify it faster.</span>
            )}
          </div>

          <button type="submit" className="rounded-xl py-3 mt-2 bp-display" style={{ background: "var(--bp-amber)", color: "#1a1a1a", fontWeight: 600 }}>
            {mode === "issue" ? "Submit report" : "Request pickup"}
          </button>
        </form>
      </div>
    </div>
  );
}

function ResidentPortal({ bins, reports, onSubmit }) {
  const [zoneFilter, setZoneFilter] = useState("all");
  const [showModal, setShowModal] = useState(false);

  const filteredBins = zoneFilter === "all" ? bins : bins.filter((b) => b.zone === zoneFilter);
  const recentReports = [...reports].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 6);

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 flex flex-col gap-6">
      <div>
        <h2 className="bp-display" style={{ fontSize: 24, fontWeight: 600 }}>Bins near you</h2>
        <p style={{ color: "var(--bp-text-dim)", fontSize: 14 }}>Live fill status across the city, updated from sensor readings.</p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        <ZoneChip active={zoneFilter === "all"} onClick={() => setZoneFilter("all")} label="All zones" />
        {ZONES.map((z) => (
          <ZoneChip key={z.id} active={zoneFilter === z.id} onClick={() => setZoneFilter(z.id)} label={z.name} />
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {filteredBins.map((b) => (
          <BinCard key={b.id} bin={b} />
        ))}
      </div>

      <button
        type="button"
        onClick={() => setShowModal(true)}
        className="rounded-2xl py-3 flex items-center justify-center gap-2 bp-display"
        style={{ background: "var(--bp-amber)", color: "#1a1a1a", fontWeight: 600 }}
      >
        <Plus size={18} /> Report or request pickup
      </button>

      <div>
        <h3 className="bp-display" style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Community activity</h3>
        <div className="flex flex-col gap-2">
          {recentReports.length === 0 && <EmptyNote text="No reports yet. Zone rounds are current." />}
          {recentReports.map((r) => (
            <ActivityRow key={r.id} report={r} />
          ))}
        </div>
      </div>

      {showModal && <ReportModal bins={bins} onClose={() => setShowModal(false)} onSubmit={onSubmit} />}
    </div>
  );
}

/* ---------------------------------------------------------------------
   Control-room pieces
--------------------------------------------------------------------- */

function ZoneGroup({ zone, bins, onDispatch }) {
  const needsCollection = bins.some((b) => b.fill >= 60);
  return (
    <div className="rounded-2xl p-4" style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)" }}>
      <div className="flex items-center justify-between mb-3 gap-2">
        <div style={{ fontWeight: 500 }}>
          {zone.name} <span style={{ color: "var(--bp-text-dim)", fontWeight: 400 }}>— {zone.area}</span>
        </div>
        <button
          type="button"
          onClick={onDispatch}
          disabled={!needsCollection}
          className="rounded-lg px-3 py-1.5 text-xs flex items-center gap-1.5"
          style={{
            background: needsCollection ? "var(--bp-pulse)" : "var(--bp-surface-2)",
            color: needsCollection ? "#0d1a17" : "var(--bp-text-dim)",
            opacity: needsCollection ? 1 : 0.6,
            cursor: needsCollection ? "pointer" : "not-allowed",
          }}
        >
          <Truck size={13} /> Dispatch collection
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {bins.map((b) => (
          <div key={b.id} className="rounded-xl p-2.5" style={{ background: "var(--bp-surface-2)" }}>
            <div className="flex items-center justify-between mb-1 gap-2">
              <span style={{ fontSize: 12 }}>{b.name}</span>
              <span className="bp-mono" style={{ fontSize: 11, color: STATUS_META[b.status].color }}>{b.fill}%</span>
            </div>
            <FillBar percent={b.fill} status={b.status} />
          </div>
        ))}
      </div>
    </div>
  );
}

function ReportQueueRow({ report, onStatus }) {
  const zoneName = ZONES.find((z) => z.id === report.zone)?.name ?? report.zone;
  const label =
    report.type === "issue"
      ? ISSUE_CATEGORIES.find((c) => c.id === report.category)?.label ?? report.category
      : `Pickup — ${PICKUP_TYPES.find((c) => c.id === report.category)?.label ?? report.category}`;
  const thumb = report.photo || report.video?.thumbnail;
  const isVideoThumb = !report.photo && !!report.video;
  return (
    <div
      className="rounded-xl p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      style={{ background: "var(--bp-surface)", border: "1px solid var(--bp-border)" }}
    >
      <div className="flex items-start gap-3">
        {thumb && (
          <div className="relative flex-shrink-0">
            <img src={thumb} alt="" className="rounded-lg" style={{ width: 64, height: 64, objectFit: "cover", border: "1px solid var(--bp-border)" }} />
            {isVideoThumb && (
              <div className="rounded-full flex items-center justify-center" style={{ position: "absolute", inset: 0, margin: "auto", width: 22, height: 22, background: "rgba(0,0,0,0.55)" }}>
                <Play size={11} style={{ color: "#fff" }} fill="#fff" />
              </div>
            )}
          </div>
        )}
        <div>
          <div style={{ fontSize: 13 }}>
            {label} <span style={{ color: "var(--bp-text-dim)" }}>· {zoneName}</span>
          </div>
          {report.note && <div style={{ fontSize: 12, color: "var(--bp-text-dim)" }}>{report.note}</div>}
          <div className="bp-mono flex flex-wrap items-center gap-x-2" style={{ fontSize: 10, color: "var(--bp-text-dim)" }}>
            <span>{timeAgo(report.createdAt)} ago</span>
            {report.type === "issue" && <span>· {grievanceRef(report)}</span>}
            {report.video && <span>· {formatDuration(report.video.duration)} clip</span>}
            {report.location && (
              <span className="flex items-center gap-0.5">
                <MapPin size={10} style={{ color: "var(--bp-pulse)" }} />{formatCoords(report.location)}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex gap-2">
        {report.status === "open" && (
          <button type="button" onClick={() => onStatus("assigned")} className="rounded-lg px-2.5 py-1 text-xs" style={{ background: "var(--bp-surface-2)", color: "var(--bp-amber)" }}>
            Assign
          </button>
        )}
        {report.status !== "resolved" && (
          <button type="button" onClick={() => onStatus("resolved")} className="rounded-lg px-2.5 py-1 text-xs" style={{ background: "var(--bp-surface-2)", color: "var(--bp-pulse)" }}>
            Resolve
          </button>
        )}
      </div>
    </div>
  );
}

function ControlRoomPortal({ bins, reports, onDispatch, onReportStatus, onReset }) {
  const stats = useMemo(() => {
    const total = bins.length;
    const attention = bins.filter((b) => b.status !== "ok").length;
    const critical = bins.filter((b) => b.status === "critical").length;
    const openReports = reports.filter((r) => r.status !== "resolved").length;
    return { total, attention, critical, openReports };
  }, [bins, reports]);

  const zoneChartData = useMemo(
    () =>
      ZONES.map((z) => {
        const zoneBins = bins.filter((b) => b.zone === z.id);
        const avg = zoneBins.length ? Math.round(zoneBins.reduce((s, b) => s + b.fill, 0) / zoneBins.length) : 0;
        return { zone: z.name, avgFill: avg };
      }),
    [bins]
  );

  const trendData = useMemo(() => buildTrend(reports), [reports]);

  const openQueue = reports.filter((r) => r.status !== "resolved").sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 flex flex-col gap-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Bins tracked" value={stats.total} Icon={MapPin} />
        <StatCard label="Need attention" value={stats.attention} Icon={AlertTriangle} accent="var(--bp-amber)" />
        <StatCard label="Critical" value={stats.critical} Icon={Radio} accent="var(--bp-alert)" />
        <StatCard label="Open reports" value={stats.openReports} Icon={ClipboardList} accent="var(--bp-pulse)" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartPanel title="Average fill by zone">
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={zoneChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--bp-border)" />
              <XAxis dataKey="zone" tick={{ fill: "var(--bp-text-dim)", fontSize: 11 }} />
              <YAxis tick={{ fill: "var(--bp-text-dim)", fontSize: 11 }} domain={[0, 100]} />
              <Tooltip contentStyle={{ background: "var(--bp-surface-2)", border: "1px solid var(--bp-border)", fontSize: 12 }} />
              <Bar dataKey="avgFill" fill="var(--bp-pulse)" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>

        <ChartPanel title="Reports, last 7 days">
          <ResponsiveContainer width="100%" height={200}>
            <AreaChart data={trendData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--bp-border)" />
              <XAxis dataKey="day" tick={{ fill: "var(--bp-text-dim)", fontSize: 11 }} />
              <YAxis tick={{ fill: "var(--bp-text-dim)", fontSize: 11 }} allowDecimals={false} />
              <Tooltip contentStyle={{ background: "var(--bp-surface-2)", border: "1px solid var(--bp-border)", fontSize: 12 }} />
              <Area type="monotone" dataKey="count" stroke="var(--bp-amber)" fill="var(--bp-amber-dim)" />
            </AreaChart>
          </ResponsiveContainer>
        </ChartPanel>
      </div>

      <div>
        <h3 className="bp-display" style={{ fontSize: 16, fontWeight: 600, marginBottom: 10 }}>Zones &amp; collection</h3>
        <div className="flex flex-col gap-3">
          {ZONES.map((z) => (
            <ZoneGroup key={z.id} zone={z} bins={bins.filter((b) => b.zone === z.id)} onDispatch={() => onDispatch(z.id)} />
          ))}
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2 gap-2">
          <h3 className="bp-display" style={{ fontSize: 16, fontWeight: 600 }}>Reports queue</h3>
          <button type="button" onClick={onReset} className="text-xs flex items-center gap-1" style={{ color: "var(--bp-text-dim)" }}>
            <RefreshCw size={12} /> Reset demo data
          </button>
        </div>
        <div className="flex flex-col gap-2">
          {openQueue.length === 0 && <EmptyNote text="No open reports. Zone rounds are current." />}
          {openQueue.map((r) => (
            <ReportQueueRow key={r.id} report={r} onStatus={(s) => onReportStatus(r.id, s)} />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------
   Shell — header, loading, toast, app root
--------------------------------------------------------------------- */

function Header({ role, setRole, bins, now }) {
  const criticalRatio = bins.length ? bins.filter((b) => b.status === "critical").length / bins.length : 0;
  return (
    <div className="sticky top-0 z-10" style={{ background: "rgba(20,23,26,0.9)", backdropFilter: "blur(6px)", borderBottom: "1px solid var(--bp-border)" }}>
      <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="bp-display" style={{ fontSize: 18, fontWeight: 700, letterSpacing: 0.3 }}>BinPulse</div>
          <PulseStrip criticalRatio={criticalRatio} tick={now.getTime()} />
        </div>
        <div className="flex gap-1 rounded-full p-1" style={{ background: "var(--bp-surface-2)" }}>
          <button
            type="button"
            onClick={() => setRole("resident")}
            aria-pressed={role === "resident"}
            className="rounded-full px-3 py-1.5 text-sm"
            style={{ background: role === "resident" ? "var(--bp-amber)" : "transparent", color: role === "resident" ? "#1a1a1a" : "var(--bp-text-dim)" }}
          >
            Resident
          </button>
          <button
            type="button"
            onClick={() => setRole("control")}
            aria-pressed={role === "control"}
            className="rounded-full px-3 py-1.5 text-sm"
            style={{ background: role === "control" ? "var(--bp-pulse)" : "transparent", color: role === "control" ? "#0d1a17" : "var(--bp-text-dim)" }}
          >
            Control room
          </button>
        </div>
      </div>
    </div>
  );
}

function LoadingScreen() {
  return (
    <div className="bp-root flex items-center justify-center" style={{ minHeight: "100vh" }}>
      <style>{FONT_STYLE}</style>
      <div className="flex flex-col items-center gap-3">
        <Activity size={28} style={{ color: "var(--bp-pulse)" }} className="animate-pulse" />
        <div className="bp-display" style={{ fontSize: 14, color: "var(--bp-text-dim)" }}>Loading BinPulse…</div>
      </div>
    </div>
  );
}

function ToastBanner({ message }) {
  return (
    <div
      style={{
        position: "fixed",
        bottom: 20,
        left: "50%",
        transform: "translateX(-50%)",
        background: "var(--bp-surface-2)",
        border: "1px solid var(--bp-border)",
        color: "var(--bp-text)",
        padding: "10px 18px",
        borderRadius: 999,
        fontSize: 13,
        zIndex: 60,
        boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
      }}
    >
      {message}
    </div>
  );
}

export default function App() {
  const [role, setRole] = useState("resident");
  const [bins, setBins] = useState([]);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const [toast, setToast] = useState(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [b, r] = await Promise.all([loadBins(), loadReports()]);
      if (mounted) {
        setBins(b);
        setReports(r);
        setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const binsWithDerived = useMemo(
    () =>
      bins.map((b) => {
        const fill = computeFillPercent(b, now);
        return { ...b, fill, status: statusForFill(fill) };
      }),
    [bins, now]
  );

  const handleSubmit = useCallback((payload) => {
    setReports((prev) => {
      const next = [makeReport(payload), ...prev];
      saveReports(next);
      return next;
    });
    setToast("Thanks — the crew will follow up.");
  }, []);

  const handleDispatch = useCallback((zoneId) => {
    setBins((prev) => {
      const next = dispatchZone(prev, zoneId, new Date());
      saveBins(next);
      return next;
    });
    const zoneName = ZONES.find((z) => z.id === zoneId)?.name ?? zoneId;
    setToast(`Collection dispatched — ${zoneName}.`);
  }, []);

  const handleReportStatus = useCallback((id, status) => {
    setReports((prev) => {
      const next = updateReportStatus(prev, id, status);
      saveReports(next);
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    idCounter = 0;
    const seededBins = createSeedBins();
    const seededReports = createSeedReports();
    setBins(seededBins);
    setReports(seededReports);
    saveBins(seededBins);
    saveReports(seededReports);
    setToast("Demo data reset.");
  }, []);

  if (loading) return <LoadingScreen />;

  return (
    <div className="bp-root">
      <style>{FONT_STYLE}</style>
      <Header role={role} setRole={setRole} bins={binsWithDerived} now={now} />
      {role === "resident" ? (
        <ResidentPortal bins={binsWithDerived} reports={reports} onSubmit={handleSubmit} />
      ) : (
        <ControlRoomPortal
          bins={binsWithDerived}
          reports={reports}
          onDispatch={handleDispatch}
          onReportStatus={handleReportStatus}
          onReset={handleReset}
        />
      )}
      {toast && <ToastBanner message={toast} />}
    </div>
  );
}
