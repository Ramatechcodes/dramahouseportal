const $=(s)=>document.querySelector(s);
const menu=$(".menu-toggle"),nav=$("#nav");
menu?.addEventListener("click",()=>nav.classList.toggle("open"));
nav?.querySelectorAll("a").forEach(a=>a.addEventListener("click",()=>nav.classList.remove("open")));
$("#year").textContent=new Date().getFullYear();
document.querySelectorAll('input[type="date"]').forEach(el=>el.min=new Date().toISOString().slice(0,10));
async function submitForm(form,resultEl,url){
  resultEl.classList.remove("error");resultEl.textContent="Sending securely…";
  try{
    const response=await fetch(url,{method:"POST",body:new FormData(form)});
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||"Submission failed.");
    resultEl.textContent=(data.message||"Submitted.")+(data.reference?` Reference: ${data.reference}`:"");
    form.reset();
  }catch(e){resultEl.textContent=e.message;resultEl.classList.add("error");}
}
$("#application-form")?.addEventListener("submit",e=>{e.preventDefault();submitForm(e.currentTarget,$("#application-result"),"/api/applications")});
$("#booking-form")?.addEventListener("submit",e=>{e.preventDefault();submitForm(e.currentTarget,$("#booking-result"),"/api/bookings")});
$("#contact-form")?.addEventListener("submit",async e=>{
  e.preventDefault();const f=e.currentTarget,r=$("#contact-result");r.textContent="Sending…";
  const body=Object.fromEntries(new FormData(f).entries());
  try{const res=await fetch("/api/contact",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await res.json();if(!res.ok)throw Error(d.error);r.textContent=d.message;f.reset()}catch(err){r.textContent=err.message;r.classList.add("error")}
});
async function loadMovies(){
  const grid=$("#movie-grid");try{const res=await fetch("/api/public/movies");const movies=await res.json();
    if(!movies.length)return;
    grid.innerHTML=movies.map(m=>`<article class="movie-card">${m.poster_url?`<img src="${m.poster_url}" alt="">`:'<div style="height:290px;background:#29251f"></div>'}<div><h3>${escapeHTML(m.title)}</h3><p>${escapeHTML(m.year||"")} ${m.role_name?"· "+escapeHTML(m.role_name):""}</p><p>${escapeHTML(m.description||"")}</p>${m.trailer_url?`<a class="text-link" href="${safeURL(m.trailer_url)}" target="_blank" rel="noopener">Watch trailer ↗</a>`:""}</div></article>`).join("");
  }catch(e){console.warn("Movie list unavailable",e)}
}
function escapeHTML(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function safeURL(s){try{const u=new URL(s);return ["https:","http:"].includes(u.protocol)?u.href:"#"}catch{return "#"}}
loadMovies();
