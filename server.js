require("dotenv").config();
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const uploadDir = path.join(ROOT, "uploads");
const dataDir = path.join(ROOT, "data");
fs.mkdirSync(uploadDir, {recursive:true});
fs.mkdirSync(dataDir, {recursive:true});

const db = new Database(path.join(dataDir, "ijalo-portal.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS admins (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS applications (
 id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT UNIQUE NOT NULL,
 full_name TEXT NOT NULL, dob TEXT, gender TEXT, email TEXT, phone TEXT NOT NULL,
 whatsapp TEXT, address TEXT, state TEXT, mode TEXT NOT NULL, category TEXT,
 experience TEXT, languages TEXT, motivation TEXT, guardian_name TEXT, guardian_phone TEXT,
 photo_path TEXT, intro_video_path TEXT, status TEXT DEFAULT 'Pending',
 admin_note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS bookings (
 id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT UNIQUE NOT NULL,
 client_name TEXT NOT NULL, organisation TEXT, email TEXT NOT NULL, phone TEXT NOT NULL,
 category TEXT NOT NULL, event_date TEXT NOT NULL, event_time TEXT, location TEXT NOT NULL,
 budget TEXT, description TEXT NOT NULL, attachment_path TEXT,
 status TEXT DEFAULT 'Pending', admin_note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS movies (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, year TEXT, role_name TEXT,
 description TEXT, poster_path TEXT, trailer_url TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT, message TEXT NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);
const adminEmail = (process.env.ADMIN_EMAIL || "manager@example.com").toLowerCase();
const existing = db.prepare("SELECT id FROM admins WHERE email=?").get(adminEmail);
if (!existing) {
  const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD || "ChangeThisPassword123!", 12);
  db.prepare("INSERT INTO admins(name,email,password_hash) VALUES(?,?,?)")
    .run(process.env.ADMIN_NAME || "Manager", adminEmail, hash);
}

app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"2mb"}));
app.use(express.urlencoded({extended:true}));
app.use(session({
  name:"ijalo.sid", secret:process.env.SESSION_SECRET || "development-only-change-me",
  resave:false, saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:8*60*60*1000}
}));
app.use("/api/", rateLimit({windowMs:15*60*1000,limit:120,standardHeaders:true,legacyHeaders:false}));
app.use(express.static(path.join(ROOT,"public")));
app.use("/uploads", express.static(uploadDir));

const storage = multer.diskStorage({
  destination:(_,__,cb)=>cb(null,uploadDir),
  filename:(_,file,cb)=>cb(null,Date.now()+"-"+crypto.randomBytes(5).toString("hex")+path.extname(file.originalname).toLowerCase())
});
const allowed = new Set(["image/jpeg","image/png","image/webp","application/pdf","video/mp4","video/quicktime"]);
const upload = multer({
  storage, limits:{fileSize:(Number(process.env.MAX_UPLOAD_MB)||12)*1024*1024},
  fileFilter:(_,file,cb)=>allowed.has(file.mimetype)?cb(null,true):cb(new Error("Unsupported file type. Use JPG, PNG, WEBP, PDF or MP4."))
});
const fileUrl = f => f ? "/uploads/"+path.basename(f) : null;
const makeRef = prefix => prefix+"-"+crypto.randomBytes(4).toString("hex").toUpperCase();
const clean = value => String(value || "").trim();
const requireAdmin = (req,res,next) => req.session.admin ? next() : res.status(401).json({error:"Please sign in as an administrator."});

