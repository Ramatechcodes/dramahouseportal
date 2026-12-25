
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_UPLOAD = 12 * 1024 * 1024;
const POSTER_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers }
  });

const clean = v => String(v ?? "").trim();

const ref = p =>
  p + "-" + [...crypto.getRandomValues(new Uint8Array(4))]
    .map(x => x.toString(16).padStart(2, "0"))
    .join("").toUpperCase();

const b64 = a =>
  btoa(String.fromCharCode(...new Uint8Array(a)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/,"");

const un64 = s =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function digest(s) {
  return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

async function hashPassword(password, saltText) {
  const salt = saltText ? un64(saltText) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" },
    key, 256
  );
  return "pbkdf2$210000$" + b64(salt) + "$" + b64(bits);
}

async function verifyPassword(password, stored) {
  const p = String(stored || "").split("$");
  if (p.length !== 4 || p[0] !== "pbkdf2") return false;
  return (await hashPassword(password, p[2])).split("$")[3] === p[3];
}

function cookie(request) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === "ijalo.sid") return v.join("=");
  }
  return "";
}

async function admin(request, env) {
  const token = cookie(request);
  if (!token) return null;

  return await env.DB.prepare(
    "SELECT admins.id,admins.name,admins.email FROM sessions JOIN admins ON admins.id=sessions.admin_id WHERE sessions.token_hash=? AND sessions.expires_at>?"
  ).bind(await digest(token), new Date().toISOString()).first();
}

function hasFile(value) {
  return value && typeof value.arrayBuffer === "function" && value.size > 0;
}

function rejectPrivateUploads(form, fields) {
  for (const field of fields) {
    if (hasFile(form.get(field))) {
      throw new Error(
        "File attachments are temporarily unavailable. Please submit the form without an attachment."
      );
    }
  }
}

function posterInfo(value) {
  if (!value) return null;
  try {
    const data = JSON.parse(value);
    if (data && typeof data.secure_url === "string" &&
        typeof data.public_id === "string") return data;
  } catch {}
  return null;
}

async function sha1Hex(value) {
  const hash = await crypto.subtle.digest(
    "SHA-1", new TextEncoder().encode(value)
  );
  return [...new Uint8Array(hash)]
    .map(x => x.toString(16).padStart(2, "0")).join("");
}

function cloudinaryConfig(env) {
  const cloud = clean(env.CLOUDINARY_CLOUD_NAME);
  const key = clean(env.CLOUDINARY_API_KEY);
  const secret = clean(env.CLOUDINARY_API_SECRET);

  if (!cloud || !key || !secret) {
    throw new Error("Cloudinary is not fully configured. Check Worker secrets.");
  }

  return { cloud, key, secret };
}

async function cloudinaryUpload(file, env) {
  if (!hasFile(file)) return null;

  if (file.size > MAX_UPLOAD) {
    throw new Error("Poster is too large. Maximum size is 12 MB.");
  }

  if (!POSTER_TYPES.has(file.type)) {
    throw new Error("Poster must be a JPG, PNG or WEBP image.");
  }

  const { cloud, key, secret } = cloudinaryConfig(env);
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = "ijalo-oosha/movie-posters";

  const signature = await sha1Hex(
    `folder=${folder}&timestamp=${timestamp}${secret}`
  );

  const body = new FormData();
  body.append("file", file, file.name || "poster");
  body.append("api_key", key);
  body.append("timestamp", String(timestamp));
  body.append("folder", folder);
  body.append("signature", signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${cloud}/image/upload`,
    { method: "POST", body }
  );

  const result = await response.json();

  if (!response.ok || !result.secure_url || !result.public_id) {
    console.error("Cloudinary upload failed:", result);
    throw new Error("Cloudinary could not upload the movie poster.");
  }

  return JSON.stringify({
    secure_url: result.secure_url,
    public_id: result.public_id,
    resource_type: "image"
  });
}

async function cloudinaryDelete(value, env) {
  const info = posterInfo(value);
  if (!info) return;

  const { cloud, key, secret } = cloudinaryConfig(env);
  const timestamp = Math.floor(Date.now() / 1000);

  const signature = await sha1Hex(
    `public_id=${info.public_id}&timestamp=${timestamp}${secret}`
  );

  const body = new FormData();
  body.append("public_id", info.public_id);
  body.append("api_key", key);
  body.append("timestamp", String(timestamp));
  body.append("signature", signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${cloud}/image/destroy`,
    { method: "POST", body }
  );

  const result = await response.json();

  if (!response.ok || !["ok", "not found"].includes(result.result)) {
    console.error("Cloudinary delete failed:", result);
    throw new Error("Could not delete the movie poster from Cloudinary.");
  }
}

