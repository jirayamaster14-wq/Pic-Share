const API='';let TOKEN=localStorage.getItem('ps_token')||'',ME=null,ROUTE='home',SOCKET=null,mutedReels=false,storyState={groups:[],gi:0,si:0,timer:null};
const $=s=>document.querySelector(s),view=()=>document.getElementById('view');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const avatar=u=>u?.avatar||`https://ui-avatars.com/api/?name=${encodeURIComponent(u?.username||'U')}&background=E1306C&color=fff`;
const timeAgo=t=>{const s=(Date.now()-t)/1000;if(s<60)return'just now';if(s<3600)return Math.floor(s/60)+'m';if(s<86400)return Math.floor(s/3600)+'h';return Math.floor(s/86400)+'d';};
const linkify=s=>esc(s).replace(/#(\w+)/g,'<a href="#" onclick="goSearch(\'#$1\');return false" style="color:#E1306C">#$1</a>');
async function api(p,opt={}){const r=await fetch(API+p,{...opt,headers:{'Content-Type':'application/json',...(TOKEN?{Authorization:'Bearer '+TOKEN}:{}),...(opt.headers||{})}});let d={};try{d=await r.json();}catch(e){}if(!r.ok)throw new Error(d.error||'Request failed');return d;}
async function uploadFile(file){const f=new FormData();f.append('file',file);const r=await fetch(API+'/api/upload',{method:'POST',headers:TOKEN?{Authorization:'Bearer '+TOKEN}:{},body:f});const d=await r.json();if(!r.ok)throw new Error(d.error||'Upload failed');return d;}
function toast(m){const t=document.createElement('div');t.className='toast';t.textContent=m;$('#toast-root').appendChild(t);setTimeout(()=>t.remove(),3000);}
function modal(html){const r=$('#modal-root');r.innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">${html}</div></div>`;}
function closeModal(){$('#modal-root').innerHTML='';}
function setTheme(t){document.documentElement.dataset.theme=t;localStorage.setItem('ps_theme',t);const b=$('#theme-btn'),bm=$('#theme-btn-m');if(b)b.textContent=t==='dark'?'☀️ Light mode':'🌙 Dark mode';if(bm)bm.textContent=t==='dark'?'☀️':'🌙';if(ME&&ME.theme!==t)api('/api/me',{method:'PUT',body:JSON.stringify({full_name:ME.full_name,bio:ME.bio,avatar:ME.avatar,is_private:ME.is_private,theme:t})}).catch(()=>{});}
setTheme(localStorage.getItem('ps_theme')||'light');

// ---------- AUTH ----------
function showAuth(mode='login'){
  $('#app').classList.add('hidden');$('#auth-screen').classList.remove('hidden');
  const f=$('#auth-forms');
  if(mode==='login')f.innerHTML=`<input id="a-id" placeholder="Email or username"><input id="a-pass" type="password" placeholder="Password"><button class="btn" onclick="doLogin()">Log In</button><div><span class="link" onclick="showAuth('forgot')">Forgot password?</span></div><div class="auth-switch">No account? <span class="link" onclick="showAuth('signup')">Sign up</span></div>`;
  if(mode==='signup')f.innerHTML=`<input id="a-email" placeholder="Email"><input id="a-user" placeholder="Username"><input id="a-name" placeholder="Full name"><input id="a-pass" type="password" placeholder="Password (min 6)"><button class="btn" onclick="doSignup()">Sign Up</button><div class="auth-switch">Have an account? <span class="link" onclick="showAuth('login')">Log in</span></div>`;
  if(mode==='forgot')f.innerHTML=`<p style="font-size:13px;color:var(--muted)">Enter your email to get a reset link (demo mode shows link instantly).</p><input id="a-email" placeholder="Email"><button class="btn" onclick="doForgot()">Send Reset Link</button><div class="auth-switch"><span class="link" onclick="showAuth('login')">Back to login</span></div>`;
}
async function doSignup(){try{const b={email:$('#a-email').value,username:$('#a-user').value,password:$('#a-pass').value,full_name:$('#a-name').value};const d=await api('/api/register',{method:'POST',body:JSON.stringify(b)});TOKEN=d.token;localStorage.setItem('ps_token',TOKEN);toast('Welcome to PicShare! 🎉 '+(d.verifyLink?'Verify: '+d.verifyLink:''));await boot();}catch(e){toast(e.message);}}
async function doLogin(){try{const d=await api('/api/login',{method:'POST',body:JSON.stringify({identifier:$('#a-id').value,password:$('#a-pass').value})});TOKEN=d.token;localStorage.setItem('ps_token',TOKEN);await boot();}catch(e){toast(e.message);}}
async function doForgot(){try{const d=await api('/api/forgot',{method:'POST',body:JSON.stringify({email:$('#a-email').value})});modal(`<h3>📧 Check Email (Demo)</h3><p style="font-size:13px;margin:8px 0">${esc(d.message)}</p>${d.resetToken?`<input id="r-token" value="${d.resetToken}" readonly><input id="r-pass" type="password" placeholder="New password"><button class="btn" onclick="doReset()">Reset Password</button>`:''}`);}catch(e){toast(e.message);}}
async function doReset(){try{await api('/api/reset/'+$('#r-token').value,{method:'POST',body:JSON.stringify({password:$('#r-pass').value})});closeModal();toast('Password reset! Please log in.');showAuth('login');}catch(e){toast(e.message);}}
async function logout(){try{await api('/api/logout',{method:'POST'});}catch(e){}TOKEN='';localStorage.removeItem('ps_token');ME=null;location.reload();}

// ---------- NAV ----------
const NAV=[['home','🏠 Home'],['search','🔍 Search'],['explore','🧭 Explore'],['reels','🎬 Reels'],['messages','💬 Messages'],['notifications','❤️ Notifications'],['create','➕ Create'],['saved','🔖 Saved'],['profile','👤 Profile'],['settings','⚙️ Settings']];
function renderNav(unread=0){$('#side-nav').innerHTML=NAV.map(([k,l])=>`<button class="nav-item ${ROUTE===k?'active':''}" onclick="go('${k}')">${l}${k==='notifications'&&unread?` <span class="badge">${unread}</span>`:''}</button>`).join('')+(ME?.is_admin?`<button class="nav-item ${ROUTE==='admin'?'active':''}" onclick="go('admin')">🛡️ Admin</button>`:'');
$('#bottom-nav').innerHTML=[['home','🏠'],['search','🔍'],['reels','🎬'],['messages','💬'],['profile','👤']].map(([k,l])=>`<button class="${ROUTE===k?'active':''}" onclick="go('${k}')">${l}</button>`).join('');}
function go(r,param){ROUTE=r;renderNav();closeModal();({home:renderFeed,search:renderSearch,explore:renderExplore,reels:renderReels,messages:renderMessages,notifications:renderNotifs,create:renderCreate,saved:renderSaved,profile:()=>renderProfile(param),settings:renderSettings,admin:renderAdmin}[r]||renderFeed)();}
function goSearch(q){go('search');setTimeout(()=>{const i=$('#sq');if(i){i.value=q.replace('#','');doSearch();}},100);}

// ---------- FEED ----------
async function renderFeed(){
  view().innerHTML='<div class="loading"><div class="spinner"></div>Loading feed…</div>';
  try{
    const [fd,sd]=await Promise.all([api('/api/posts'),api('/api/stories')]);
    let html=`<div class="stories-strip"><div class="story-bubble" onclick="openCreate('story')"><div class="ring"><img src="${avatar(ME)}"></div>+ story</div>${sd.groups.map((g,i)=>`<div class="story-bubble" onclick='openStory(${JSON.stringify(i)})'><div class="ring"><img src="${g.stories[0].media_type==='video'?'https://ui-avatars.com/api/?name=▶&background=000&color=fff':g.stories[0].media_url}" onerror="this.src='${avatar({username:g.username})}'"></div>${esc(g.username)}</div>`).join('')}</div>`;
    window._stories=sd.groups;
    if(!fd.posts.length)html+='<div class="post-card" style="padding:30px;text-align:center">👋 Welcome to PicShare!<br><br>Create your first post, follow creators in Explore, and share reels.<br><br><button class="btn" onclick="go(\'create\')">➕ Create Post</button></div>';
    html+=fd.posts.map(postHTML).join('');
    view().innerHTML=html;
  }catch(e){view().innerHTML=`<p style="color:red">${esc(e.message)}</p>`;}
}
function postHTML(p){
  const mine=ME&&p.user_id===ME.id;
  return `<div class="post-card" id="post-${p.id}">
   <div class="post-head"><img class="avatar" src="${p.user?.avatar||avatar(p.user)}" onclick="go('profile','${p.user?.id}')"><div class="meta"><b onclick="go('profile','${p.user?.id}')" style="cursor:pointer">${esc(p.user?.username||'')} ${p.user?.is_verified?'<span class="verified">✔</span>':''}</b><small>${timeAgo(p.created_at)}</small></div>
   <button class="icon-btn" onclick='postMenu(${JSON.stringify(p.id)})'>⋯</button></div>
   <div class="media-wrap" ondblclick='likePost(${JSON.stringify(p.id)},true)'>${p.media_type==='video'?`<video class="post-media" src="${p.media_url}" controls playsinline></video>`:`<img class="post-media" src="${p.media_url}" ondblclick="return false">`}<span class="double-heart hidden">🤍</span></div>
   <div class="post-actions"><button class="${p.liked?'liked':''}" onclick='likePost(${JSON.stringify(p.id)})'>${p.liked?'❤️':'🤍'}</button><button onclick="document.getElementById('c-${p.id}').focus()">💬</button><button onclick='sharePost(${JSON.stringify(p.id)})'>🔁</button><span style="flex:1"></span><button onclick='savePost(${JSON.stringify(p.id)})'>${p.saved?'📚':'🔖'}</button></div>
   <div class="post-body"><b>${p.likes_count||0} likes</b> · ${p.shares_count||0} shares<div style="margin:4px 0"><b>${esc(p.user?.username||'')}</b> ${linkify(p.caption||'')}</div>
   ${p.comments.slice(0,3).map(c=>`<div class="comment"><b>${esc(c.username)}</b>${esc(c.text)} ${c.replies?.map(r=>`<div style="margin-left:16px">↳ <b>${esc(r.username)}</b>${esc(r.text)}</div>`).join('')||''}</div>`).join('')}
   <div class="row" style="margin-top:6px"><input id="c-${p.id}" placeholder="Add a comment…" onkeydown="if(event.key==='Enter')addComment('${p.id}')"><button class="pill" onclick="addComment('${p.id}')">Post</button><button class="pill" onclick='openComments(${JSON.stringify(p.id)})'>View all (${p.comments_count})</button></div>
   ${mine?`<div class="row" style="margin-top:6px"><button class="pill" onclick='editPost(${JSON.stringify(p.id)},${JSON.stringify(p.caption)})'>✏️ Edit</button><button class="pill" onclick='delPost(${JSON.stringify(p.id)})'>🗑 Delete</button></div>`:''}</div></div>`;
}
async function likePost(id,dbl){try{const d=await api(`/api/posts/${id}/like`,{method:'POST'});if(dbl){const el=document.querySelector(`#post-${CSS.escape(id)} .double-heart`);if(el){el.classList.remove('hidden');el.textContent='❤️';setTimeout(()=>el.classList.add('hidden'),700);}}renderFeedKeep(id);}catch(e){toast(e.message);}}
async function renderFeedKeep(scrollId){const y=window.scrollY;await renderFeed();window.scrollTo(0,y);}
async function savePost(id){await api(`/api/posts/${id}/save`,{method:'POST'});toast('Saved updated 🔖');renderFeed();}
async function sharePost(id){try{const d=await api(`/api/posts/${id}/share`,{method:'POST'});await navigator.clipboard.writeText(d.link).catch(()=>{});toast('Link copied! 🔗 '+d.link);}catch(e){toast(e.message);}}
async function addComment(id,parent=''){const inp=document.getElementById('c-'+id)||document.getElementById('cm-input');const t=inp?.value||'';if(!t.trim())return;await api(`/api/posts/${id}/comments`,{method:'POST',body:JSON.stringify({text:t,parent_id:parent})});toast('Comment posted 💬');closeModal();renderFeed();}
async function openComments(id){const d=await api('/api/posts');const p=d.posts.find(x=>x.id===id);if(!p)return;modal(`<h3>💬 Comments</h3>${p.comments.map(c=>`<div class="comment"><b>${esc(c.username)}</b> ${esc(c.text)} <span class="link" onclick="replyC('${p.id}','${c.id}')">reply</span> ${ME&&(c.user_id===ME.id||p.user_id===ME.id)?`<span class="link" onclick="delComment('${c.id}')">delete</span>`:''}${c.replies.map(r=>`<div style="margin-left:16px">↳ <b>${esc(r.username)}</b> ${esc(r.text)}</div>`).join('')}</div>`).join('')||'<p>No comments yet</p>'}<div class="row"><input id="cm-input" placeholder="Write…"><button class="pill" onclick="addComment('${p.id}')">Send</button></div>`);}
async function replyC(pid,cid){const t=prompt('Reply:');if(t)await api(`/api/posts/${pid}/comments`,{method:'POST',body:JSON.stringify({text:t,parent_id:cid})}).then(()=>{closeModal();renderFeed();});}
async function delComment(cid){if(!confirm('Delete comment?'))return;await api('/api/comments/'+cid,{method:'DELETE'});closeModal();renderFeed();}
async function delPost(id){if(!confirm('Delete post?'))return;await api('/api/posts/'+id,{method:'DELETE'});toast('Deleted');renderFeed();}
async function editPost(id,cap){const t=prompt('Edit caption:',cap);if(t!==null){await api('/api/posts/'+id,{method:'PUT',body:JSON.stringify({caption:t})});renderFeed();}}
function postMenu(id){modal(`<button class="btn ghost" onclick="sharePost('${id}')">🔗 Copy link</button><button class="btn ghost" onclick="closeModal();openReport('post','${id}')">🚩 Report post</button><button class="btn ghost" onclick="closeModal()">Close</button>`);}
function openReport(type,id){const r=prompt('Reason for report:');if(r)api('/api/report',{method:'POST',body:JSON.stringify({target_type:type,target_id:id,reason:r})}).then(()=>toast('Reported. Thanks! 🚩'));}

// ---------- CREATE ----------
function renderCreate(){openCreate('post');}
function openCreate(tab='post'){
  modal(`<h3>➕ Create</h3><div class="tabs"><button class="${tab==='post'?'active':''}" onclick="openCreate('post')">Post</button><button class="${tab==='reel'?'active':''}" onclick="openCreate('reel')">Reel</button><button class="${tab==='story'?'active':''}" onclick="openCreate('story')">Story</button></div>
  <input type="file" id="up-file" accept="${tab==='reel'?'video/*':tab==='story'?'image/*,video/*':'image/*,video/*'}"><img id="up-prev" class="preview hidden">
  <textarea id="up-cap" placeholder="${tab==='reel'?'Reel caption… (add #hashtags)':tab==='story'?'Story caption…':'Caption… (add #hashtags)'}"></textarea>
  <button class="btn" onclick="doUpload('${tab}')">Publish ${tab}</button>`);
  document.getElementById('up-file').onchange=e=>{const f=e.target.files[0];if(!f)return;const p=$('#up-prev');if(f.type.startsWith('video')){p.outerHTML=`<video id="up-prev" class="preview" controls src="${URL.createObjectURL(f)}"></video>`;}else{p.src=URL.createObjectURL(f);p.classList.remove('hidden');}};
}
async function doUpload(tab){
  const f=$('#up-file').files[0];if(!f)return toast('Choose a file first');
  toast('Uploading… ⏳');
  try{
    const up=await uploadFile(f);const cap=$('#up-cap').value;
    if(tab==='post')await fetch(API+'/api/posts',{method:'POST',headers:{Authorization:'Bearer '+TOKEN},body:(()=>{const fd=new FormData();fd.append('caption',cap);fd.append('media_url',up.url);fd.append('media_type',up.media_type);return fd;})()});
    if(tab==='reel')await fetch(API+'/api/reels',{method:'POST',headers:{Authorization:'Bearer '+TOKEN},body:(()=>{const fd=new FormData();fd.append('caption',cap);fd.append('video_url',up.url);return fd;})()});
    if(tab==='story')await fetch(API+'/api/stories',{method:'POST',headers:{Authorization:'Bearer '+TOKEN},body:(()=>{const fd=new FormData();fd.append('caption',cap);fd.append('media_url',up.url);fd.append('media_type',up.media_type);return fd;})()});
    closeModal();toast('Published! 🎉');go(tab==='reel'?'reels':'home');
  }catch(e){toast(e.message);}
}

// ---------- REELS ----------
async function renderReels(){
  view().innerHTML='<div class="loading"><div class="spinner"></div>Loading reels…</div>';
  const d=await api('/api/reels');
  window._reels=d.reels;
  view().innerHTML=`<div class="row" style="margin-bottom:10px"><button class="btn" onclick="openCreate('reel')">⬆️ Upload Reel</button><button class="pill" onclick="mutedReels=!mutedReels;document.querySelectorAll('.reel-card video').forEach(v=>v.muted=mutedReels);toast(mutedReels?'🔇 Muted':'🔊 Sound on')">${mutedReels?'🔇':'🔊'}</button></div><div class="reels-feed" id="reel-feed">${d.reels.map((r,i)=>`
   <div class="reel-card" data-i="${i}"><video src="${r.video_url}" loop playsinline ${mutedReels?'muted':''} onclick="this.paused?this.play():this.pause()"></video>
   <div class="reel-side"><button onclick='likeReel("${r.id}")'>${r.liked?'❤️':'🤍'}</button><small>${r.likes_count}</small><button onclick='openReelComments("${r.id}")'>💬</button><small>${r.comments.length}</small><button onclick="shareReel('${r.id}')">🔁</button><small>${r.views}</small></div>
   <div class="reel-overlay"><b onclick="go('profile','${r.user?.id}')" style="cursor:pointer">@${esc(r.user?.username||'')} ${r.isFollowing?'· following':''}</b>${!r.isFollowing&&ME&&r.user_id!==ME.id?` <button class="pill" onclick="followUser('${r.user_id}',true)">+ Follow</button>`:''}<p>${linkify(r.caption||'')}</p><small>👁 ${r.views} views</small></div></div>`).join('')||'<p style="text-align:center">No reels yet. Upload the first! 🎬</p>'}</div>`;
  const feed=$('#reel-feed');const obs=new IntersectionObserver(es=>es.forEach(e=>{const v=e.target.querySelector('video');if(e.isIntersecting){v.play().catch(()=>{});api(`/api/reels/${v.closest('.reel-card').dataset.i!==undefined?_reels[v.closest('.reel-card').dataset.i].id:''}/view`,{method:'POST'}).catch(()=>{});}else v.pause();}),{root:feed,threshold:.6});
  document.querySelectorAll('.reel-card').forEach(c=>obs.observe(c));
}
async function likeReel(id){await api(`/api/reels/${id}/like`,{method:'POST'});renderReels();}
async function shareReel(id){await navigator.clipboard.writeText(location.origin+'/#reel-'+id).catch(()=>{});toast('Reel link copied! 🔗');}
async function openReelComments(id){const d=await api('/api/reels');const r=d.reels.find(x=>x.id===id);modal(`<h3>💬 Reel comments</h3>${r.comments.map(c=>`<div class="comment"><b>${esc(c.username)}</b> ${esc(c.text)}</div>`).join('')||'No comments'}<div class="row"><input id="cm-input" placeholder="Comment…"><button class="pill" onclick="sendReelComment('${id}')">Send</button></div>`);}
async function sendReelComment(id){const t=$('#cm-input').value;await api(`/api/reels/${id}/comments`,{method:'POST',body:JSON.stringify({text:t})});closeModal();toast('Posted!');}

// ---------- STORIES ----------
function openStory(gi){storyState.groups=window._stories||[];storyState.gi=gi;storyState.si=0;showStory();}
function showStory(){
  const g=storyState.groups[storyState.gi];if(!g)return endStory();
  const s=g.stories[storyState.si];if(!s)return nextGroup();
  api(`/api/stories/${s.id}/view`,{method:'POST'}).catch(()=>{});
  const root=$('#story-viewer-root');
  root.innerHTML=`<div class="story-full"><div class="story-bar">${g.stories.map((_,i)=>`<div class="${i<storyState.si?'seen':''}"></div>`).join('')}</div>
  <div class="row" style="color:#fff;width:min(420px,90vw);margin-bottom:8px"><img class="avatar" src="${g.avatar||avatar({username:g.username})}"><b>@${esc(g.username)}</b><small>${timeAgo(s.created_at)}</small><span style="flex:1"></span><button class="icon-btn" onclick="endStory()">✕</button></div>
  ${s.media_type==='video'?`<video src="${s.media_url}" controls autoplay style="max-width:90vw"></video>`:`<img src="${s.media_url}">`}
  <p style="color:#fff;margin:8px">${esc(s.caption||'')}</p>
  <div class="row" style="width:min(420px,90vw)">${['❤️','😂','🔥','👏'].map(e=>`<button class="pill" onclick="reactStory('${s.id}','${e}')">${e}</button>`).join('')}<button class="pill" onclick="replyStory('${s.id}')">💬 Reply</button>${ME&&g.user_id===ME.id?`<button class="pill" onclick="delStory('${s.id}')">🗑</button><button class="pill" onclick="storyViewers('${s.id}')">👁 Viewers</button>`:''}</div>
  <div class="row" style="margin-top:10px"><button class="pill" onclick="prevStory()">◀ Prev</button><button class="pill" onclick="nextStory()">Next ▶</button></div></div>`;
  clearTimeout(storyState.timer);storyState.timer=setTimeout(()=>nextStory(),8000);
}
function nextStory(){const g=storyState.groups[storyState.gi];if(storyState.si<g.stories.length-1){storyState.si++;showStory();}else nextGroup();}
function prevStory(){if(storyState.si>0){storyState.si--;showStory();}}
function nextGroup(){if(storyState.gi<storyState.groups.length-1){storyState.gi++;storyState.si=0;showStory();}else endStory();}
function endStory(){$('#story-viewer-root').innerHTML='';clearTimeout(storyState.timer);}
async function reactStory(id,emoji){await api(`/api/stories/${id}/react`,{method:'POST',body:JSON.stringify({emoji})});toast('Reaction sent '+emoji);nextStory();}
async function replyStory(id){const t=prompt('Reply to story:');if(t)await api(`/api/stories/${id}/react`,{method:'POST',body:JSON.stringify({emoji:'💬',text:t})}).then(()=>toast('Reply sent!'));}
async function delStory(id){if(confirm('Delete story?')){await api('/api/stories/'+id,{method:'DELETE'});endStory();renderFeed();}}
async function storyViewers(id){const d=await api(`/api/stories/${id}/viewers`);modal(`<h3>👁 Viewers (${d.viewers.length})</h3>${d.viewers.map(v=>`<div class="user-row"><img class="avatar" src="${v.avatar||avatar(v)}"><b>${esc(v.username)}</b></div>`).join('')||'No views yet'}<h4 style="margin-top:10px">Reactions</h4>${d.reactions.map(r=>`<div class="comment">${r.emoji} <b>${esc(r.username)}</b> ${esc(r.text||'')}</div>`).join('')}`);}

// ---------- SEARCH / EXPLORE ----------
function renderSearch(){view().innerHTML=`<div class="search-row"><input id="sq" placeholder="Search users, posts, reels, #hashtags…" onkeydown="if(event.key==='Enter')doSearch()"><button class="btn" style="width:auto;padding:12px 20px" onclick="doSearch()">Go</button></div><div id="sres"><p style="color:var(--muted);text-align:center">Try "sunset", "#travel", or a username 🔍</p></div>`;}
async function doSearch(){const q=$('#sq').value.trim();if(!q)return;$('#sres').innerHTML='<div class="loading"><div class="spinner"></div></div>';const d=await api('/api/search?q='+encodeURIComponent(q));
$('#sres').innerHTML=`${d.hashtags.length?`<h4>#️⃣ Hashtags</h4><div class="row" style="flex-wrap:wrap;margin:6px 0">${d.hashtags.map(h=>`<span class="pill" onclick="goSearch('${h.tag}')">${esc(h.tag)} (${h.count})</span>`).join('')}</div>`:''}
<h4>👥 Users</h4>${d.users.map(userRow).join('')||'<p>No users</p>'}<h4 style="margin-top:10px">📷 Posts</h4><div class="grid">${d.posts.map(p=>`<img src="${p.media_url}" onclick="go('home')">`).join('')}</div><h4 style="margin-top:10px">🎬 Reels</h4><div class="grid">${d.reels.map(r=>`<video src="${r.video_url}" onclick="go('reels')">`).join('')}</div>`;}
function userRow(u){const mine=ME&&u.id===ME.id;return `<div class="user-row"><img class="avatar" src="${u.avatar||avatar(u)}" onclick="go('profile','${u.id}')" style="cursor:pointer"><div class="grow"><b style="cursor:pointer" onclick="go('profile','${u.id}')">${esc(u.username)} ${u.is_verified?'<span class="verified">✔</span>':''}</b><br><small style="color:var(--muted)">${esc(u.full_name||'')} · ${u.followers_count} followers ${u.is_private?'🔒':''}</small></div>${!mine?`<button class="follow-btn ${u.isFollowing?'outline':''}" onclick="followUser('${u.id}')">${u.isFollowing?'Following':u.hasRequested?'Requested':'Follow'}</button>`:''}</div>`;}
async function followUser(id,fromReel){await api('/api/follow/'+id,{method:'POST'});toast('Follow updated ✅');if(ROUTE==='reels'&&fromReel)renderReels();else if(ROUTE==='profile')renderProfile(id);else renderFeed();}
async function renderExplore(){view().innerHTML='<div class="loading"><div class="spinner"></div></div>';const d=await api('/api/explore');
view().innerHTML=`<h3>✨ Suggested for you</h3>${d.suggested.map(userRow).join('')||'<p>No suggestions</p>'}<h3 style="margin-top:14px">🔥 Trending posts</h3><div class="grid">${d.posts.map(p=>`${p.media_type==='video'?`<video src="${p.media_url}" onclick="go('home')">`:`<img src="${p.media_url}" onclick="go('home')">`}`).join('')}</div><h3 style="margin-top:14px">🎬 Top reels</h3><div class="grid">${d.reels.map(r=>`<video src="${r.video_url}" onclick="go('reels')">`).join('')}</div>`;}

// ---------- MESSAGES ----------
let chatWith=null,chatTimer=null;
async function renderMessages(){
  const d=await api('/api/conversations');
  view().innerHTML=`<div class="chat-layout"><div class="chat-list">${d.conversations.map(c=>`<div class="chat-item ${chatWith===c.user.id?'active':''}" onclick="openChat('${c.user.id}')"><img class="avatar" src="${c.user.avatar||avatar(c.user)}"><div class="cmeta"><b>${esc(c.user.username)}</b><br><small>${esc((c.last?.text||'📷 media').slice(0,25))} ${c.unread?`(${c.unread} new)`:''}</small></div></div>`).join('')||'<p style="padding:12px">No chats yet. Visit a profile to message 💬</p>'}</div><div class="chat-main" id="chat-main"><p style="padding:20px;color:var(--muted)">Select a conversation</p></div></div>`;
  if(chatWith)openChat(chatWith);
}
async function openChat(uid2){chatWith=uid2;clearInterval(chatTimer);
  const u=await api('/api/users/'+uid2);
  const load=async()=>{const m=await api('/api/messages/'+uid2);$('#chat-main').innerHTML=`<div class="post-head"><img class="avatar" src="${u.user.avatar||avatar(u.user)}"><div class="meta"><b>${esc(u.user.username)} ${u.user.online?'🟢':'⚫'}</b><small>${u.user.online?'online':'offline'} · seen updates live</small></div><button class="pill" onclick="go('profile','${uid2}')">Profile</button></div><div class="chat-msgs">${m.messages.map(x=>`<div class="bubble ${x.sender_id===ME.id?'me':'them'}">${x.media_url?(x.media_type==='video'?`<video src="${x.media_url}" controls style="max-width:200px;border-radius:8px">`:`<img src="${x.media_url}" style="max-width:200px;border-radius:8px">`):''}<div>${esc(x.text)}</div><small style="opacity:.7">${timeAgo(x.created_at)} ${x.sender_id===ME.id?(x.seen?'✓✓ seen':'✓ sent'):''}</small>${x.sender_id===ME.id?` <span class="link" style="color:inherit" onclick="delMsg('${x.id}')">delete</span>`:''}</div>`).join('')}</div><div class="chat-input"><input id="msg-in" placeholder="Message…" onkeydown="if(event.key==='Enter')sendMsg()"><input type="file" id="msg-file" accept="image/*,video/*" style="max-width:110px"><button class="btn" style="width:auto;padding:10px 18px" onclick="sendMsg()">Send</button></div>`;
  const box=$('#chat-main .chat-msgs');if(box)box.scrollTop=box.scrollHeight;};
  await load();chatTimer=setInterval(load,3000);
}
async function sendMsg(){const t=$('#msg-in')?.value||'';const f=$('#msg-file')?.files[0];let media_url='',media_type='';if(f){const u=await uploadFile(f);media_url=u.url;media_type=u.media_type;}if(!t.trim()&&!media_url)return;await api('/api/messages/'+chatWith,{method:'POST',body:JSON.stringify({text:t,media_url,media_type})});const m=await api('/api/messages/'+chatWith);$('#chat-main .chat-msgs').innerHTML=m.messages.map(x=>`<div class="bubble ${x.sender_id===ME.id?'me':'them'}">${esc(x.text)}<br><small>${timeAgo(x.created_at)}</small></div>`).join('');openChat(chatWith);}
async function delMsg(id){await api('/api/messages/'+id,{method:'DELETE'});openChat(chatWith);}
async function startChat(uid2){chatWith=uid2;go('messages');}

// ---------- PROFILE ----------
async function renderProfile(id){
  id=id||ME.id;view().innerHTML='<div class="loading"><div class="spinner"></div></div>';
  try{
    const d=await api('/api/users/'+id);const u=d.user;const mine=u.id===ME.id;
    let html=`<div class="profile-head"><img class="big" src="${u.avatar||avatar(u)}"><div><h2>${esc(u.username)} ${u.is_verified?'<span class="verified">✔</span>':''}</h2><p style="color:var(--muted)">${esc(u.full_name||'')}</p><p style="font-size:13px">${esc(u.bio||'')}</p><p style="font-size:12px;color:var(--muted)">${u.online?'🟢 online':'⚫ offline'} ${u.is_private?'· 🔒 Private':''}</p></div>
    <div class="stats"><div><b>${u.posts_count}</b>posts</div><div style="cursor:pointer" onclick="showFollows('${u.id}','followers')"><b>${u.followers_count}</b>followers</div><div style="cursor:pointer" onclick="showFollows('${u.id}','following')"><b>${u.following_count}</b>following</div></div></div>
    <div class="row" style="margin-bottom:10px">${mine?`<button class="follow-btn outline" onclick="go('settings')">✏️ Edit Profile</button><button class="follow-btn outline" onclick="shareProfile('${u.id}')">🔗 Share</button>`:`<button class="follow-btn ${u.isFollowing?'outline':''}" onclick="followUser('${u.id}')">${u.isFollowing?'Following':u.hasRequested?'Requested':'Follow'}</button><button class="follow-btn outline" onclick="startChat('${u.id}')">💬 Message</button><button class="pill" onclick="blockUser('${u.id}')">${u.blocked?'Unblock':'Block'}</button><button class="pill" onclick="openReport('user','${u.id}')">🚩 Report</button>`}</div>`;
    if(d.locked){html+='<div class="post-card" style="padding:30px;text-align:center">🔒 This account is private.<br>Follow to see posts.</div>';}
    else{html+=`<div class="tabs"><button class="active" onclick="renderProfile('${u.id}')">📷 Posts</button><button onclick="renderProfileReels('${u.id}')">🎬 Reels</button></div><div class="grid">${d.posts.map(p=>`${p.media_type==='video'?`<video src="${p.media_url}" onclick="go('home')">`:`<img src="${p.media_url}" onclick="go('home')">`}`).join('')||'<p>No posts yet</p>'}</div>`;}
    if(mine){const rq=await api('/api/follow-requests').catch(()=>({users:[]}));if(rq.users?.length)html+=`<h4 style="margin-top:12px">🙋 Follow requests (${rq.users.length})</h4>`+rq.users.map(x=>`<div class="user-row"><img class="avatar" src="${x.avatar||avatar(x)}"><div class="grow"><b>${esc(x.username)}</b></div><button class="pill" onclick="reqAct('${x.id}','accept')">Accept</button><button class="pill" onclick="reqAct('${x.id}','decline')">Decline</button></div>`).join('');}
    view().innerHTML=html;
  }catch(e){view().innerHTML=`<p>${esc(e.message)}</p>`;}
}
async function renderProfileReels(id){const d=await api('/api/users/'+id);view().innerHTML=`<button class="pill" onclick="renderProfile('${id}')">← Back</button><h3>🎬 Reels</h3><div class="grid">${d.reels.map(r=>`<video src="${r.video_url}" onclick="go('reels')">`).join('')||'No reels'}</div>`;}
async function showFollows(id,kind){const d=await api(`/api/users/${id}/${kind}`);modal(`<h3>${kind}</h3>${d.users.map(userRow).join('')||'None'}`);}
async function reqAct(id,a){await api(`/api/follow-requests/${id}/${a}`,{method:'POST'});renderProfile(ME.id);}
async function blockUser(id){if(confirm('Block/unblock user?')){await api('/api/block/'+id,{method:'POST'});toast('Updated');renderProfile(id);}}
function shareProfile(id){navigator.clipboard.writeText(location.origin+'/#user-'+id).catch(()=>{});toast('Profile link copied! 🔗');}
function renderSaved(){api('/api/saved').then(d=>{view().innerHTML=`<h3>🔖 Saved posts</h3><div class="grid">${d.posts.map(p=>`<img src="${p.media_url}" onclick="go('home')">`).join('')||'Nothing saved'}</div>`;});}

// ---------- NOTIFICATIONS ----------
async function renderNotifs(){const d=await api('/api/notifications');view().innerHTML=`<div class="row"><h3>❤️ Notifications (${d.unread} new)</h3><span style="flex:1"></span><button class="pill" onclick="markRead()">Mark all read</button></div><div style="margin-top:10px">${d.notifications.map(n=>`<div class="notif"><img class="avatar" src="${n.actor_avatar||avatar({username:n.actor_name})}"> <div><b>${esc(n.actor_name||'')}</b> ${esc(n.text)}<br><small style="color:var(--muted)">${timeAgo(n.created_at)} · ${n.type}</small></div></div>`).join('')||'<p>No notifications yet</p>'}</div>`;await api('/api/notifications/read',{method:'POST'});}
async function markRead(){await api('/api/notifications/read',{method:'POST'});renderNotifs();}
async function pollNotifs(){if(!TOKEN)return;try{const d=await api('/api/notifications');const b=$('#notif-count');if(d.unread>0){b.textContent=d.unread;b.classList.remove('hidden');}else b.classList.add('hidden');renderNav(d.unread);}catch(e){}}

// ---------- SETTINGS ----------
function renderSettings(){
  view().innerHTML=`<div class="post-card" style="padding:20px"><h3>⚙️ Settings & Privacy</h3>
  <h4 style="margin-top:12px">Edit profile</h4><input id="s-name" value="${esc(ME.full_name||'')}" placeholder="Full name"><textarea id="s-bio" placeholder="Bio">${esc(ME.bio||'')}</textarea>
  <div class="row"><input id="s-ava" value="${esc(ME.avatar||'')}" placeholder="Avatar URL or upload below"><input type="file" id="s-file" accept="image/*"></div>
  <label><input type="checkbox" id="s-priv" ${ME.is_private?'checked':''} style="width:auto"> Private account 🔒</label><br>
  <label>Theme: <select id="s-theme"><option value="light" ${ME.theme!=='dark'?'selected':''}>Light</option><option value="dark" ${ME.theme==='dark'?'selected':''}>Dark</option></select></label>
  <button class="btn" onclick="saveSettings()">Save changes</button>
  <h4 style="margin-top:14px">🔔 Notification preferences</h4><div class="row"><button class="pill" onclick="notifPrefs()">Configure</button></div>
  <h4 style="margin-top:14px">🔑 Change password</h4><input id="p-cur" type="password" placeholder="Current password"><input id="p-new" type="password" placeholder="New password"><button class="btn ghost" onclick="changePass()">Change password</button>
  <h4 style="margin-top:14px">☠️ Danger zone</h4><div class="row"><button class="pill" onclick="logout()">🚪 Logout</button><button class="pill" onclick="delAccount()">Delete account</button></div></div>`;
}
async function saveSettings(){let av=$('#s-ava').value;const f=$('#s-file').files[0];if(f){const u=await uploadFile(f);av=u.url;}const d=await api('/api/me',{method:'PUT',body:JSON.stringify({full_name:$('#s-name').value,bio:$('#s-bio').value,avatar:av,is_private:$('#s-priv').checked,theme:$('#s-theme').value})});ME=d.user;setTheme(d.user.theme);toast('Saved ✅');}
async function changePass(){try{await api('/api/me/password',{method:'PUT',body:JSON.stringify({current:$('#p-cur').value,newPass:$('#p-new').value})});toast('Password changed ✅');}catch(e){toast(e.message);}}
async function delAccount(){if(confirm('Permanently delete your account?')){await api('/api/me',{method:'DELETE'});TOKEN='';localStorage.removeItem('ps_token');location.reload();}}
async function notifPrefs(){modal(`<h3>🔔 Notifications</h3><label><input type="checkbox" id="np-l" checked style="width:auto"> Likes</label><br><label><input type="checkbox" id="np-c" checked style="width:auto"> Comments</label><br><label><input type="checkbox" id="np-f" checked style="width:auto"> Follows</label><br><label><input type="checkbox" id="np-m" checked style="width:auto"> Messages</label><br><button class="btn" onclick="saveNp()">Save</button>`);}
async function saveNp(){await api('/api/me/notif-prefs',{method:'PUT',body:JSON.stringify({likes:$('#np-l').checked?1:0,comments:$('#np-c').checked?1:0,follows:$('#np-f').checked?1:0,messages:$('#np-m').checked?1:0})});closeModal();toast('Preferences saved');}

// ---------- ADMIN ----------
async function renderAdmin(){
  if(!ME?.is_admin)return view().innerHTML='<p>Admin only 🛡️</p>';
  const s=await api('/api/admin/stats');const u=await api('/api/admin/users');const r=await api('/api/admin/reports');
  view().innerHTML=`<h3>🛡️ Admin Panel</h3><div class="admin-grid">${[['👥 Users',s.users],['📷 Posts',s.posts],['🎬 Reels',s.reels],['📖 Stories',s.stories],['💬 Msgs',s.messages],['🚩 Reports',s.reports],['❤️ Likes',s.likes],['💬 Comments',s.comments]].map(([k,v])=>`<div class="stat-card"><b>${v}</b>${k}</div>`).join('')}</div>
  <h4>🚩 Reported content</h4>${r.reports.map(x=>`<div class="user-row"><div class="grow"><b>${x.target_type}</b> ${esc(x.target_id)} — ${esc(x.reason)} <small>by ${esc(x.reporter||'')} · ${x.status}</small></div><button class="pill" onclick="adminReport('${x.id}','resolve')">Resolve/Delete</button><button class="pill" onclick="adminReport('${x.id}','dismiss')">Dismiss</button></div>`).join('')||'<p>No reports</p>'}
  <h4 style="margin-top:12px">👥 All users</h4>${u.users.map(x=>`<div class="user-row"><img class="avatar" src="${x.avatar||avatar(x)}"><div class="grow"><b>${esc(x.username)}</b> ${x.is_verified?'✔':''} ${x.is_banned?'🚫 BANNED':''}<br><small>${esc(x.email)} · 📷${x.posts_count} 👥${x.followers_count}</small></div><button class="pill" onclick="adminUser('${x.id}','verify')">✔</button><button class="pill" onclick="adminUser('${x.id}','${x.is_banned?'unban':'ban'}')">${x.is_banned?'Unban':'Ban'}</button><button class="pill" onclick="adminUser('${x.id}','delete')">🗑</button></div>`).join('')}`;
}
async function adminUser(id,a){if(!confirm(a+' user?'))return;await api(`/api/admin/users/${id}/${a}`,{method:'POST'});renderAdmin();}
async function adminReport(id,a){await api(`/api/admin/reports/${id}/${a}`,{method:'POST'});renderAdmin();toast('Done');}

// ---------- BOOT ----------
async function boot(){
  if(!TOKEN){showAuth('login');return;}
  try{
    const d=await api('/api/me');ME=d.user;setTheme(ME.theme||localStorage.getItem('ps_theme')||'light');
    $('#auth-screen').classList.add('hidden');$('#app').classList.remove('hidden');
    renderNav();go('home');
    try{SOCKET=io();SOCKET.emit('join',ME.id);SOCKET.on('message',()=>{if(ROUTE==='messages'&&chatWith)openChat(chatWith);else toast('💬 New message!');});SOCKET.on('notification',n=>toast('🔔 '+n.text));setInterval(()=>SOCKET.emit('heartbeat',ME.id),30000);}catch(e){}
    setInterval(pollNotifs,10000);pollNotifs();
  }catch(e){TOKEN='';localStorage.removeItem('ps_token');showAuth('login');}
}
$('#logout-btn').onclick=logout;$('#theme-btn').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');$('#theme-btn-m').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');$('#notif-bell').onclick=()=>go('notifications');
boot();
