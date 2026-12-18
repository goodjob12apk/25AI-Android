const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Bootstrap"
};

const ITERATIONS = 100000;
const SESSION_DAYS = 30;
const encoder = new TextEncoder();

function json(data, status = 200) {
  return Response.json(data, { status, headers: corsHeaders });
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hex(buffer) {
  return [...new Uint8Array(buffer)]
    .map(x => x.toString(16).padStart(2, "0")).join("");
}

async function sha256(value) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt: encoder.encode(salt),
    iterations: ITERATIONS,
    hash: "SHA-256"
  }, key, 256);
  return hex(bits);
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

function colabAuthorized(request, env) {
  return Boolean(env.COLAB_TOKEN) &&
    safeEqual(bearer(request), env.COLAB_TOKEN);
}


function addDuration(value, unit) {
  const n = Number(value);
  const units = ["minute", "hour", "day", "week", "month", "year"];
  if (!Number.isInteger(n) || n < 1 || n > 36500 || !units.includes(unit)) {
    throw new Error("Durasi tidak valid");
  }

  const d = new Date();
  if (unit === "minute") d.setUTCMinutes(d.getUTCMinutes() + n);
  else if (unit === "hour") d.setUTCHours(d.getUTCHours() + n);
  else if (unit === "day") d.setUTCDate(d.getUTCDate() + n);
  else if (unit === "week") d.setUTCDate(d.getUTCDate() + n * 7);
  else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    if (unit === "month") d.setUTCMonth(d.getUTCMonth() + n);
    else d.setUTCFullYear(d.getUTCFullYear() + n);
    const last = new Date(Date.UTC(
      d.getUTCFullYear(), d.getUTCMonth() + 1, 0
    )).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return d.toISOString();
}

async function currentUser(request, env) {
  const token = bearer(request);
  if (!token) return null;
  const tokenHash = await sha256(token);
  return await env.DB.prepare(`
    SELECT u.id, u.username, u.email, u.role, u.status,
           u.access_expires_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
      AND s.revoked_at IS NULL
      AND datetime(s.expires_at) > CURRENT_TIMESTAMP
      AND u.status = 'active'
      AND (
        u.role = 'admin'
        OR u.access_expires_at IS NULL
        OR datetime(u.access_expires_at) > CURRENT_TIMESTAMP
      )
  `).bind(tokenHash).first();
}
async function requireAdmin(request, env) {
  const user = await currentUser(request, env);
  return user?.role === "admin" ? user : null;
}