app.get("/api/health",(_,res)=>res.json({ok:true,service:"IJALO OOSHA portal"}));
app.get("/api/public/movies",(_,res)=>{
  const rows=db.prepare("SELECT id,title,year,role_name,description,poster_path,trailer_url FROM movies ORDER BY id DESC").all();
  res.json(rows.map(x=>({...x,poster_url:fileUrl(x.poster_path)})));
});
app.post("/api/applications",upload.fields([{name:"photo",maxCount:1},{name:"intro_video",maxCount:1}]),(req,res)=>{
  const b=req.body;
  if(!clean(b.full_name)||!clean(b.phone)||!clean(b.mode)||b.consent!=="yes")
    return res.status(400).json({error:"Please complete the required fields and accept the consent statement."});
  if(b.dob && new Date(b.dob)>new Date()) return res.status(400).json({error:"Date of birth cannot be in the future."});
  const ref=makeRef("IJO-APP");
  const photo=req.files?.photo?.[0]?.filename || null;
  const video=req.files?.intro_video?.[0]?.filename || null;
  db.prepare(`INSERT INTO applications(reference,full_name,dob,gender,email,phone,whatsapp,address,state,mode,category,experience,languages,motivation,guardian_name,guardian_phone,photo_path,intro_video_path)
  VALUES(@reference,@full_name,@dob,@gender,@email,@phone,@whatsapp,@address,@state,@mode,@category,@experience,@languages,@motivation,@guardian_name,@guardian_phone,@photo_path,@intro_video_path)`).run({
    reference:ref,full_name:clean(b.full_name),dob:clean(b.dob),gender:clean(b.gender),email:clean(b.email),phone:clean(b.phone),
    whatsapp:clean(b.whatsapp),address:clean(b.address),state:clean(b.state),mode:clean(b.mode),category:clean(b.category),
    experience:clean(b.experience),languages:clean(b.languages),motivation:clean(b.motivation),guardian_name:clean(b.guardian_name),
    guardian_phone:clean(b.guardian_phone),photo_path:photo,intro_video_path:video
  });
  res.status(201).json({ok:true,reference:ref,message:"Your application has been received. Keep your reference number."});
});
app.get("/api/applications/status/:reference",(req,res)=>{
  const row=db.prepare("SELECT reference,full_name,status,admin_note,created_at FROM applications WHERE reference=?").get(clean(req.params.reference).toUpperCase());
  if(!row) return res.status(404).json({error:"No application found with that reference."});
  res.json(row);
});
app.post("/api/bookings",upload.single("attachment"),(req,res)=>{
  const b=req.body;
  const required=["client_name","email","phone","category","event_date","location","description"];
  if(required.some(k=>!clean(b[k]))) return res.status(400).json({error:"Please complete all required booking fields."});
  if(!/^\d{4}-\d{2}-\d{2}$/.test(b.event_date) || b.event_date < new Date().toISOString().slice(0,10))
    return res.status(400).json({error:"Choose a valid date today or later."});
  const ref=makeRef("IJO-BOOK");
  db.prepare(`INSERT INTO bookings(reference,client_name,organisation,email,phone,category,event_date,event_time,location,budget,description,attachment_path)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(ref,clean(b.client_name),clean(b.organisation),clean(b.email),clean(b.phone),clean(b.category),
  clean(b.event_date),clean(b.event_time),clean(b.location),clean(b.budget),clean(b.description),req.file?.filename||null);
  res.status(201).json({ok:true,reference:ref,message:"Booking request submitted. It is pending manager confirmation."});
});
app.post("/api/contact",(req,res)=>{
  const {name,email,message}=req.body||{};
  if(!clean(name)||!clean(message)) return res.status(400).json({error:"Name and message are required."});
  db.prepare("INSERT INTO messages(name,email,message) VALUES(?,?,?)").run(clean(name),clean(email),clean(message));
  res.status(201).json({ok:true,message:"Message received. Thank you."});
});

app.post("/api/admin/login",(req,res)=>{
  const email=clean(req.body.email).toLowerCase(), password=String(req.body.password||"");
  const user=db.prepare("SELECT id,name,email,password_hash FROM admins WHERE email=?").get(email);
  if(!user || !bcrypt.compareSync(password,user.password_hash)) return res.status(401).json({error:"Incorrect email or password."});
  req.session.regenerate(err=>{
    if(err) return res.status(500).json({error:"Could not start a secure session."});
    req.session.admin={id:user.id,name:user.name,email:user.email};
    res.json({ok:true,admin:{name:user.name,email:user.email}});
  });
});
app.post("/api/admin/logout",requireAdmin,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/admin/me",requireAdmin,(req,res)=>res.json(req.session.admin));
app.get("/api/admin/summary",requireAdmin,(_,res)=>{
  const count=(table,where="")=>db.prepare(`SELECT COUNT(*) n FROM ${table} ${where}`).get().n;
  res.json({applications:count("applications"),pendingApplications:count("applications","WHERE status='Pending'"),
    approvedApplications:count("applications","WHERE status='Approved'"),bookings:count("bookings"),
    pendingBookings:count("bookings","WHERE status='Pending'"),confirmedBookings:count("bookings","WHERE status='Confirmed'"),
    movies:count("movies"),messages:count("messages")});
});
app.get("/api/admin/applications",requireAdmin,(req,res)=>{
  const rows=db.prepare("SELECT * FROM applications ORDER BY created_at DESC").all();
  res.json(rows.map(x=>({...x,photo_url:fileUrl(x.photo_path),intro_video_url:fileUrl(x.intro_video_path)})));
});
app.patch("/api/admin/applications/:id",requireAdmin,(req,res)=>{
  const {status,admin_note}=req.body||{};
  if(!["Pending","Shortlisted","Approved","Rejected"].includes(status)) return res.status(400).json({error:"Invalid application status."});
  const result=db.prepare("UPDATE applications SET status=?,admin_note=? WHERE id=?").run(status,clean(admin_note),req.params.id);
  if(!result.changes) return res.status(404).json({error:"Application not found."});
  res.json({ok:true});
});
app.get("/api/admin/bookings",requireAdmin,(req,res)=>res.json(db.prepare("SELECT * FROM bookings ORDER BY event_date ASC,created_at DESC").all().map(x=>({...x,attachment_url:fileUrl(x.attachment_path)}))));
app.patch("/api/admin/bookings/:id",requireAdmin,(req,res)=>{
  const {status,admin_note}=req.body||{};
  if(!["Pending","Confirmed","Declined","Reschedule requested","Completed"].includes(status)) return res.status(400).json({error:"Invalid booking status."});
  if(status==="Confirmed"){
    const current=db.prepare("SELECT event_date FROM bookings WHERE id=?").get(req.params.id);
    if(!current) return res.status(404).json({error:"Booking not found."});
    const conflict=db.prepare("SELECT id FROM bookings WHERE event_date=? AND status='Confirmed' AND id<>?").get(current.event_date,req.params.id);
    if(conflict) return res.status(409).json({error:"Another booking is already confirmed on this date. Review the calendar before confirming."});
  }
  const result=db.prepare("UPDATE bookings SET status=?,admin_note=? WHERE id=?").run(status,clean(admin_note),req.params.id);
  if(!result.changes) return res.status(404).json({error:"Booking not found."});
  res.json({ok:true});
});
app.post("/api/admin/movies",requireAdmin,upload.single("poster"),(req,res)=>{
  const b=req.body||{};
  if(!clean(b.title)) return res.status(400).json({error:"Movie title is required."});
  const info=db.prepare("INSERT INTO movies(title,year,role_name,description,poster_path,trailer_url) VALUES(?,?,?,?,?,?)")
    .run(clean(b.title),clean(b.year),clean(b.role_name),clean(b.description),req.file?.filename||null,clean(b.trailer_url));
  res.status(201).json({ok:true,id:info.lastInsertRowid});
});
app.delete("/api/admin/movies/:id",requireAdmin,(req,res)=>{
  const row=db.prepare("SELECT poster_path FROM movies WHERE id=?").get(req.params.id);
  if(!row) return res.status(404).json({error:"Movie not found."});
  db.prepare("DELETE FROM movies WHERE id=?").run(req.params.id);
  if(row.poster_path) fs.rm(path.join(uploadDir,path.basename(row.poster_path)),{force:true},()=>{});
  res.json({ok:true});
});
app.get("/api/admin/messages",requireAdmin,(_,res)=>res.json(db.prepare("SELECT * FROM messages ORDER BY created_at DESC").all()));

app.get("/admin",(req,res)=>res.sendFile(path.join(ROOT,"public","admin.html")));
app.get("*",(req,res)=>res.sendFile(path.join(ROOT,"public","index.html")));
app.use((err,req,res,next)=>{
  console.error(err);
  if(err instanceof multer.MulterError) return res.status(400).json({error:err.message});
  res.status(400).json({error:err.message||"Something went wrong."});
});
app.listen(PORT,()=>console.log(`IJALO OOSHA portal running at http://localhost:${PORT}`));
