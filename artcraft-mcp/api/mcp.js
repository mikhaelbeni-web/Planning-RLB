// Remote MCP server (Streamable HTTP, stateless, JSON responses) wrapping the ArtCraft Omni API.
// Env: ARTCRAFT_API_KEY (artcraft_api_...), MCP_SECRET (random path segment), ARTCRAFT_BASE_URL (optional).
import { randomUUID, timingSafeEqual } from "node:crypto";

const BASE_URL = process.env.ARTCRAFT_BASE_URL || "https://api.storyteller.ai";
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "artcraft", version: "1.0.0" };

const VIDEO_MODELS =
  "seedance_2p0, seedance_2p0_fast, seedance_2p0_mini, seedance_2p5, seedance_2p5_u, seedance_1p5_pro, " +
  "kling_3p0_pro, kling_3p0_standard, kling_2p6_pro, kling_2p5_turbo_pro, veo_3p1, veo_3, veo_3_fast, " +
  "sora_2, sora_2_pro, wan_3p0, wan_3p0_prime, minimax_h3, minimax_h3_turbo, minimax_h3_ultra, " +
  "grok_imagine_video_1p5, happy_horse_1p0 (non exhaustive)";
const IMAGE_MODELS =
  "nano_banana_pro, nano_banana_2, nano_banana, gpt_image_2, gpt_image_1p5, gpt_image_2p5_flare, " +
  "midjourney_8, midjourney_7, seedream_5p0_pro, seedream_4p5, flux_pro_1p1_ultra, flux_pro_1p1, " +
  "grok_imagine_image, qwen_edit_2511_angles (non exhaustive)";
const ASPECT =
  "auto, square, square_hd, wide_sixteen_by_nine, wide_twenty_one_by_nine, wide_four_by_three, wide_three_by_two, " +
  "wide_five_by_four, tall_nine_by_sixteen, tall_nine_by_twenty_one, tall_three_by_four, tall_two_by_three, tall_four_by_five";
const RESOLUTION = "half_k, one_k, two_k, three_k, four_k, four_eighty_p, seven_twenty_p, ten_eighty_p";
const QUALITY = "auto, low, medium, high, xhigh, max";

const urlArray = (d) => ({ type: "array", items: { type: "string" }, description: d });

const TOOLS = [
  {
    name: "generate_video",
    description:
      "Lance une génération vidéo ArtCraft (asynchrone, consomme des crédits). Renvoie un inference_job_token ; " +
      "appeler ensuite get_job_status avec wait_seconds pour obtenir l'URL du .mp4.",
    inputSchema: {
      type: "object",
      required: ["model", "prompt"],
      properties: {
        model: { type: "string", description: `Modèle vidéo. Ex : ${VIDEO_MODELS}` },
        prompt: { type: "string" },
        negative_prompt: { type: "string" },
        duration_seconds: { type: "integer", description: "Durée en secondes, ex 5 ou 10 (dépend du modèle)." },
        aspect_ratio: { type: "string", description: ASPECT },
        resolution: { type: "string", description: RESOLUTION },
        quality: { type: "string", description: QUALITY },
        generate_audio: { type: "boolean" },
        video_batch_count: { type: "integer", description: "Nombre de vidéos (défaut 1). Multiplie le coût." },
        start_frame_image_url: { type: "string", description: "URL http(s) de l'image de départ." },
        end_frame_image_url: { type: "string", description: "URL http(s) de l'image de fin." },
        reference_image_urls: urlArray("Images de référence (jpeg/png/gif/webp)."),
        reference_video_urls: urlArray("Vidéos de référence (mp4 uniquement)."),
        reference_audio_urls: urlArray("Audios de référence (wav/mp3/ogg/...)."),
        extra: { type: "object", description: "Champs bruts supplémentaires transmis tels quels à l'API." },
      },
    },
  },
  {
    name: "generate_image",
    description:
      "Lance une génération d'image ArtCraft (asynchrone, consomme des crédits). Renvoie un inference_job_token ; " +
      "appeler ensuite get_job_status avec wait_seconds pour obtenir l'URL de l'image.",
    inputSchema: {
      type: "object",
      required: ["model", "prompt"],
      properties: {
        model: { type: "string", description: `Modèle image. Ex : ${IMAGE_MODELS}` },
        prompt: { type: "string" },
        image_urls: urlArray("Images d'entrée / de référence (édition, variations)."),
        aspect_ratio: { type: "string", description: ASPECT },
        resolution: { type: "string", description: RESOLUTION },
        quality: { type: "string", description: QUALITY },
        image_batch_count: { type: "integer", description: "Nombre d'images (défaut 1). Multiplie le coût." },
        extra: { type: "object", description: "Champs bruts supplémentaires transmis tels quels à l'API." },
      },
    },
  },
  {
    name: "get_job_status",
    description:
      "État d'un ou plusieurs jobs ArtCraft (jinf_...). Avec wait_seconds > 0, attend jusqu'à la fin (max 50 s par appel) ; " +
      "rappeler tant que le statut est pending/started. Renvoie les URL des médias produits.",
    inputSchema: {
      type: "object",
      required: ["job_tokens"],
      properties: {
        job_tokens: { type: "array", items: { type: "string" }, description: "Un ou plusieurs inference_job_token." },
        wait_seconds: { type: "integer", description: "Attente max (0-50). Défaut 45.", minimum: 0, maximum: 50 },
      },
    },
  },
];