async function createSession(env, userId) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();

  await env.DB.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (?, ?, ?)
  `).bind(tokenHash, userId, expires).run();

  return { token, expires_at: expires };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (path === "/api/health" && method === "GET") {
      try {
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({
          app: "25AI",
          status: "online",
          database: "connected"
        });
      } catch {
        return json({ app: "25AI", status: "database_error" }, 500);
      }
    }

    // Bootstrap: membuat admin pertama saja.
    if (path === "/api/admin/bootstrap" && method === "POST") {
      if (!env.ADMIN_BOOTSTRAP_TOKEN ||
          !safeEqual(request.headers.get("X-Admin-Bootstrap") || "",
            env.ADMIN_BOOTSTRAP_TOKEN)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const body = await readBody(request);
      const username = typeof body?.username === "string"
        ? body.username.trim().toLowerCase() : "";
      const password = typeof body?.password === "string"
        ? body.password : "";

      if (!/^[a-z0-9_]{3,30}$/.test(username) ||
          password.length < 10 || password.length > 128) {
        return json({ error: "Username atau password tidak valid" }, 400);
      }

      const id = crypto.randomUUID();
      const salt = randomToken(16);
      const hash = await passwordHash(password, salt);

      try {
        const result = await env.DB.prepare(`
          INSERT INTO users
            (id, username, password_hash, password_salt, role, status)
          SELECT ?, ?, ?, ?, 'admin', 'active'
          WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
        `).bind(id, username, hash, salt).run();

        if (!result.meta.changes) {
          return json({ error: "Admin pertama sudah dibuat" }, 409);
        }

        return json({
          success: true,
          message: "Admin pertama berhasil dibuat. Hapus secret bootstrap setelah ini."
        }, 201);
      } catch {
        return json({ error: "Gagal membuat admin" }, 500);
      }
    }

    // Pendaftaran dengan kode undangan.
    if (path === "/api/auth/register" && method === "POST") {
      const body = await readBody(request);
      const username = typeof body?.username === "string"
        ? body.username.trim().toLowerCase() : "";
      const password = typeof body?.password === "string"
        ? body.password : "";
      const invite = typeof body?.invitation_code === "string"
        ? body.invitation_code.trim() : "";
      const email = typeof body?.email === "string" && body.email.trim()
        ? body.email.trim().toLowerCase() : null;

      if (!/^[a-z0-9_]{3,30}$/.test(username) ||
          password.length < 10 || password.length > 128 ||
          !invite || invite.length > 200) {
        return json({ error: "Data pendaftaran tidak valid" }, 400);
      }

      if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        return json({ error: "Email tidak valid" }, 400);
      }

      const codeHash = await sha256(invite);
      const invitation = await env.DB.prepare(`
        SELECT id, access_duration_value, access_duration_unit
        FROM invitations
        WHERE code_hash = ?
          AND revoked_at IS NULL
          AND (expires_at IS NULL OR datetime(expires_at) > CURRENT_TIMESTAMP)
          AND uses < max_uses
      `).bind(codeHash).first();

      if (!invitation) {
        return json({ error: "Kode undangan tidak valid atau sudah habis" }, 400);
      }

      const reserved = await env.DB.prepare(`
        UPDATE invitations SET uses = uses + 1
        WHERE id = ?
          AND revoked_at IS NULL
          AND (expires_at IS NULL OR datetime(expires_at) > CURRENT_TIMESTAMP)
          AND uses < max_uses
      `).bind(invitation.id).run();

      if (!reserved.meta.changes) {
        return json({ error: "Kode undangan sudah habis digunakan" }, 400);
      }

      const accessExpires = addDuration(
        invitation.access_duration_value,
        invitation.access_duration_unit
      );
      const id = crypto.randomUUID();
      const salt = randomToken(16);
      const hash = await passwordHash(password, salt);

      try {
        await env.DB.prepare(`
          INSERT INTO users
            (id, username, email, password_hash, password_salt, role, status, access_expires_at) VALUES (?, ?, ?, ?, ?, 'user', 'active', ?)
        `).bind(id, username, email, hash, salt, accessExpires).run();

        return json({ success: true, message: "Pendaftaran berhasil" }, 201);
      } catch {
        await env.DB.prepare(`
          UPDATE invitations SET uses = MAX(0, uses - 1) WHERE id = ?
        `).bind(invitation.id).run();
        return json({ error: "Username atau email sudah digunakan" }, 409);
      }
    }

    // Login.
    if (path === "/api/auth/login" && method === "POST") {
      const body = await readBody(request);
      const username = typeof body?.username === "string"
        ? body.username.trim().toLowerCase() : "";
      const password = typeof body?.password === "string"
        ? body.password : "";

      if (!username || !password || password.length > 128) {
        return json({ error: "Username atau password salah" }, 401);
      }

      try {
        const user = await env.DB.prepare(`
          SELECT id, username, password_hash, password_salt, role, status,
                 access_expires_at
          FROM users
          WHERE username = ?
            AND (
              role = 'admin'
              OR access_expires_at IS NULL
              OR datetime(access_expires_at) > CURRENT_TIMESTAMP
            )
        `).bind(username).first();

        if (!user || user.status !== "active") {
          return json({ error: "Username atau password salah, atau akun tidak aktif" }, 401);
        }

        const calculated = await passwordHash(password, user.password_salt);
        if (!safeEqual(calculated, user.password_hash)) {
          return json({ error: "Username atau password salah" }, 401);
        }

        const session = await createSession(env, user.id);
        return json({
          success: true,
          token: session.token,
          expires_at: session.expires_at,
          user: {
            id: user.id,
            username: user.username,
            role: user.role,
            status: user.status
          }
        });
      } catch {
        return json({ error: "Login gagal" }, 500);
      }
    }

    if (path === "/api/auth/me" && method === "GET") {
      const user = await currentUser(request, env);
      if (!user) return json({ error: "Unauthorized" }, 401);
      return json({ success: true, user });
    }

    if (path === "/api/auth/logout" && method === "POST") {
      const token = bearer(request);
      if (token) {
        await env.DB.prepare(`
          UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP
          WHERE token_hash = ? AND revoked_at IS NULL
        `).bind(await sha256(token)).run();
      }
      return json({ success: true });
    }

    // Admin: daftar pengguna tanpa data password atau salt.
    if (path === "/api/admin/users" && method === "GET") {
      if (!await requireAdmin(request, env)) {
        return json({ error: "Admin only" }, 403);
      }

      const result = await env.DB.prepare(`
        SELECT id, username, email, role, status, created_at,
               access_expires_at
        FROM users ORDER BY created_at DESC
      `).all();

      return json({ success: true, users: result.results });
    }

    // Admin: aktifkan atau nonaktifkan akun user biasa.
    const userStatusMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/status$/i);
    if (userStatusMatch && method === "POST") {
      const admin = await requireAdmin(request, env);
      if (!admin) return json({ error: "Admin only" }, 403);

      const body = await readBody(request);
      const status = body?.status;
      const targetId = userStatusMatch[1];

      if (!["active", "disabled"].includes(status)) {
        return json({ error: "Status harus active atau disabled" }, 400);
      }
      if (targetId === admin.id) {
        return json({ error: "Admin tidak dapat menonaktifkan akunnya sendiri" }, 400);
      }

      const target = await env.DB.prepare(`
        SELECT id, role FROM users WHERE id = ?
      `).bind(targetId).first();

      if (!target) return json({ error: "Pengguna tidak ditemukan" }, 404);
      if (target.role === "admin") {
        return json({ error: "Perubahan status akun admin dilindungi" }, 403);
      }

      await env.DB.prepare(`
        UPDATE users SET status = ? WHERE id = ?
      `).bind(status, targetId).run();

      if (status === "disabled") {
        await env.DB.prepare(`
          UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND revoked_at IS NULL
        `).bind(targetId).run();
      }

      return json({ success: true, user_id: targetId, status });
    }

    // Admin: membuat undangan dan menentukan masa akses.
    if (path === "/api/admin/invitations" && method === "POST") {
      const admin = await requireAdmin(request, env);
      if (!admin) return json({ error: "Admin only" }, 403);

      const body = await readBody(request);
      const maxUses = Number(body?.max_uses ?? 1);
      const validityValue = Number(body?.validity_value ?? 30);
      const validityUnit = body?.validity_unit ?? "day";
      const accessValue = Number(body?.access_duration_value ?? 30);
      const accessUnit = body?.access_duration_unit ?? "day";
      const units = ["minute", "hour", "day", "week", "month", "year"];

      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100 ||
          !Number.isInteger(validityValue) || validityValue < 1 ||
          validityValue > 36500 || !units.includes(validityUnit) ||
          !Number.isInteger(accessValue) || accessValue < 1 ||
          accessValue > 36500 || !units.includes(accessUnit)) {
        return json({ error: "Durasi atau batas penggunaan tidak valid" }, 400);
      }

      const code = "25AI-" + randomToken(18);
      const id = crypto.randomUUID();
      const codeHash = await sha256(code);
      const expires = addDuration(validityValue, validityUnit);

      await env.DB.prepare(`
        INSERT INTO invitations
          (id, code_hash, created_by, max_uses, expires_at,
           access_duration_value, access_duration_unit)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, codeHash, admin.id, maxUses, expires, accessValue, accessUnit
      ).run();

      return json({
        success: true,
        invitation_code: code,
        max_uses: maxUses,
        validity_value: validityValue,
        validity_unit: validityUnit,
        access_duration_value: accessValue,
        access_duration_unit: accessUnit,
        expires_at: expires,
        warning: "Kode hanya ditampilkan sekarang. Simpan dengan aman."
      }, 201);
    }

    // Admin: mencabut undangan.
    const revokeMatch = path.match(/^\/api\/admin\/invitations\/([a-f0-9-]+)\/revoke$/i);
    if (revokeMatch && method === "POST") {
      if (!await requireAdmin(request, env)) {
        return json({ error: "Admin only" }, 403);
      }
      await env.DB.prepare(`
        UPDATE invitations SET revoked_at = CURRENT_TIMESTAMP WHERE id = ?
      `).bind(revokeMatch[1]).run();
      return json({ success: true });
    }

    // Semua job harus memiliki sesi pengguna aktif.
    if (path === "/api/jobs" && method === "POST") {
      const user = await currentUser(request, env);
      if (!user) return json({ error: "Login diperlukan" }, 401);

      const body = await readBody(request);
      const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
      const type = body?.type || "video";
      const sourceUrl = typeof body?.source_url === "string"
        ? body.source_url.trim() : "";

      if (sourceUrl) {
        let parsed;
        try {
          parsed = new URL(sourceUrl);
        } catch {
          return json({ error: "URL referensi tidak valid" }, 400);
        }

        const allowedHosts = [
          "youtube.com", "youtu.be", "instagram.com",
          "tiktok.com", "facebook.com", "fb.watch",
          "vimeo.com", "dailymotion.com"
        ];

        const hostAllowed = allowedHosts.some(host =>
          parsed.hostname === host ||
          parsed.hostname.endsWith("." + host)
        );

        if (
          parsed.protocol !== "https:" ||
          parsed.username || parsed.password ||
          !hostAllowed || sourceUrl.length > 2048
        ) {
          return json({ error: "Domain URL referensi tidak didukung" }, 400);
        }
      }

      if (!prompt || prompt.length > 5000) {
        return json({ error: "Prompt tidak valid" }, 400);
      }
      if (!["video", "image"].includes(type)) {
        return json({ error: "Jenis pekerjaan tidak valid" }, 400);
      }

      const id = crypto.randomUUID();
      try {
        await env.DB.prepare(`
          INSERT INTO jobs
            (id, type, prompt, status, user_id, source_url)
          VALUES (?, ?, ?, 'queued', ?, ?)
        `).bind(id, type, prompt, user.id, sourceUrl || null).run();

        return json({ success: true, id, status: "queued" }, 201);
      } catch {
        return json({ error: "Gagal menyimpan pekerjaan" }, 500);
      }
    }

    const statusMatch = path.match(/^\/api\/jobs\/([a-f0-9-]+)$/i);
    if (statusMatch && method === "GET") {
      const user = await currentUser(request, env);
      if (!user) return json({ error: "Login diperlukan" }, 401);

      const job = await env.DB.prepare(`
        SELECT id, type, prompt, source_url, status, result_url, error,
          created_at, updated_at, claimed_at, completed_at
        FROM jobs WHERE id = ? AND user_id = ?
      `).bind(statusMatch[1], user.id).first();

      if (!job) return json({ error: "Pekerjaan tidak ditemukan" }, 404);
      return json({ success: true, job });
    }

    // Colab tetap menggunakan token khusus.
    if (path === "/api/colab/next" && method === "GET") {
      if (!colabAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      try {
        const job = await env.DB.prepare(`
          UPDATE jobs
          SET status = 'processing',
              claimed_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = (
            SELECT id FROM jobs
            WHERE status = 'queued'
            ORDER BY created_at ASC LIMIT 1
          )
          AND status = 'queued'
          RETURNING id, type, prompt, source_url, created_at
        `).first();

        return json({ success: true, job: job || null });
      } catch {
        return json({ error: "Gagal mengambil antrean" }, 500);
      }
    }

    if (path === "/api/colab/complete" && method === "POST") {
      if (!colabAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const body = await readBody(request);
      if (typeof body?.id !== "string" ||
          typeof body?.result_url !== "string" ||
          !body.result_url.startsWith("https://")) {
        return json({ error: "ID atau URL hasil tidak valid" }, 400);
      }

      const result = await env.DB.prepare(`
        UPDATE jobs SET status = 'completed',
          result_url = ?, completed_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'processing'
      `).bind(body.result_url, body.id).run();

      if (!result.meta.changes) {
        return json({ error: "Pekerjaan tidak ditemukan atau bukan sedang diproses" }, 404);
      }
      return json({ success: true, status: "completed" });
    }

    if (path === "/api/colab/fail" && method === "POST") {
      if (!colabAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const body = await readBody(request);
      if (typeof body?.id !== "string") {
        return json({ error: "ID pekerjaan tidak valid" }, 400);
      }

      const message = typeof body.error === "string"
        ? body.error.slice(0, 1000) : "Render gagal";

      const result = await env.DB.prepare(`
        UPDATE jobs SET status = 'failed',
          error = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'processing'
      `).bind(message, body.id).run();

      if (!result.meta.changes) {
        return json({ error: "Pekerjaan tidak ditemukan" }, 404);
      }
      return json({ success: true, status: "failed" });
    }

    if (path.startsWith("/api/")) {
      return json({ error: "API tidak ditemukan" }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
