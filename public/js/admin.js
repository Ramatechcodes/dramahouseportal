const q=s=>document.querySelector(s);
async function api(url,options={}){const r=await fetch(url,{...options,headers:options.body instanceof FormData?options.headers:{"Content-Type":"application/json",...(options.headers||{})}});const d=await r.json();if(!r.ok)throw Error(d.error||"Request failed");return d}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function start(){try{const me=await api("/api/admin/me");show(me)}catch{q("#login-view").classList.remove("hidden")}}
function show(me){q("#login-view").classList.add("hidden");q("#dashboard-view").classList.remove("hidden");q("#welcome").textContent=`Signed in as ${me.name} · ${me.email}`;refresh()}
q("#login-form").addEventListener("submit",async e=>{e.preventDefault();const b=Object.fromEntries(new FormData(e.currentTarget));try{const d=await api("/api/admin/login",{method:"POST",body:JSON.stringify(b)});show(d.admin)}catch(err){q("#login-result").textContent=err.message}});
q("#logout").addEventListener("click",async()=>{await api("/api/admin/logout",{method:"POST"});location.reload()});
document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===b));["applications","bookings","movies","messages"].forEach(t=>q("#tab-"+t).classList.toggle("hidden",t!==b.dataset.tab))}));
async function refresh(){await Promise.all([summary(),applications(),bookings(),movies(),messages()])}
async function summary(){const d=await api("/api/admin/summary");q("#stats").innerHTML=Object.entries({"Applications":d.applications,"Pending applications":d.pendingApplications,"Approved apprentices":d.approvedApplications,"Booking requests":d.bookings,"Pending bookings":d.pendingBookings,"Confirmed bookings":d.confirmedBookings,"Movies":d.movies,"Messages":d.messages}).map(([k,v])=>`<div class="stat"><strong>${v}</strong><span>${k}</span></div>`).join("")}
async function applications(){const rows=await api("/api/admin/applications");q("#applications-body").innerHTML=rows.map(x=>`<tr><td><b>${esc(x.full_name)}</b><br><small>${esc(x.reference)} · ${esc(x.created_at)}</small><br>${esc(x.dob||"")}</td><td>${esc(x.phone)}<br>${esc(x.email)}</td><td>${esc(x.mode)}<br>${esc(x.category)}<br>${esc(x.languages)}</td><td>${x.photo_url?`<a target="_blank" href="${x.photo_url}">Photo</a>`:"—"} ${x.intro_video_url?`<a target="_blank" href="${x.intro_video_url}">Video</a>`:""}</td><td>${esc(x.status)}<br><small>${esc(x.admin_note)}</small></td><td><div class="row-actions">${["Shortlisted","Approved","Rejected","Pending"].map(s=>`<button data-app="${x.id}" data-status="${s}">${s}</button>`).join("")}</div><input class="admin-note" id="an-${x.id}" placeholder="Manager note"></td></tr>`).join("")||"<tr><td colspan='6'>No applications yet.</td></tr>";
q("#applications-body").querySelectorAll("[data-app]").forEach(b=>b.addEventListener("click",()=>updateRecord(`/api/admin/applications/${b.dataset.app}`,b.dataset.status,q(`#an-${b.dataset.app}`).value)))}
async function bookings(){const rows=await api("/api/admin/bookings");const upcoming=rows.filter(x=>x.status==="Confirmed").sort((a,b)=>a.event_date.localeCompare(b.event_date));q("#calendar-list").innerHTML=`<h3>Confirmed schedule</h3><div class="value-grid">${upcoming.map(x=>`<article><span>${esc(x.event_date)}</span><h3>${esc(x.category)}</h3><p>${esc(x.client_name)} · ${esc(x.location)}</p></article>`).join("")||"<p>No confirmed bookings.</p>"}</div>`;
q("#bookings-body").innerHTML=rows.map(x=>`<tr><td><b>${esc(x.client_name)}</b><br>${esc(x.organisation)}<br><small>${esc(x.reference)}</small></td><td>${esc(x.event_date)}<br>${esc(x.event_time)}</td><td>${esc(x.phone)}<br>${esc(x.email)}</td><td>${esc(x.category)}<br>${esc(x.location)}<br>${esc(x.description)}<br>${x.attachment_url?`<a target="_blank" href="${x.attachment_url}">Attachment</a>`:""}</td><td>${esc(x.status)}<br><small>${esc(x.admin_note)}</small></td><td><div class="row-actions">${["Confirmed","Declined","Reschedule requested","Completed","Pending"].map(s=>`<button data-book="${x.id}" data-status="${s}">${s}</button>`).join("")}</div><input class="admin-note" id="bn-${x.id}" placeholder="Manager note"></td></tr>`).join("")||"<tr><td colspan='6'>No booking requests yet.</td></tr>";
q("#bookings-body").querySelectorAll("[data-book]").forEach(b=>b.addEventListener("click",()=>updateRecord(`/api/admin/bookings/${b.dataset.book}`,b.dataset.status,q(`#bn-${b.dataset.book}`).value)))}
async function updateRecord(url,status,note){try{await api(url,{method:"PATCH",body:JSON.stringify({status,admin_note:note})});await refresh()}catch(e){alert(e.message)}}

q("#movie-form").addEventListener("submit", async e => {
    e.preventDefault();

    // Save the form reference before the asynchronous request
    const form = e.currentTarget;
    const result = q("#movie-result");
    const submitButton = form.querySelector('button[type="submit"], button:not([type])');

    result.classList.remove("error");
    result.textContent = "Uploading movie and poster...";

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Uploading...";
    }

    try {
        const response = await api("/api/admin/movies", {
            method: "POST",
            body: new FormData(form)
        });

        result.textContent = "Movie successfully added to your filmography.";

        // Reset the saved form reference
        form.reset();

        // Refresh published movies and dashboard statistics
        await movies();
        await summary();

    } catch (err) {
        result.textContent = "Upload failed: " + err.message;
        result.classList.add("error");

    } finally {
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = "Add movie";
        }
    }
});

async function movies(){const rows=await api("/api/public/movies");q("#movie-list").innerHTML="<h3>Published movies</h3>"+rows.map(x=>`<p>${esc(x.title)} (${esc(x.year)}) <button class="admin-action" data-delete="${x.id}">Delete</button></p>`).join("")||"<p>No movies added.</p>";q("#movie-list").querySelectorAll("[data-delete]").forEach(b=>b.addEventListener("click",async()=>{if(confirm("Delete this movie listing?")){await api(`/api/admin/movies/${b.dataset.delete}`,{method:"DELETE"});await refresh()}}))}
async function messages(){const rows=await api("/api/admin/messages");q("#messages-list").innerHTML=rows.map(x=>`<article class="admin-card"><b>${esc(x.name)}</b> · ${esc(x.email)}<p>${esc(x.message)}</p><small>${esc(x.created_at)}</small></article>`).join("")||"<p>No messages yet.</p>"}
start();