// ---------- ArtCraft API ----------

async function artcraft(method, path, body) {
  const key = process.env.ARTCRAFT_API_KEY;
  if (!key) throw new Error("ARTCRAFT_API_KEY manquante côté serveur.");
  const res = await fetch(BASE_URL + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  if (!res.ok) {
    const hint =
      res.status === 401 ? " (clé API invalide ou non activée)" :
      res.status === 402 ? " (crédits insuffisants)" : "";
    throw new Error(`ArtCraft HTTP ${res.status}${hint}: ${text.slice(0, 800)}`);
  }
  return json ?? text;
}

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));

async function generate(kind, args) {
  const { extra, ...rest } = args || {};
  const body = clean({ ...rest, ...(extra || {}), idempotency_token: randomUUID() });
  const r = await artcraft("POST", `/v1/omni_api/generate/${kind}`, body);
  return {
    inference_job_token: r.inference_job_token,
    all_job_tokens: r.all_job_tokens,
    next_step: "Appeler get_job_status avec ces job_tokens et wait_seconds=45 jusqu'à complete_success.",
  };
}

const PENDING = new Set(["pending", "started", "attempt_failed"]);

function summarize(js) {
  const st = js?.state ?? js;
  const status = st?.status?.status ?? st?.status ?? "unknown";
  const links = st?.maybe_result?.media_links ?? null;
  return {
    job_token: js?.job_token ?? st?.job_token,
    status,
    progress: st?.status?.progress_percentage,
    result_url: links?.cdn_url ?? null,
    preview_still: links?.maybe_video_previews?.still ?? null,
    preview_gif: links?.maybe_video_previews?.animated ?? null,
    media_token: st?.maybe_result?.entity_token ?? null,
    failure: st?.status?.maybe_failure_category ?? null,
    raw: links || PENDING.has(status) ? undefined : st,
  };
}

async function jobStatus({ job_tokens, wait_seconds }) {
  if (!Array.isArray(job_tokens) || job_tokens.length === 0) throw new Error("job_tokens requis.");
  const wait = Math.max(0, Math.min(50, wait_seconds ?? 45));
  const deadline = Date.now() + wait * 1000;
  for (;;) {
    let jobs;
    if (job_tokens.length === 1) {
      const r = await artcraft("GET", `/v1/omni_api/job_status/job/${encodeURIComponent(job_tokens[0])}`);
      jobs = [summarize(r)];
    } else {
      const qs = job_tokens.map((t) => `tokens=${encodeURIComponent(t)}`).join("&");
      const r = await artcraft("GET", `/v1/omni_api/job_status/batch?${qs}`);
      jobs = (r.job_states || []).map(summarize);
    }
    const allDone = jobs.every((j) => !PENDING.has(j.status));
    if (allDone || Date.now() + 4000 > deadline) {
      return { all_done: allDone, jobs, ...(allDone ? {} : { next_step: "Pas fini : rappeler get_job_status." }) };
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
}

async function callTool(name, args) {
  switch (name) {
    case "generate_video": return generate("video", args);
    case "generate_image": return generate("image", args);
    case "get_job_status": return jobStatus(args || {});
    default: throw Object.assign(new Error(`Outil inconnu : ${name}`), { rpcCode: -32602 });
  }
}

// ---------- JSON-RPC / MCP ----------

async function handleRpc(msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const err = (code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== "2.0" || typeof method !== "string") return err(-32600, "Invalid Request");
  if (isNotification) return null;

  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions:
          "Génération d'images et de vidéos via ArtCraft. Les générations sont asynchrones : " +
          "generate_* renvoie un job token, puis get_job_status (wait_seconds=45) jusqu'à obtenir result_url. " +
          "Chaque génération consomme des crédits : ne pas relancer une génération lente, attendre son job.",
      });
    }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS });
    case "tools/call": {
      try {
        const data = await callTool(params?.name, params?.arguments);
        return ok({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
      } catch (e) {
        if (e.rpcCode) return err(e.rpcCode, e.message);
        return ok({ isError: true, content: [{ type: "text", text: String(e.message || e) }] });
      }
    }
    case "resources/list": return ok({ resources: [] });
    case "prompts/list": return ok({ prompts: [] });
    default: return err(-32601, `Method not found: ${method}`);
  }
}

function secretOk(given) {
  const expected = process.env.MCP_SECRET || "";
  if (!expected || typeof given !== "string") return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (!secretOk(req.query?.secret)) return res.status(404).end("Not found");

  if (req.method === "GET" || req.method === "DELETE") {
    res.setHeader("Allow", "POST");
    return res.status(405).end("Method Not Allowed");
  }
  if (req.method !== "POST") return res.status(405).end();

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
  }

  const batch = Array.isArray(body);
  const responses = (await Promise.all((batch ? body : [body]).map(handleRpc))).filter(Boolean);
  if (responses.length === 0) return res.status(202).end();
  res.setHeader("Content-Type", "application/json");
  return res.status(200).send(JSON.stringify(batch ? responses : responses[0]));
}