async function api(request, env, url) {
  const p = url.pathname;
  const m = request.method;

  if (p === "/api/health" && m === "GET") {
    return json({
      ok: true,
      service: "IJALO OOSHA portal",
      storage: "Cloudflare D1 + Cloudinary movie posters"
    });
  }

  if (p === "/api/admin/setup" && m === "POST") {
    if (!env.SETUP_TOKEN ||
        request.headers.get("x-setup-token") !== env.SETUP_TOKEN) {
      return json({ error: "Invalid setup authorization." }, 401);
    }

    const n = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM admins"
    ).first();

    if (n.n) {
      return json({ error: "Manager account already exists. Setup is closed." }, 409);
    }

    const b = await request.json();
    const name = clean(b.name);
    const email = clean(b.email).toLowerCase();
    const password = String(b.password || "");

    if (!name || !/^\S+@\S+\.\S+$/.test(email) || password.length < 12) {
      return json({
        error: "Enter a name, valid email and password of at least 12 characters."
      }, 400);
    }

    await env.DB.prepare(
      "INSERT INTO admins(name,email,password_hash,created_at) VALUES(?,?,?,?)"
    ).bind(name, email, await hashPassword(password), new Date().toISOString()).run();

    return json({
      ok: true,
      message: "Manager account created. Sign in at /admin."
    }, 201);
  }

  if (p === "/api/admin/login" && m === "POST") {
    const b = await request.json();
    const email = clean(b.email).toLowerCase();
    const password = String(b.password || "");

    const u = await env.DB.prepare(
      "SELECT id,name,email,password_hash FROM admins WHERE email=?"
    ).bind(email).first();

    if (!u || !(await verifyPassword(password, u.password_hash))) {
      return json({ error: "Incorrect email or password." }, 401);
    }

    const token = b64(crypto.getRandomValues(new Uint8Array(32)));
    const expires = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();

    await env.DB.prepare(
      "INSERT INTO sessions(token_hash,admin_id,expires_at,created_at) VALUES(?,?,?,?)"
    ).bind(
      await digest(token), u.id, expires, new Date().toISOString()
    ).run();

    return json(
      { ok: true, admin: { name: u.name, email: u.email } },
      200,
      {
        "set-cookie": `ijalo.sid=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`
      }
    );
  }

  if (p === "/api/admin/logout" && m === "POST") {
    const t = cookie(request);
    if (t) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?")
        .bind(await digest(t)).run();
    }

    return json({ ok: true }, 200, {
      "set-cookie": "ijalo.sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"
    });
  }

  if (p === "/api/admin/me" && m === "GET") {
    const a = await admin(request, env);
    return a ? json(a) : json({ error: "Please sign in as an administrator." }, 401);
  }

  if (p === "/api/public/movies" && m === "GET") {
    const { results = [] } = await env.DB.prepare(
      "SELECT id,title,year,role_name,description,poster_path,trailer_url FROM movies ORDER BY id DESC"
    ).all();

    return json(results.map(x => {
      const poster = posterInfo(x.poster_path);
      return { ...x, poster_url: poster ? poster.secure_url : null };
    }));
  }

  if (p === "/api/applications" && m === "POST") {
    const f = await request.formData();
    const b = Object.fromEntries(f.entries());

    if (!clean(b.full_name) || !clean(b.phone) ||
        !clean(b.mode) || b.consent !== "yes") {
      return json({
        error: "Please complete the required fields and accept the consent statement."
      }, 400);
    }

    if (b.dob && new Date(b.dob) > new Date()) {
      return json({ error: "Date of birth cannot be in the future." }, 400);
    }

    rejectPrivateUploads(f, ["photo", "intro_video"]);

    const r = ref("IJO-APP");

    await env.DB.prepare(
      "INSERT INTO applications(reference,full_name,dob,gender,email,phone,whatsapp,address,state,mode,category,experience,languages,motivation,guardian_name,guardian_phone,photo_path,intro_video_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      r, clean(b.full_name), clean(b.dob), clean(b.gender),
      clean(b.email), clean(b.phone), clean(b.whatsapp),
      clean(b.address), clean(b.state), clean(b.mode),
      clean(b.category), clean(b.experience), clean(b.languages),
      clean(b.motivation), clean(b.guardian_name), clean(b.guardian_phone),
      null, null, new Date().toISOString()
    ).run();

    return json({
      ok: true,
      reference: r,
      message: "Your application has been received. Keep your reference number."
    }, 201);
  }

  const sm = p.match(/^\/api\/applications\/status\/([^/]+)$/);

  if (sm && m === "GET") {
    const row = await env.DB.prepare(
      "SELECT reference,full_name,status,admin_note,created_at FROM applications WHERE reference=?"
    ).bind(decodeURIComponent(sm[1]).toUpperCase()).first();

    return row ? json(row) :
      json({ error: "No application found with that reference." }, 404);
  }

  if (p === "/api/bookings" && m === "POST") {
    const f = await request.formData();
    const b = Object.fromEntries(f.entries());
    const required = [
      "client_name", "email", "phone", "category",
      "event_date", "location", "description"
    ];

    if (required.some(k => !clean(b[k]))) {
      return json({ error: "Please complete all required booking fields." }, 400);
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.event_date) ||
        b.event_date < new Date().toISOString().slice(0, 10)) {
      return json({ error: "Choose a valid date today or later." }, 400);
    }

    rejectPrivateUploads(f, ["attachment"]);

    const r = ref("IJO-BOOK");

    await env.DB.prepare(
      "INSERT INTO bookings(reference,client_name,organisation,email,phone,category,event_date,event_time,location,budget,description,attachment_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      r, clean(b.client_name), clean(b.organisation), clean(b.email),
      clean(b.phone), clean(b.category), clean(b.event_date),
      clean(b.event_time), clean(b.location), clean(b.budget),
      clean(b.description), null, new Date().toISOString()
    ).run();

    return json({
      ok: true,
      reference: r,
      message: "Booking request submitted. It is pending manager confirmation."
    }, 201);
  }

  if (p === "/api/contact" && m === "POST") {
    const b = await request.json();

    if (!clean(b.name) || !clean(b.message)) {
      return json({ error: "Name and message are required." }, 400);
    }

    await env.DB.prepare(
      "INSERT INTO messages(name,email,message,created_at) VALUES(?,?,?,?)"
    ).bind(
      clean(b.name), clean(b.email), clean(b.message), new Date().toISOString()
    ).run();

    return json({ ok: true, message: "Message received. Thank you." }, 201);
  }

  const a = await admin(request, env);
  if (!a) return json({ error: "Please sign in as an administrator." }, 401);

  if (p === "/api/admin/summary" && m === "GET") {
    const count = async t =>
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM " + t).first()).n;

    const [
      applications, bookings, movies, messages,
      pendingApplications, approvedApplications,
      pendingBookings, confirmedBookings
    ] = await Promise.all([
      count("applications"),
      count("bookings"),
      count("movies"),
      count("messages"),
      env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE status='Pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE status='Approved'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status='Pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status='Confirmed'").first()
    ]);

    return json({
      applications, bookings, movies, messages,
      pendingApplications: pendingApplications.n,
      approvedApplications: approvedApplications.n,
      pendingBookings: pendingBookings.n,
      confirmedBookings: confirmedBookings.n
    });
  }

  if (p === "/api/admin/applications" && m === "GET") {
    const { results = [] } = await env.DB.prepare(
      "SELECT * FROM applications ORDER BY created_at DESC"
    ).all();

    return json(results.map(x => ({
      ...x,
      photo_url: null,
      intro_video_url: null
    })));
  }

  let mt = p.match(/^\/api\/admin\/applications\/(\d+)$/);

  if (mt && m === "PATCH") {
    const b = await request.json();

    if (!["Pending", "Shortlisted", "Approved", "Rejected"].includes(b.status)) {
      return json({ error: "Invalid application status." }, 400);
    }

    const r = await env.DB.prepare(
      "UPDATE applications SET status=?,admin_note=? WHERE id=?"
    ).bind(b.status, clean(b.admin_note), Number(mt[1])).run();

    return r.meta.changes ? json({ ok: true }) :
      json({ error: "Application not found." }, 404);
  }

  if (p === "/api/admin/bookings" && m === "GET") {
    const { results = [] } = await env.DB.prepare(
      "SELECT * FROM bookings ORDER BY event_date ASC,created_at DESC"
    ).all();

    return json(results.map(x => ({ ...x, attachment_url: null })));
  }

  mt = p.match(/^\/api\/admin\/bookings\/(\d+)$/);

  if (mt && m === "PATCH") {
    const b = await request.json();

    if (![
      "Pending", "Confirmed", "Declined",
      "Reschedule requested", "Completed"
    ].includes(b.status)) {
      return json({ error: "Invalid booking status." }, 400);
    }

    const id = Number(mt[1]);
    const cur = await env.DB.prepare(
      "SELECT event_date FROM bookings WHERE id=?"
    ).bind(id).first();

    if (!cur) return json({ error: "Booking not found." }, 404);

    if (b.status === "Confirmed") {
      const c = await env.DB.prepare(
        "SELECT id FROM bookings WHERE event_date=? AND status='Confirmed' AND id<>?"
      ).bind(cur.event_date, id).first();

      if (c) {
        return json({
          error: "Another booking is already confirmed on this date. Review the calendar before confirming."
        }, 409);
      }
    }

    const r = await env.DB.prepare(
      "UPDATE bookings SET status=?,admin_note=? WHERE id=?"
    ).bind(b.status, clean(b.admin_note), id).run();

    return r.meta.changes ? json({ ok: true }) :
      json({ error: "Booking not found." }, 404);
  }

  if (p === "/api/admin/movies" && m === "POST") {
    const f = await request.formData();
    const b = Object.fromEntries(f.entries());

    if (!clean(b.title)) {
      return json({ error: "Movie title is required." }, 400);
    }

    const poster = await cloudinaryUpload(f.get("poster"), env);

    const r = await env.DB.prepare(
      "INSERT INTO movies(title,year,role_name,description,poster_path,trailer_url,created_at) VALUES(?,?,?,?,?,?,?)"
    ).bind(
      clean(b.title), clean(b.year), clean(b.role_name),
      clean(b.description), poster, clean(b.trailer_url),
      new Date().toISOString()
    ).run();

    return json({ ok: true, id: r.meta.last_row_id }, 201);
  }

  mt = p.match(/^\/api\/admin\/movies\/(\d+)$/);

  if (mt && m === "DELETE") {
    const row = await env.DB.prepare(
      "SELECT poster_path FROM movies WHERE id=?"
    ).bind(Number(mt[1])).first();

    if (!row) return json({ error: "Movie not found." }, 404);

    // Delete the Cloudinary poster first. Keep the D1 movie record if
    // Cloudinary deletion fails, so the manager can retry safely.
    await cloudinaryDelete(row.poster_path, env);

    await env.DB.prepare(
      "DELETE FROM movies WHERE id=?"
    ).bind(Number(mt[1])).run();

    return json({ ok: true });
  }

  if (p === "/api/admin/messages" && m === "GET") {
    const { results = [] } = await env.DB.prepare(
      "SELECT * FROM messages ORDER BY created_at DESC"
    ).all();

    return json(results);
  }

  return json({ error: "API route not found." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (url.pathname.startsWith("/api/")) {
        return await api(request, env, url);
      }

      // Old R2 uploads are no longer served by this Worker.
      if (url.pathname.startsWith("/uploads/")) {
        return new Response(
          "This legacy upload is unavailable. New movie posters use Cloudinary.",
          { status: 410 }
        );
      }
      if (url.pathname === "/") {
  return env.ASSETS.fetch(
    new Request(new URL("/index.html", request.url), request)
  );
}

      if (url.pathname === "/admin" || url.pathname === "/admin/") {
        return env.ASSETS.fetch(
          new Request(new URL("/admin.html", request.url), request)
        );
      }

      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error("Worker error:", e);
      return json({ error: e?.message || "Unexpected server error." }, 500);
    }
  }
};
