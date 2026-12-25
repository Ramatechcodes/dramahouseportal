const SESSION_SECONDS = 8 * 60 * 60;
const MAX_UPLOAD = 12 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg","image/png","image/webp","application/pdf","video/mp4","video/quicktime"]);
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {status, headers:{"content-type":"application/json; charset=utf-8", ...headers}});
const clean = v => String(v ?? "").trim();
const ref = p => p + "-" + [...crypto.getRandomValues(new Uint8Array(4))].map(x=>x.toString(16).padStart(2,"0")).join("").toUpperCase();
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const un64 = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function digest(s){return b64(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));}
async function hashPassword(password,saltText){
  const salt=saltText?un64(saltText):crypto.getRandomValues(new Uint8Array(16));
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:210000,hash:"SHA-256"},key,256);
  return "pbkdf2$210000$"+b64(salt)+"$"+b64(bits);
}
async function verifyPassword(password,stored){
  const p=String(stored||"").split("$"); if(p.length!==4||p[0]!=="pbkdf2")return false;
  return (await hashPassword(password,p[2])).split("$")[3]===p[3];
}
function cookie(request){
  for(const part of (request.headers.get("cookie")||"").split(";")){
    const [k,...v]=part.trim().split("="); if(k==="ijalo.sid")return v.join("=");
  } return "";
}
async function admin(request,env){
  const token=cookie(request); if(!token)return null;
  return await env.DB.prepare("SELECT admins.id,admins.name,admins.email FROM sessions JOIN admins ON admins.id=sessions.admin_id WHERE sessions.token_hash=? AND sessions.expires_at>?")
    .bind(await digest(token),new Date().toISOString()).first();
}
async function upload(file,env,isPublic=false){
  if(!file||typeof file.arrayBuffer!=="function"||!file.size)return null;
  if(file.size>MAX_UPLOAD)throw Error("File is too large. Maximum upload size is 12 MB.");
  if(!ALLOWED.has(file.type))throw Error("Unsupported file type. Use JPG, PNG, WEBP, PDF or MP4.");
  const ext=(file.name.split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"");
  const key=Date.now()+"-"+crypto.randomUUID()+"."+ext;
  await env.UPLOADS.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:file.type}});
  await env.DB.prepare("INSERT INTO uploads(object_key,content_type,is_public,created_at) VALUES(?,?,?,?)")
    .bind(key,file.type,isPublic?1:0,new Date().toISOString()).run();
  return key;
}
async function removeUpload(key,env){
  if(!key)return; await env.UPLOADS.delete(key);
  await env.DB.prepare("DELETE FROM uploads WHERE object_key=?").bind(key).run();
}
async function api(request,env,url){
  const p=url.pathname,m=request.method;
  if(p==="/api/health"&&m==="GET")return json({ok:true,service:"IJALO OOSHA portal",storage:"Cloudflare D1 + R2"});
  if(p==="/api/admin/setup"&&m==="POST"){
    if(!env.SETUP_TOKEN||request.headers.get("x-setup-token")!==env.SETUP_TOKEN)return json({error:"Invalid setup authorization."},401);
    const n=await env.DB.prepare("SELECT COUNT(*) AS n FROM admins").first();
    if(n.n)return json({error:"Manager account already exists. Setup is closed."},409);
    const b=await request.json(),name=clean(b.name),email=clean(b.email).toLowerCase(),password=String(b.password||"");
    if(!name||!/^\S+@\S+\.\S+$/.test(email)||password.length<12)return json({error:"Enter a name, valid email and password of at least 12 characters."},400);
    await env.DB.prepare("INSERT INTO admins(name,email,password_hash,created_at) VALUES(?,?,?,?)")
      .bind(name,email,await hashPassword(password),new Date().toISOString()).run();
    return json({ok:true,message:"Manager account created. Sign in at /admin."},201);
  }
  if(p==="/api/admin/login"&&m==="POST"){
    const b=await request.json(),email=clean(b.email).toLowerCase(),password=String(b.password||"");
    const u=await env.DB.prepare("SELECT id,name,email,password_hash FROM admins WHERE email=?").bind(email).first();
    if(!u||!(await verifyPassword(password,u.password_hash)))return json({error:"Incorrect email or password."},401);
    const token=b64(crypto.getRandomValues(new Uint8Array(32))),expires=new Date(Date.now()+SESSION_SECONDS*1000).toISOString();
    await env.DB.prepare("INSERT INTO sessions(token_hash,admin_id,expires_at,created_at) VALUES(?,?,?,?)")
      .bind(await digest(token),u.id,expires,new Date().toISOString()).run();
    return json({ok:true,admin:{name:u.name,email:u.email}},200,{"set-cookie":`ijalo.sid=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`});
  }
  if(p==="/api/admin/logout"&&m==="POST"){
    const t=cookie(request);if(t)await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(t)).run();
    return json({ok:true},200,{"set-cookie":"ijalo.sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"});
  }
  if(p==="/api/admin/me"&&m==="GET"){const a=await admin(request,env);return a?json(a):json({error:"Please sign in as an administrator."},401);}
  if(p==="/api/public/movies"&&m==="GET"){
    const {results=[]}=await env.DB.prepare("SELECT id,title,year,role_name,description,poster_path,trailer_url FROM movies ORDER BY id DESC").all();
    return json(results.map(x=>({...x,poster_url:x.poster_path?"/uploads/"+encodeURIComponent(x.poster_path):null})));
  }
  if(p==="/api/applications"&&m==="POST"){
    const f=await request.formData(),b=Object.fromEntries(f.entries());
    if(!clean(b.full_name)||!clean(b.phone)||!clean(b.mode)||b.consent!=="yes")return json({error:"Please complete the required fields and accept the consent statement."},400);
    if(b.dob&&new Date(b.dob)>new Date())return json({error:"Date of birth cannot be in the future."},400);
    const photo=await upload(f.get("photo"),env),video=await upload(f.get("intro_video"),env),r=ref("IJO-APP");
    await env.DB.prepare("INSERT INTO applications(reference,full_name,dob,gender,email,phone,whatsapp,address,state,mode,category,experience,languages,motivation,guardian_name,guardian_phone,photo_path,intro_video_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(r,clean(b.full_name),clean(b.dob),clean(b.gender),clean(b.email),clean(b.phone),clean(b.whatsapp),clean(b.address),clean(b.state),clean(b.mode),clean(b.category),clean(b.experience),clean(b.languages),clean(b.motivation),clean(b.guardian_name),clean(b.guardian_phone),photo,video,new Date().toISOString()).run();
    return json({ok:true,reference:r,message:"Your application has been received. Keep your reference number."},201);
  }
  const sm=p.match(/^\/api\/applications\/status\/([^/]+)$/);
  if(sm&&m==="GET"){
    const row=await env.DB.prepare("SELECT reference,full_name,status,admin_note,created_at FROM applications WHERE reference=?").bind(decodeURIComponent(sm[1]).toUpperCase()).first();
    return row?json(row):json({error:"No application found with that reference."},404);
  }
  if(p==="/api/bookings"&&m==="POST"){
    const f=await request.formData(),b=Object.fromEntries(f.entries()),required=["client_name","email","phone","category","event_date","location","description"];
    if(required.some(k=>!clean(b[k])))return json({error:"Please complete all required booking fields."},400);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(b.event_date)||b.event_date<new Date().toISOString().slice(0,10))return json({error:"Choose a valid date today or later."},400);
    const file=await upload(f.get("attachment"),env),r=ref("IJO-BOOK");
    await env.DB.prepare("INSERT INTO bookings(reference,client_name,organisation,email,phone,category,event_date,event_time,location,budget,description,attachment_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(r,clean(b.client_name),clean(b.organisation),clean(b.email),clean(b.phone),clean(b.category),clean(b.event_date),clean(b.event_time),clean(b.location),clean(b.budget),clean(b.description),file,new Date().toISOString()).run();
    return json({ok:true,reference:r,message:"Booking request submitted. It is pending manager confirmation."},201);
  }
  if(p==="/api/contact"&&m==="POST"){
    const b=await request.json();if(!clean(b.name)||!clean(b.message))return json({error:"Name and message are required."},400);
    await env.DB.prepare("INSERT INTO messages(name,email,message,created_at) VALUES(?,?,?,?)").bind(clean(b.name),clean(b.email),clean(b.message),new Date().toISOString()).run();
    return json({ok:true,message:"Message received. Thank you."},201);
  }
  const a=await admin(request,env);if(!a)return json({error:"Please sign in as an administrator."},401);
  if(p==="/api/admin/summary"&&m==="GET"){
    const count=async t=>(await env.DB.prepare("SELECT COUNT(*) AS n FROM "+t).first()).n;
    const [applications,bookings,movies,messages,pendingApplications,approvedApplications,pendingBookings,confirmedBookings]=await Promise.all([
      count("applications"),count("bookings"),count("movies"),count("messages"),
      env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE status='Pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM applications WHERE status='Approved'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status='Pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status='Confirmed'").first()
    ]);
    return json({applications,bookings,movies,messages,pendingApplications:pendingApplications.n,approvedApplications:approvedApplications.n,pendingBookings:pendingBookings.n,confirmedBookings:confirmedBookings.n});
  }
  if(p==="/api/admin/applications"&&m==="GET"){
    const {results=[]}=await env.DB.prepare("SELECT * FROM applications ORDER BY created_at DESC").all();
    return json(results.map(x=>({...x,photo_url:x.photo_path?"/uploads/"+encodeURIComponent(x.photo_path):null,intro_video_url:x.intro_video_path?"/uploads/"+encodeURIComponent(x.intro_video_path):null})));
  }
  let mt=p.match(/^\/api\/admin\/applications\/(\d+)$/);
  if(mt&&m==="PATCH"){
    const b=await request.json();if(!["Pending","Shortlisted","Approved","Rejected"].includes(b.status))return json({error:"Invalid application status."},400);
    const r=await env.DB.prepare("UPDATE applications SET status=?,admin_note=? WHERE id=?").bind(b.status,clean(b.admin_note),Number(mt[1])).run();
    return r.meta.changes?json({ok:true}):json({error:"Application not found."},404);
  }
  if(p==="/api/admin/bookings"&&m==="GET"){
    const {results=[]}=await env.DB.prepare("SELECT * FROM bookings ORDER BY event_date ASC,created_at DESC").all();
    return json(results.map(x=>({...x,attachment_url:x.attachment_path?"/uploads/"+encodeURIComponent(x.attachment_path):null})));
  }
  mt=p.match(/^\/api\/admin\/bookings\/(\d+)$/);
  if(mt&&m==="PATCH"){
    const b=await request.json();if(!["Pending","Confirmed","Declined","Reschedule requested","Completed"].includes(b.status))return json({error:"Invalid booking status."},400);
    const id=Number(mt[1]),cur=await env.DB.prepare("SELECT event_date FROM bookings WHERE id=?").bind(id).first();
    if(!cur)return json({error:"Booking not found."},404);
    if(b.status==="Confirmed"){const c=await env.DB.prepare("SELECT id FROM bookings WHERE event_date=? AND status='Confirmed' AND id<>?").bind(cur.event_date,id).first();if(c)return json({error:"Another booking is already confirmed on this date. Review the calendar before confirming."},409);}
    const r=await env.DB.prepare("UPDATE bookings SET status=?,admin_note=? WHERE id=?").bind(b.status,clean(b.admin_note),id).run();
    return r.meta.changes?json({ok:true}):json({error:"Booking not found."},404);
  }
  if(p==="/api/admin/movies"&&m==="POST"){
    const f=await request.formData(),b=Object.fromEntries(f.entries());if(!clean(b.title))return json({error:"Movie title is required."},400);
    const poster=await upload(f.get("poster"),env,true);
    const r=await env.DB.prepare("INSERT INTO movies(title,year,role_name,description,poster_path,trailer_url,created_at) VALUES(?,?,?,?,?,?,?)")
      .bind(clean(b.title),clean(b.year),clean(b.role_name),clean(b.description),poster,clean(b.trailer_url),new Date().toISOString()).run();
    return json({ok:true,id:r.meta.last_row_id},201);
  }
  mt=p.match(/^\/api\/admin\/movies\/(\d+)$/);
  if(mt&&m==="DELETE"){
    const row=await env.DB.prepare("SELECT poster_path FROM movies WHERE id=?").bind(Number(mt[1])).first();if(!row)return json({error:"Movie not found."},404);
    await env.DB.prepare("DELETE FROM movies WHERE id=?").bind(Number(mt[1])).run();if(row.poster_path)await removeUpload(row.poster_path,env);return json({ok:true});
  }
  if(p==="/api/admin/messages"&&m==="GET"){const {results=[]}=await env.DB.prepare("SELECT * FROM messages ORDER BY created_at DESC").all();return json(results);}
  return json({error:"API route not found."},404);
}
export default {
  async fetch(request,env){
    const url=new URL(request.url);
    try{
      if(url.pathname.startsWith("/api/"))return await api(request,env,url);
      if(url.pathname.startsWith("/uploads/")){
        const key=decodeURIComponent(url.pathname.slice(9));
        const row=await env.DB.prepare("SELECT is_public FROM uploads WHERE object_key=?").bind(key).first();
        if(!row)return new Response("Not found",{status:404});
        if(!row.is_public&&!await admin(request,env))return json({error:"Authentication required."},401);
        const obj=await env.UPLOADS.get(key);if(!obj)return new Response("Not found",{status:404});
        const h=new Headers();obj.writeHttpMetadata(h);h.set("etag",obj.httpEtag);h.set("cache-control",row.is_public?"public, max-age=3600":"private, no-store");
        return new Response(obj.body,{headers:h});
      }
      if(url.pathname==="/admin"||url.pathname==="/admin/")return env.ASSETS.fetch(new Request(new URL("/admin.html",request.url),request));
      return env.ASSETS.fetch(request);
    }catch(e){return json({error:e?.message||"Unexpected server error."},500);}
  }
};
