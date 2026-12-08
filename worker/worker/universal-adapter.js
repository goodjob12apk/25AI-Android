
/**
 * 25AI UNIVERSAL AUTO ADAPTER
 * Provider selection happens only when Generate is called.
 * Supports configured REST API providers.
 */

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });

function getProviders(env) {
  try {
    return JSON.parse(env.AI_PROVIDERS || "[]");
  } catch {
    return [];
  }
}

function getKeys(env) {
  try {
    return JSON.parse(env.AI_KEYS || "{}");
  } catch {
    return {};
  }
}

async function checkProvider(provider, key) {
  if (!provider.enabled || !provider.submitUrl || !key) {
    return false;
  }

  // Optional health endpoint. Without one, use configured
  // provider status and let submission determine availability.
  if (!provider.healthUrl) return true;

  try {
    const response = await fetch(provider.healthUrl, {
      headers: {
        Authorization: `Bearer ${key}`
      },
      signal: AbortSignal.timeout(10000)
    });

    return response.ok;
  } catch {
    return false;
  }
}

async function submitJob(provider, key, prompt, type) {
  const response = await fetch(provider.submitUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify({
      prompt,
      type,
      model: provider.model
    }),
    signal: AbortSignal.timeout(30000)
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      `${provider.name}: HTTP ${response.status}`
    );
  }

  return {
    provider: provider.name,
    category: provider.category,
    status: "submitted",
    result
  };
}

export async function universalGenerate(request, env) {
  const { prompt, type = "video" } = await request.json();

  if (!prompt || !["video", "image"].includes(type)) {
    return json({ error: "Prompt atau jenis tidak valid" }, 400);
  }

  const providers = getProviders(env);
  const keys = getKeys(env);

  // Filter only providers matching the requested category.
  const candidates = providers
    .filter(p =>
      p.enabled &&
      (p.category === type || p.category === "both") &&
      p.cost === "free" || false
    );

  // Include paid providers only when explicitly allowed.
  const allowed = providers.filter(p =>
    p.enabled &&
    (p.category === type || p.category === "both") &&
    (p.cost === "free" || env.ALLOW_PAID === "true")
  );

  // Prefer free providers, then configured priority.
  allowed.sort((a, b) =>
    (a.cost === "free" ? 0 : 1) -
    (b.cost === "free" ? 0 : 1) ||
    (a.priority || 100) - (b.priority || 100)
  );

  const failures = [];

  for (const provider of allowed) {
    const key = keys[provider.id];

    if (!(await checkProvider(provider, key))) {
      failures.push(`${provider.name}: unavailable`);
      continue;
    }

    try {
      const job = await submitJob(provider, key, prompt, type);

      return json({
        success: true,
        automatic: true,
        selectedProvider: provider.name,
        job
      });
    } catch (error) {
      failures.push(error.message);
    }
  }

  return json({
    success: false,
    message: "Tidak ada provider yang berhasil menerima tugas.",
    failures
  }, 503);
}
