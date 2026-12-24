import { universalGenerate, extractGeneratedText } from "./worker/universal-adapter.js";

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


function modalAuthorized(request, env) {
  return Boolean(env.MODAL_TOKEN) &&
    safeEqual(bearer(request), env.MODAL_TOKEN);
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
           u.access_expires_at, u.plan_type, u.video_quota,
           u.videos_used, u.daily_usage_date, u.daily_videos_used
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
        SELECT id, access_duration_value, access_duration_unit,
               package_type, video_quota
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
            (id, username, email, password_hash, password_salt, role, status,
             access_expires_at, plan_type, video_quota)
          VALUES (?, ?, ?, ?, ?, 'user', 'active', ?, ?, ?)
        `).bind(
          id, username, email, hash, salt, accessExpires,
          invitation.package_type, invitation.video_quota
        ).run();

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
            status: user.status,
            access_expires_at: user.access_expires_at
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
               access_expires_at, plan_type, video_quota, videos_used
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


    // Admin: memperpanjang masa aktif akun pengguna.
    const renewalMatch = path.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/renew$/i);
    if (renewalMatch && method === "POST") {
      const admin = await requireAdmin(request, env);
      if (!admin) return json({ error: "Admin only" }, 403);

      const body = await readBody(request);
      const days = Number(body?.days);
      const targetId = renewalMatch[1];

      if (![30, 90, 180, 365].includes(days)) {
        return json({ error: "Durasi harus 30, 90, 180, atau 365 hari" }, 400);
      }
      if (targetId === admin.id) {
        return json({ error: "Admin tidak dapat memperpanjang akunnya sendiri melalui fitur ini" }, 400);
      }

      const target = await env.DB.prepare(`
        SELECT id, role, access_expires_at
        FROM users WHERE id = ?
      `).bind(targetId).first();

      if (!target) return json({ error: "Pengguna tidak ditemukan" }, 404);
      if (target.role === "admin") {
        return json({ error: "Akun admin tidak dapat diubah" }, 403);
      }

      const now = new Date();
      const oldExpiry = target.access_expires_at
        ? new Date(target.access_expires_at)
        : null;

      const base = oldExpiry &&
        !Number.isNaN(oldExpiry.getTime()) &&
        oldExpiry.getTime() > now.getTime()
          ? oldExpiry
          : now;

      const nextExpiry = new Date(base.getTime());
      nextExpiry.setUTCDate(nextExpiry.getUTCDate() + days);
      const newExpiry = nextExpiry.toISOString();
      const renewalId = crypto.randomUUID();

      // Ketiga perubahan dijalankan dalam satu batch D1.
      const results = await env.DB.batch([
        env.DB.prepare(`
          UPDATE users
          SET access_expires_at = ?, status = 'active'
          WHERE id = ? AND role != 'admin'
        `).bind(newExpiry, targetId),

        env.DB.prepare(`
          UPDATE sessions
          SET revoked_at = CURRENT_TIMESTAMP
          WHERE user_id = ? AND revoked_at IS NULL
        `).bind(targetId),

        env.DB.prepare(`
          INSERT INTO account_renewals
          (id, user_id, admin_id, days, previous_expires_at, new_expires_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(
          renewalId,
          targetId,
          admin.id,
          days,
          target.access_expires_at || null,
          newExpiry
        )
      ]);

      if (!results[0]?.meta?.changes) {
        return json({ error: "Perubahan akun gagal dilakukan" }, 409);
      }

      return json({
        success: true,
        message: "Masa aktif akun berhasil diperpanjang. Pengguna harus login kembali.",
        user_id: targetId,
        days,
        previous_expires_at: target.access_expires_at || null,
        access_expires_at: newExpiry,
        status: "active"
      });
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
      const packageType = body?.package_type ?? "premium";
      const videoQuota = Number(
        body?.video_quota ?? (packageType === "free" ? 0 : 1000000)
      );
      const units = ["minute", "hour", "day", "week", "month", "year"];

      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100 ||
          !Number.isInteger(validityValue) || validityValue < 1 ||
          validityValue > 36500 || !units.includes(validityUnit) ||
          !Number.isInteger(accessValue) || accessValue < 1 ||
          accessValue > 36500 || !units.includes(accessUnit) ||
          !["free", "premium", "premium_gold"].includes(packageType) ||
          !Number.isInteger(videoQuota) || videoQuota < 0 ||
          videoQuota > 1000000) {
        return json({ error: "Durasi atau batas penggunaan tidak valid" }, 400);
      }

      const code = "25AI-" + randomToken(18);
      const id = crypto.randomUUID();
      const codeHash = await sha256(code);
      const expires = addDuration(validityValue, validityUnit);

      await env.DB.prepare(`
        INSERT INTO invitations
          (id, code_hash, created_by, max_uses, expires_at,
           access_duration_value, access_duration_unit,
           package_type, video_quota)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        id, codeHash, admin.id, maxUses, expires, accessValue, accessUnit,
        packageType, videoQuota
      ).run();

      return json({
        success: true,
        invitation_code: code,
        max_uses: maxUses,
        validity_value: validityValue,
        validity_unit: validityUnit,
        access_duration_value: accessValue,
        access_duration_unit: accessUnit,
        package_type: packageType,
        video_quota: videoQuota,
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

    // 25AI AI Text Generator
    if (path === "/api/generate/text" && method === "POST") {
      const user = await currentUser(request, env);
      if (!user) return json({ error: "Login diperlukan" }, 401);

      const body = await readBody(request);
      const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
      if (!prompt || prompt.length > 12000) {
        return json({ error: "Instruksi cerita wajib diisi dan maksimal 12000 karakter" }, 400);
      }

      const generateRequest = new Request(request.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, type: "text" })
      });

      try {
        const result = await universalGenerate(generateRequest, env);
        const data = await result.json().catch(() => ({}));

        if (!result.ok) return json(data, result.status);

        const story = extractGeneratedText(data?.job?.result ?? data?.result ?? data);
        if (!story) {
          return json({
            error: "Provider menerima permintaan tetapi belum mengembalikan teks cerita. Periksa format respons atau dukungan polling provider.",
            provider: data?.selectedProvider || null
          }, 502);
        }

        if (story.length > 4500) {
          return json({ error: "Hasil cerita terlalu panjang. Maksimal 4500 karakter." }, 422);
        }

        return json({
          success: true,
          story,
          provider: data?.selectedProvider || null
        });
      } catch {
        return json({ error: "Generator cerita gagal diproses." }, 502);
      }
    }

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
      let deviceReservation = null;
      let accountReservation = false;
      const isVideo = type === "video";
      const isAdmin = user.role === "admin";

      const durationSeconds = isVideo
        ? Number(body?.duration_seconds ?? (user.plan_type === "free" ? 10 : 20))
        : null;

      const allowedDurations = isAdmin
        ? [10, 20, 30, 60, 180, 300, 600]
        : user.plan_type === "free" ? [10]
        : user.plan_type === "premium" ? [20, 30, 60]
        : user.plan_type === "premium_gold" ? [20, 30, 60, 180, 300, 600]
        : [];

      if (isVideo && (!Number.isInteger(durationSeconds) ||
          !allowedDurations.includes(durationSeconds))) {
        return json({ error: "Durasi video tidak sesuai dengan paket akun." }, 400);
      }

      try {
        if (isVideo && !isAdmin && user.plan_type === "free") {
          const deviceHash = typeof body?.device_hash === "string"
            ? body.device_hash.trim().toLowerCase() : "";

          if (!/^[a-f0-9]{64}$/.test(deviceHash)) {
            return json({ error: "Identitas perangkat tidak valid. Gunakan aplikasi 25AI resmi." }, 400);
          }

          deviceReservation = await env.DB.prepare(`
            INSERT INTO device_video_usage
              (device_hash, window_started_at, videos_used, updated_at)
            VALUES (?, CURRENT_TIMESTAMP, 1, CURRENT_TIMESTAMP)
            ON CONFLICT(device_hash) DO UPDATE SET
              videos_used = CASE
                WHEN datetime(device_video_usage.window_started_at, '+24 hours') <= CURRENT_TIMESTAMP
                THEN 1
                ELSE device_video_usage.videos_used + 1
              END,
              window_started_at = CASE
                WHEN datetime(device_video_usage.window_started_at, '+24 hours') <= CURRENT_TIMESTAMP
                THEN CURRENT_TIMESTAMP
                ELSE device_video_usage.window_started_at
              END,
              updated_at = CURRENT_TIMESTAMP
            WHERE datetime(device_video_usage.window_started_at, '+24 hours') <= CURRENT_TIMESTAMP
               OR device_video_usage.videos_used < 6
            RETURNING window_started_at
          `).bind(deviceHash).first();

          if (!deviceReservation) {
            const usage = await env.DB.prepare(`
              SELECT datetime(window_started_at, '+24 hours') AS resets_at
              FROM device_video_usage WHERE device_hash = ?
            `).bind(deviceHash).first();

            return json({
              error: "Batas Free tercapai: maksimal 6 video per perangkat dalam 24 jam.",
              resets_at: usage?.resets_at || null
            }, 429);
          }
        } else if (isVideo && !isAdmin) {
          if (!["premium", "premium_gold"].includes(user.plan_type)) {
            return json({ error: "Jenis paket akun tidak valid." }, 403);
          }

          const reserved = await env.DB.prepare(`
            UPDATE users
            SET videos_used = videos_used + 1
            WHERE id = ? AND videos_used < video_quota
            RETURNING id
          `).bind(user.id).first();

          if (!reserved) {
            return json({
              error: "Kuota video akun Anda sudah habis."
            }, 429);
          }
          accountReservation = true;
        }

        await env.DB.prepare(`
          INSERT INTO jobs
            (id, type, prompt, status, user_id, source_url, duration_seconds)
          VALUES (?, ?, ?, 'queued', ?, ?, ?)
        `).bind(id, type, prompt, user.id, sourceUrl || null, durationSeconds).run();

        return json({ success: true, id, status: "queued" }, 201);
      } catch (error) {
        if (deviceReservation) {
          const deviceHash = body.device_hash.trim().toLowerCase();
          await env.DB.prepare(`
            UPDATE device_video_usage
            SET videos_used = MAX(0, videos_used - 1),
                updated_at = CURRENT_TIMESTAMP
            WHERE device_hash = ? AND window_started_at = ?
          `).bind(deviceHash, deviceReservation.window_started_at).run().catch(() => {});
        }

        if (accountReservation) {
          await env.DB.prepare(`
            UPDATE users
            SET videos_used = MAX(0, videos_used - 1)
            WHERE id = ?
          `).bind(user.id).run().catch(() => {});
        }

        return json({ error: "Gagal menyimpan pekerjaan" }, 500);
      }
    }
    const statusMatch = path.match(/^\/api\/jobs\/([a-f0-9-]+)$/i);
    if (statusMatch && method === "GET") {
      const user = await currentUser(request, env);
      if (!user) return json({ error: "Login diperlukan" }, 401);

      const job = await env.DB.prepare(`
        SELECT id, type, prompt, source_url, duration_seconds, status, result_url, error,
          created_at, updated_at, claimed_at, completed_at
        FROM jobs WHERE id = ? AND user_id = ?
      `).bind(statusMatch[1], user.id).first();

      if (!job) return json({ error: "Pekerjaan tidak ditemukan" }, 404);
      return json({ success: true, job });
    }


    // Modal Engine 5: scheduler dengan lease dan retry.
    if (path === "/api/modal/next" && method === "GET") {
      if (!modalAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const workerId = url.searchParams.get("worker_id") || "";
      if (!/^[a-zA-Z0-9._-]{1,80}$/.test(workerId)) {
        return json({ error: "worker_id tidak valid" }, 400);
      }

      try {
        await env.DB.prepare(`
          UPDATE jobs
          SET status = 'failed',
              error = 'Lease kedaluwarsa; batas percobaan tercapai',
              last_error = 'Lease kedaluwarsa; batas percobaan tercapai',
              updated_at = CURRENT_TIMESTAMP,
              worker_id = NULL,
              lease_token = NULL,
              lease_expires_at = NULL
          WHERE status = 'processing'
            AND lease_expires_at IS NOT NULL
            AND datetime(lease_expires_at) <= CURRENT_TIMESTAMP
            AND attempts >= max_attempts
        `).run();

        const leaseToken = randomToken(32);
        const job = await env.DB.prepare(`
          UPDATE jobs
          SET status = 'processing',
              worker_id = ?,
              lease_token = ?,
              lease_expires_at = datetime('now', '+5 minutes'),
              heartbeat_at = CURRENT_TIMESTAMP,
              claimed_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP,
              attempts = attempts + 1
          WHERE id = (
            SELECT id FROM jobs
            WHERE attempts < max_attempts
              AND (
                status = 'queued'
                OR (
                  status = 'processing'
                  AND lease_expires_at IS NOT NULL
                  AND datetime(lease_expires_at) <= CURRENT_TIMESTAMP
                )
              )
            ORDER BY created_at ASC
            LIMIT 1
          )
          AND attempts < max_attempts
          AND (
            status = 'queued'
            OR (
              status = 'processing'
              AND lease_expires_at IS NOT NULL
              AND datetime(lease_expires_at) <= CURRENT_TIMESTAMP
            )
          )
          RETURNING id, type, prompt, source_url, duration_seconds,
                    attempts, max_attempts, lease_token,
                    lease_expires_at, created_at
        `).bind(workerId, leaseToken).first();

        return json({ success: true, job: job || null });
      } catch {
        return json({ error: "Gagal mengambil antrean Modal" }, 500);
      }
    }

    if (path === "/api/modal/heartbeat" && method === "POST") {
      if (!modalAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const body = await readBody(request);
      if (!body || typeof body.id !== "string" ||
          typeof body.worker_id !== "string" ||
          typeof body.lease_token !== "string") {
        return json({ error: "Data heartbeat tidak lengkap" }, 400);
      }

      const result = await env.DB.prepare(`
        UPDATE jobs
        SET heartbeat_at = CURRENT_TIMESTAMP,
            lease_expires_at = datetime('now', '+5 minutes'),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'processing'
          AND worker_id = ? AND lease_token = ?
          AND lease_expires_at IS NOT NULL
          AND datetime(lease_expires_at) > CURRENT_TIMESTAMP
      `).bind(body.id, body.worker_id, body.lease_token).run();

      if (!result.meta.changes) {
        return json({ error: "Lease tidak valid atau sudah kedaluwarsa" }, 409);
      }
      return json({ success: true, lease_minutes: 5 });
    }

    if (path === "/api/modal/complete" && method === "POST") {
      if (!modalAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const body = await readBody(request);
      if (!body || typeof body.id !== "string" ||
          typeof body.worker_id !== "string" ||
          typeof body.lease_token !== "string" ||
          typeof body.result_url !== "string") {
        return json({ error: "Data penyelesaian tidak lengkap" }, 400);
      }

      let resultUrl;
      try {
        resultUrl = new URL(body.result_url);
      } catch {
        return json({ error: "URL hasil tidak valid" }, 400);
      }
      if (resultUrl.protocol !== "https:") {
        return json({ error: "URL hasil harus HTTPS" }, 400);
      }

      const result = await env.DB.prepare(`
        UPDATE jobs
        SET status = 'completed',
            result_url = ?,
            error = NULL,
            completed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP,
            worker_id = NULL,
            lease_token = NULL,
            lease_expires_at = NULL
        WHERE id = ? AND status = 'processing'
          AND worker_id = ? AND lease_token = ?
          AND lease_expires_at IS NOT NULL
          AND datetime(lease_expires_at) > CURRENT_TIMESTAMP
      `).bind(
        body.result_url, body.id, body.worker_id, body.lease_token
      ).run();

      if (!result.meta.changes) {
        return json({ error: "Lease tidak cocok; hasil ditolak" }, 409);
      }
      return json({ success: true, status: "completed" });
    }

    if (path === "/api/modal/fail" && method === "POST") {
      if (!modalAuthorized(request, env)) {
        return json({ error: "Unauthorized" }, 401);
      }

      const body = await readBody(request);
      if (!body || typeof body.id !== "string" ||
          typeof body.worker_id !== "string" ||
          typeof body.lease_token !== "string") {
        return json({ error: "Data kegagalan tidak lengkap" }, 400);
      }

      const message = typeof body.error === "string"
        ? body.error.slice(0, 1000) : "Render Engine 5 gagal";

      const result = await env.DB.prepare(`
        UPDATE jobs
        SET status = CASE
              WHEN attempts >= max_attempts THEN 'failed'
              ELSE 'queued'
            END,
            error = ?,
            last_error = ?,
            updated_at = CURRENT_TIMESTAMP,
            worker_id = NULL,
            lease_token = NULL,
            lease_expires_at = NULL
        WHERE id = ? AND status = 'processing'
          AND worker_id = ? AND lease_token = ?
          AND lease_expires_at IS NOT NULL
          AND datetime(lease_expires_at) > CURRENT_TIMESTAMP
        RETURNING status
      `).bind(
        message, message, body.id, body.worker_id, body.lease_token
      ).first();

      if (!result) {
        return json({ error: "Lease tidak cocok atau job tidak aktif" }, 409);
      }
      return json({ success: true, status: result.status, retry_allowed: result.status === "queued" });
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
          RETURNING id, type, prompt, source_url, duration_seconds, created_at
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
