const express = require('express');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { randomUUID } = require('crypto');
// Node 22+ built-in sqlite (Node 24 has node:sqlite)
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } catch(e){ console.error('node:sqlite not available, need Node 22+'); process.exit(1); }

const JWT_SECRET = process.env.JWT_SECRET || 'picshare-super-secret-2026';
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'picshare.db');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
if(!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, {recursive:true});

const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode = WAL;`);

db.exec(`
CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, full_name TEXT DEFAULT '', bio TEXT DEFAULT '',
 avatar TEXT DEFAULT '', is_private INTEGER DEFAULT 0, is_verified INTEGER DEFAULT 0,
 is_admin INTEGER DEFAULT 0, is_banned INTEGER DEFAULT 0, email_verified INTEGER DEFAULT 0,
 verification_token TEXT DEFAULT '', reset_token TEXT DEFAULT '', reset_expiry INTEGER DEFAULT 0,
 online_at INTEGER DEFAULT 0, notif_prefs TEXT DEFAULT '{"likes":1,"comments":1,"follows":1,"messages":1}',
 theme TEXT DEFAULT 'light', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS posts(
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, caption TEXT DEFAULT '',
 media_type TEXT DEFAULT 'image', media_url TEXT DEFAULT '', hashtags TEXT DEFAULT '[]',
 likes_count INTEGER DEFAULT 0, comments_count INTEGER DEFAULT 0, shares_count INTEGER DEFAULT 0,
 created_at INTEGER
);
CREATE TABLE IF NOT EXISTS likes(id TEXT PRIMARY KEY, user_id TEXT, post_id TEXT, created_at INTEGER, UNIQUE(user_id, post_id));
CREATE TABLE IF NOT EXISTS saves(id TEXT PRIMARY KEY, user_id TEXT, post_id TEXT, created_at INTEGER, UNIQUE(user_id, post_id));
CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, post_id TEXT, user_id TEXT, text TEXT, parent_id TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS follows(id TEXT PRIMARY KEY, follower_id TEXT, following_id TEXT, status TEXT DEFAULT 'accepted', created_at INTEGER, UNIQUE(follower_id, following_id));
CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY, user_id TEXT, media_type TEXT, media_url TEXT, caption TEXT DEFAULT '', expires_at INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS story_views(id TEXT PRIMARY KEY, story_id TEXT, viewer_id TEXT, created_at INTEGER, UNIQUE(story_id, viewer_id));
CREATE TABLE IF NOT EXISTS story_reactions(id TEXT PRIMARY KEY, story_id TEXT, user_id TEXT, emoji TEXT, text TEXT DEFAULT '', created_at INTEGER);
CREATE TABLE IF NOT EXISTS reels(id TEXT PRIMARY KEY, user_id TEXT, video_url TEXT, caption TEXT DEFAULT '', views INTEGER DEFAULT 0, likes_count INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS reel_likes(id TEXT PRIMARY KEY, reel_id TEXT, user_id TEXT, created_at INTEGER, UNIQUE(reel_id, user_id));
CREATE TABLE IF NOT EXISTS reel_comments(id TEXT PRIMARY KEY, reel_id TEXT, user_id TEXT, text TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS reel_views(id TEXT PRIMARY KEY, reel_id TEXT, user_id TEXT, created_at INTEGER, UNIQUE(reel_id, user_id));
CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, sender_id TEXT, receiver_id TEXT, text TEXT DEFAULT '', media_url TEXT DEFAULT '', media_type TEXT DEFAULT '', seen INTEGER DEFAULT 0, delivered INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT, actor_id TEXT, type TEXT, ref_id TEXT DEFAULT '', text TEXT, read INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, reporter_id TEXT, target_type TEXT, target_id TEXT, reason TEXT, status TEXT DEFAULT 'pending', created_at INTEGER);
CREATE TABLE IF NOT EXISTS blocks(id TEXT PRIMARY KEY, blocker_id TEXT, blocked_id TEXT, created_at INTEGER, UNIQUE(blocker_id, blocked_id));
`);

// seed admin
const adminExists = db.prepare("SELECT id FROM users WHERE email=?").get("admin@picshare.app");
if(!adminExists){
  const hash = bcrypt.hashSync("admin123",10);
  db.prepare("INSERT INTO users(id,username,email,password_hash,full_name,bio,avatar,is_private,is_verified,is_admin,is_banned,email_verified,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(randomUUID(),"picshare_admin","admin@picshare.app",hash,"PicShare Admin","Official PicShare account ✨","","0",1,1,0,1,Date.now());
  console.log("Seeded admin: admin@picshare.app / admin123");
}

const app = express();
const server = http.createServer(app);
const io = new Server(server,{cors:{origin:"*"}});
app.use(cors()); app.use(express.json({limit:'20mb'}));
app.use('/uploads', express.static(UPLOAD_DIR));
app.use(express.static(path.join(__dirname,'public')));

const storage = multer.diskStorage({destination:UPLOAD_DIR, filename:(req,file,cb)=>{const ext=path.extname(file.originalname)||'';cb(null, Date.now()+'-'+Math.round(Math.random()*1e6)+ext);}});
const upload = multer({storage, limits:{fileSize:100*1024*1024}, fileFilter:(req,file,cb)=>{cb(null,true);}});

const now = ()=>Date.now();
const uid = ()=>randomUUID();
function signToken(user){ return jwt.sign({id:user.id}, JWT_SECRET, {expiresIn:'30d'}); }
function auth(req,res,next){
  const h = req.headers.authorization||'';
  const t = h.startsWith('Bearer ')? h.slice(7): null;
  if(!t) return res.status(401).json({error:'Not authenticated'});
  try{ const p = jwt.verify(t, JWT_SECRET);
    const u = db.prepare("SELECT * FROM users WHERE id=?").get(p.id);
    if(!u) return res.status(401).json({error:'User not found'});
    if(u.is_banned) return res.status(403).json({error:'Account suspended. Contact support.'});
    delete u.password_hash; req.user=u; next();
  }catch(e){ return res.status(401).json({error:'Invalid token'}); }
}
function optionalAuth(req,res,next){
  const h=req.headers.authorization||''; const t=h.startsWith('Bearer ')?h.slice(7):null;
  if(t){ try{ const p=jwt.verify(t,JWT_SECRET); const u=db.prepare("SELECT * FROM users WHERE id=?").get(p.id); if(u){delete u.password_hash; req.user=u;} }catch(e){} }
  next();
}
function pubUser(u, meId){
  if(!u) return null;
  const followers = db.prepare("SELECT COUNT(*) c FROM follows WHERE following_id=? AND status='accepted'").get(u.id).c;
  const following = db.prepare("SELECT COUNT(*) c FROM follows WHERE follower_id=? AND status='accepted'").get(u.id).c;
  const posts = db.prepare("SELECT COUNT(*) c FROM posts WHERE user_id=?").get(u.id).c;
  const reels = db.prepare("SELECT COUNT(*) c FROM reels WHERE user_id=?").get(u.id).c;
  let isFollowing=false, hasRequested=false, isFollowedBy=false;
  if(meId && meId!==u.id){
    const f1=db.prepare("SELECT * FROM follows WHERE follower_id=? AND following_id=?").get(meId,u.id);
    if(f1){ isFollowing = f1.status==='accepted'; hasRequested = f1.status==='pending'; }
    const f2=db.prepare("SELECT * FROM follows WHERE follower_id=? AND following_id=?").get(u.id,meId);
    if(f2 && f2.status==='accepted') isFollowedBy=true;
  }
  const blocked = meId? !!db.prepare("SELECT id FROM blocks WHERE blocker_id=? AND blocked_id=?").get(meId,u.id):false;
  return {id:u.id, username:u.username, email:u.email, full_name:u.full_name, bio:u.bio, avatar:u.avatar,
    is_private:!!u.is_private, is_verified:!!u.is_verified, is_admin:!!u.is_admin, email_verified:!!u.email_verified,
    online: (Date.now()-(u.online_at||0))<120000, followers_count:followers, following_count:following,
    posts_count:posts, reels_count:reels, isFollowing, hasRequested, isFollowedBy, blocked, theme:u.theme, created_at:u.created_at};
}
function notify(userId, actorId, type, text, refId=''){
  if(!userId || userId===actorId) return;
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(userId);
  if(!u) return;
  try{ const prefs = JSON.parse(u.notif_prefs||'{}');
    const map={like:'likes',comment:'comments',follow:'follows',message:'messages',mention:'comments',story:'comments',reel:'likes',report:'follows'};
    if(prefs[map[type]||type]===0) return;
  }catch(e){}
  db.prepare("INSERT INTO notifications(id,user_id,actor_id,type,ref_id,text,read,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(uid(),userId,actorId,type,refId,text,0,now());
  io.to('user_'+userId).emit('notification',{type,text,actorId,refId});
}
function extractHashtags(caption){ const m=(caption||'').match(/#(\w+)/g)||[]; return [...new Set(m.map(s=>s.toLowerCase()))]; }
function enrichPost(p, meId){
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(p.user_id);
  const liked = meId? !!db.prepare("SELECT id FROM likes WHERE user_id=? AND post_id=?").get(meId,p.id):false;
  const saved = meId? !!db.prepare("SELECT id FROM saves WHERE user_id=? AND post_id=?").get(meId,p.id):false;
  const comments = db.prepare("SELECT c.*, u.username, u.avatar, u.is_verified FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=? ORDER BY c.created_at ASC LIMIT 100").all(p.id);
  // nest replies
  const top = comments.filter(c=>!c.parent_id).map(c=>({...c, replies: comments.filter(r=>r.parent_id===c.id)}));
  return {...p, hashtags: JSON.parse(p.hashtags||'[]'), user: u?{id:u.id,username:u.username,avatar:u.avatar,is_verified:!!u.is_verified}:null, liked, saved, comments: top, comments_count: db.prepare("SELECT COUNT(*) c FROM comments WHERE post_id=?").get(p.id).c};
}
function enrichReel(r, meId){
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(r.user_id);
  const liked = meId? !!db.prepare("SELECT id FROM reel_likes WHERE reel_id=? AND user_id=?").get(r.id,meId):false;
  let isFollowing=false;
  if(meId && meId!==r.user_id){ const f=db.prepare("SELECT * FROM follows WHERE follower_id=? AND following_id=?").get(meId,r.user_id); isFollowing = !!(f&&f.status==='accepted'); }
  const comments = db.prepare("SELECT rc.*, u.username, u.avatar FROM reel_comments rc JOIN users u ON u.id=rc.user_id WHERE rc.reel_id=? ORDER BY rc.created_at DESC LIMIT 50").all(r.id);
  return {...r, user: u?{id:u.id,username:u.username,avatar:u.avatar,is_verified:!!u.is_verified}:null, liked, isFollowing, comments};
}

// heartbeat online
setInterval(()=>{ db.exec(`DELETE FROM stories WHERE expires_at < ${Date.now()}`); }, 60*1000);

// ===== AUTH =====
app.post('/api/register',(req,res)=>{
  let {username,email,password,full_name}=req.body||{};
  username=(username||'').trim().toLowerCase().replace(/[^a-z0-9_.]/g,''); email=(email||'').trim().toLowerCase(); password=password||'';
  if(!username||username.length<3) return res.status(400).json({error:'Username must be at least 3 characters'});
  if(!email.includes('@')) return res.status(400).json({error:'Invalid email'});
  if(password.length<6) return res.status(400).json({error:'Password must be at least 6 characters'});
  if(db.prepare("SELECT id FROM users WHERE username=?").get(username)) return res.status(400).json({error:'Username already taken'});
  if(db.prepare("SELECT id FROM users WHERE email=?").get(email)) return res.status(400).json({error:'Email already registered'});
  const hash=bcrypt.hashSync(password,10); const id=uid(); const vtoken=uid();
  db.prepare("INSERT INTO users(id,username,email,password_hash,full_name,email_verified,verification_token,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id,username,email,hash,full_name||'',0,vtoken,now());
  const user=db.prepare("SELECT * FROM users WHERE id=?").get(id);
  const token=signToken(user);
  res.json({token, user:pubUser(user,id), verifyLink:`/api/verify/${vtoken}`, message:'Account created! Please verify your email (demo: auto link returned).'});
});
app.post('/api/login',(req,res)=>{
  const {identifier,password}=req.body||{};
  if(!identifier||!password) return res.status(400).json({error:'Enter email/username and password'});
  const key=String(identifier).trim().toLowerCase();
  const u=db.prepare("SELECT * FROM users WHERE email=? OR username=?").get(key,key);
  if(!u) return res.status(400).json({error:'Account not found'});
  if(u.is_banned) return res.status(403).json({error:'Account suspended'});
  if(!bcrypt.compareSync(password,u.password_hash)) return res.status(400).json({error:'Incorrect password'});
  db.prepare("UPDATE users SET online_at=? WHERE id=?").run(now(),u.id);
  const token=signToken(u); delete u.password_hash;
  res.json({token, user:pubUser(u,u.id)});
});
app.post('/api/logout',auth,(req,res)=>{ db.prepare("UPDATE users SET online_at=? WHERE id=?").run(0,req.user.id); res.json({ok:true}); });
app.get('/api/verify/:token',(req,res)=>{
  const u=db.prepare("SELECT * FROM users WHERE verification_token=?").get(req.params.token);
  if(!u) return res.status(400).send('Invalid verification link');
  db.prepare("UPDATE users SET email_verified=1, verification_token='' WHERE id=?").run(u.id);
  res.send('<h2 style="font-family:sans-serif">✅ Email verified! You can now close this tab and log in to PicShare.</h2>');
});
app.post('/api/forgot',(req,res)=>{
  const {email}=req.body||{};
  const u=db.prepare("SELECT * FROM users WHERE email=?").get(String(email||'').trim().toLowerCase());
  if(!u) return res.json({message:'If the email exists, a reset link was sent (demo).'});
  const t=uid();
  db.prepare("UPDATE users SET reset_token=?, reset_expiry=? WHERE id=?").run(t, now()+3600*1000, u.id);
  res.json({message:'Reset link generated (demo mode — no email server).', resetLink:`/api/reset/${t}`, resetToken:t});
});
app.post('/api/reset/:token',(req,res)=>{
  const u=db.prepare("SELECT * FROM users WHERE reset_token=?").get(req.params.token);
  if(!u||u.reset_expiry<now()) return res.status(400).json({error:'Reset link expired'});
  const {password}=req.body||{};
  if(!password||password.length<6) return res.status(400).json({error:'Password must be at least 6 characters'});
  db.prepare("UPDATE users SET password_hash=?, reset_token='', reset_expiry=0 WHERE id=?").run(bcrypt.hashSync(password,10),u.id);
  res.json({message:'Password reset successful. Please log in.'});
});
app.get('/api/me',auth,(req,res)=>{ db.prepare("UPDATE users SET online_at=? WHERE id=?").run(now(),req.user.id); res.json({user:pubUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id),req.user.id)}); });
app.put('/api/me',auth,(req,res)=>{
  const {full_name,bio,avatar,is_private,theme}=req.body||{};
  db.prepare("UPDATE users SET full_name=?, bio=?, avatar=?, is_private=?, theme=? WHERE id=?")
    .run(String(full_name||'').slice(0,80), String(bio||'').slice(0,300), String(avatar||req.user.avatar).slice(0,2000), is_private?1:0, theme==='dark'?'dark':'light', req.user.id);
  res.json({user:pubUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id),req.user.id)});
});
app.put('/api/me/password',auth,(req,res)=>{
  const {current,newPass}=req.body||{};
  const u=db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if(!bcrypt.compareSync(current||'',u.password_hash)) return res.status(400).json({error:'Current password incorrect'});
  if(!newPass||newPass.length<6) return res.status(400).json({error:'New password too short'});
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(bcrypt.hashSync(newPass,10),u.id);
  res.json({message:'Password changed'});
});
app.delete('/api/me',auth,(req,res)=>{
  const id=req.user.id;
  ['likes','saves'].forEach(t=>db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(id));
  db.prepare("DELETE FROM comments WHERE user_id=?").run(id);
  db.prepare("DELETE FROM posts WHERE user_id=?").run(id);
  db.prepare("DELETE FROM reels WHERE user_id=?").run(id);
  db.prepare("DELETE FROM stories WHERE user_id=?").run(id);
  db.prepare("DELETE FROM follows WHERE follower_id=? OR following_id=?").run(id,id);
  db.prepare("DELETE FROM messages WHERE sender_id=? OR receiver_id=?").run(id,id);
  db.prepare("DELETE FROM users WHERE id=?").run(id);
  res.json({ok:true});
});
app.post('/api/upload',auth,upload.single('file'),(req,res)=>{
  if(!req.file) return res.status(400).json({error:'No file'});
  const url='/uploads/'+req.file.filename;
  res.json({url, media_type: (req.file.mimetype||'').startsWith('video')?'video':'image'});
});

// ===== POSTS =====
app.get('/api/posts',optionalAuth,(req,res)=>{
  const meId=req.user?.id;
  let rows=db.prepare("SELECT * FROM posts ORDER BY created_at DESC LIMIT 100").all();
  // hide posts of users who blocked me or I blocked, and private accounts I'm not following
  rows=rows.filter(p=>{
    const owner=db.prepare("SELECT * FROM users WHERE id=?").get(p.user_id); if(!owner) return false;
    if(meId){
      if(db.prepare("SELECT id FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(meId,p.user_id,p.user_id,meId)) return false;
      if(owner.is_private && owner.id!==meId){
        const f=db.prepare("SELECT * FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").get(meId,owner.id);
        if(!f && !owner.is_admin) return false;
      }
    } else { if(owner.is_private) return false; }
    return true;
  });
  res.json({posts:rows.map(p=>enrichPost(p,meId))});
});
app.post('/api/posts',auth,upload.single('file'),(req,res)=>{
  const caption=String(req.body.caption||'').slice(0,2000);
  let media_url=String(req.body.media_url||'');
  let media_type=String(req.body.media_type||'image');
  if(req.file){ media_url='/uploads/'+req.file.filename; media_type=(req.file.mimetype||'').startsWith('video')?'video':'image'; }
  if(!media_url) return res.status(400).json({error:'Photo or video required'});
  const id=uid(); const tags=JSON.stringify(extractHashtags(caption));
  db.prepare("INSERT INTO posts(id,user_id,caption,media_type,media_url,hashtags,created_at) VALUES(?,?,?,?,?,?,?)").run(id,req.user.id,caption,media_type,media_url,tags,now());
  res.json({post:enrichPost(db.prepare("SELECT * FROM posts WHERE id=?").get(id),req.user.id)});
});
app.put('/api/posts/:id',auth,(req,res)=>{
  const p=db.prepare("SELECT * FROM posts WHERE id=?").get(req.params.id);
  if(!p) return res.status(404).json({error:'Not found'});
  if(p.user_id!==req.user.id && !req.user.is_admin) return res.status(403).json({error:'Not allowed'});
  db.prepare("UPDATE posts SET caption=?, hashtags=? WHERE id=?").run(String(req.body.caption||'').slice(0,2000), JSON.stringify(extractHashtags(req.body.caption||'')), p.id);
  res.json({post:enrichPost(db.prepare("SELECT * FROM posts WHERE id=?").get(p.id),req.user.id)});
});
app.delete('/api/posts/:id',auth,(req,res)=>{
  const p=db.prepare("SELECT * FROM posts WHERE id=?").get(req.params.id);
  if(!p) return res.status(404).json({error:'Not found'});
  if(p.user_id!==req.user.id && !req.user.is_admin) return res.status(403).json({error:'Not allowed'});
  db.prepare("DELETE FROM posts WHERE id=?").run(p.id);
  db.prepare("DELETE FROM likes WHERE post_id=?").run(p.id);
  db.prepare("DELETE FROM comments WHERE post_id=?").run(p.id);
  res.json({ok:true});
});
app.post('/api/posts/:id/like',auth,(req,res)=>{
  const p=db.prepare("SELECT * FROM posts WHERE id=?").get(req.params.id);
  if(!p) return res.status(404).json({error:'Not found'});
  const ex=db.prepare("SELECT id FROM likes WHERE user_id=? AND post_id=?").get(req.user.id,p.id);
  if(ex){ db.prepare("DELETE FROM likes WHERE id=?").run(ex.id); }
  else{ db.prepare("INSERT INTO likes(id,user_id,post_id,created_at) VALUES(?,?,?,?)").run(uid(),req.user.id,p.id,now());
    notify(p.user_id,req.user.id,'like',`${req.user.username} liked your post`,p.id); }
  const count=db.prepare("SELECT COUNT(*) c FROM likes WHERE post_id=?").get(p.id).c;
  db.prepare("UPDATE posts SET likes_count=? WHERE id=?").run(count,p.id);
  res.json({liked:!ex, likes_count:count});
});
app.post('/api/posts/:id/save',auth,(req,res)=>{
  const ex=db.prepare("SELECT id FROM saves WHERE user_id=? AND post_id=?").get(req.user.id,req.params.id);
  if(ex) db.prepare("DELETE FROM saves WHERE id=?").run(ex.id);
  else db.prepare("INSERT INTO saves(id,user_id,post_id,created_at) VALUES(?,?,?,?)").run(uid(),req.user.id,req.params.id,now());
  res.json({saved:!ex});
});
app.get('/api/saved',auth,(req,res)=>{
  const rows=db.prepare("SELECT p.* FROM saves s JOIN posts p ON p.id=s.post_id WHERE s.user_id=? ORDER BY s.created_at DESC").all(req.user.id);
  res.json({posts:rows.map(p=>enrichPost(p,req.user.id))});
});
app.post('/api/posts/:id/share',auth,(req,res)=>{
  db.prepare("UPDATE posts SET shares_count=shares_count+1 WHERE id=?").run(req.params.id);
  res.json({ok:true, link:`${req.protocol}://${req.get('host')}/#post-${req.params.id}`});
});
app.post('/api/posts/:id/comments',auth,(req,res)=>{
  const {text,parent_id}=req.body||{};
  if(!text||!String(text).trim()) return res.status(400).json({error:'Empty comment'});
  const p=db.prepare("SELECT * FROM posts WHERE id=?").get(req.params.id);
  if(!p) return res.status(404).json({error:'Not found'});
  const id=uid();
  db.prepare("INSERT INTO comments(id,post_id,user_id,text,parent_id,created_at) VALUES(?,?,?,?,?,?)").run(id,p.id,req.user.id,String(text).slice(0,500),String(parent_id||''),now());
  notify(p.user_id,req.user.id,'comment',`${req.user.username} commented: ${String(text).slice(0,60)}`,p.id);
  res.json({ok:true});
});
app.delete('/api/comments/:id',auth,(req,res)=>{
  const c=db.prepare("SELECT * FROM comments WHERE id=?").get(req.params.id);
  if(!c) return res.status(404).json({error:'Not found'});
  const p=db.prepare("SELECT * FROM posts WHERE id=?").get(c.post_id);
  if(c.user_id!==req.user.id && p?.user_id!==req.user.id && !req.user.is_admin) return res.status(403).json({error:'Not allowed'});
  db.prepare("DELETE FROM comments WHERE id=? OR parent_id=?").run(c.id,c.id);
  res.json({ok:true});
});

// ===== REELS =====
app.get('/api/reels',optionalAuth,(req,res)=>{
  const rows=db.prepare("SELECT * FROM reels ORDER BY created_at DESC LIMIT 100").all();
  res.json({reels:rows.map(r=>enrichReel(r,req.user?.id))});
});
app.post('/api/reels',auth,upload.single('file'),(req,res)=>{
  let video_url=String(req.body.video_url||'');
  if(req.file) video_url='/uploads/'+req.file.filename;
  if(!video_url) return res.status(400).json({error:'Video required'});
  const id=uid();
  db.prepare("INSERT INTO reels(id,user_id,video_url,caption,created_at) VALUES(?,?,?,?,?)").run(id,req.user.id,video_url,String(req.body.caption||'').slice(0,500),now());
  res.json({reel:enrichReel(db.prepare("SELECT * FROM reels WHERE id=?").get(id),req.user.id)});
});
app.delete('/api/reels/:id',auth,(req,res)=>{
  const r=db.prepare("SELECT * FROM reels WHERE id=?").get(req.params.id);
  if(!r) return res.status(404).json({error:'Not found'});
  if(r.user_id!==req.user.id && !req.user.is_admin) return res.status(403).json({error:'Not allowed'});
  db.prepare("DELETE FROM reels WHERE id=?").run(r.id); res.json({ok:true});
});
app.post('/api/reels/:id/like',auth,(req,res)=>{
  const ex=db.prepare("SELECT id FROM reel_likes WHERE reel_id=? AND user_id=?").get(req.params.id,req.user.id);
  if(ex) db.prepare("DELETE FROM reel_likes WHERE id=?").run(ex.id);
  else{ db.prepare("INSERT INTO reel_likes(id,reel_id,user_id,created_at) VALUES(?,?,?,?)").run(uid(),req.params.id,req.user.id,now());
    const r=db.prepare("SELECT * FROM reels WHERE id=?").get(req.params.id); if(r) notify(r.user_id,req.user.id,'reel',`${req.user.username} liked your reel`,r.id); }
  const c=db.prepare("SELECT COUNT(*) c FROM reel_likes WHERE reel_id=?").get(req.params.id).c;
  db.prepare("UPDATE reels SET likes_count=? WHERE id=?").run(c,req.params.id);
  res.json({liked:!ex,likes_count:c});
});
app.post('/api/reels/:id/view',optionalAuth,(req,res)=>{
  db.prepare("UPDATE reels SET views=views+1 WHERE id=?").run(req.params.id);
  if(req.user){ try{db.prepare("INSERT INTO reel_views(id,reel_id,user_id,created_at) VALUES(?,?,?,?)").run(uid(),req.params.id,req.user.id,now());}catch(e){} }
  res.json({ok:true});
});
app.post('/api/reels/:id/comments',auth,(req,res)=>{
  const {text}=req.body||{}; if(!text?.trim()) return res.status(400).json({error:'Empty'});
  db.prepare("INSERT INTO reel_comments(id,reel_id,user_id,text,created_at) VALUES(?,?,?,?,?)").run(uid(),req.params.id,req.user.id,String(text).slice(0,500),now());
  const r=db.prepare("SELECT * FROM reels WHERE id=?").get(req.params.id); if(r) notify(r.user_id,req.user.id,'comment',`${req.user.username} commented on your reel`,r.id);
  res.json({ok:true});
});

// ===== STORIES =====
app.get('/api/stories',optionalAuth,(req,res)=>{
  db.exec(`DELETE FROM stories WHERE expires_at < ${Date.now()}`);
  const rows=db.prepare("SELECT s.*, u.username, u.avatar FROM stories s JOIN users u ON u.id=s.user_id ORDER BY s.created_at DESC LIMIT 100").all();
  const meId=req.user?.id;
  const grouped={};
  rows.forEach(s=>{
    if(meId && db.prepare("SELECT id FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(meId,s.user_id,s.user_id,meId)) return;
    (grouped[s.user_id]=grouped[s.user_id]||{user_id:s.user_id,username:s.username,avatar:s.avatar,stories:[]}).stories.push({...s, viewed: meId? !!db.prepare("SELECT id FROM story_views WHERE story_id=? AND viewer_id=?").get(s.id,meId):false});
  });
  res.json({groups:Object.values(grouped)});
});
app.post('/api/stories',auth,upload.single('file'),(req,res)=>{
  let media_url=String(req.body.media_url||''); let media_type=String(req.body.media_type||'image');
  if(req.file){ media_url='/uploads/'+req.file.filename; media_type=(req.file.mimetype||'').startsWith('video')?'video':'image'; }
  if(!media_url) return res.status(400).json({error:'Media required'});
  const id=uid();
  db.prepare("INSERT INTO stories(id,user_id,media_type,media_url,caption,expires_at,created_at) VALUES(?,?,?,?,?,?,?)")
    .run(id,req.user.id,media_type,media_url,String(req.body.caption||'').slice(0,300),now()+24*3600*1000,now());
  res.json({ok:true,id});
});
app.delete('/api/stories/:id',auth,(req,res)=>{
  const s=db.prepare("SELECT * FROM stories WHERE id=?").get(req.params.id);
  if(!s) return res.status(404).json({error:'Not found'});
  if(s.user_id!==req.user.id && !req.user.is_admin) return res.status(403).json({error:'Not allowed'});
  db.prepare("DELETE FROM stories WHERE id=?").run(s.id); res.json({ok:true});
});
app.post('/api/stories/:id/view',auth,(req,res)=>{
  try{db.prepare("INSERT INTO story_views(id,story_id,viewer_id,created_at) VALUES(?,?,?,?)").run(uid(),req.params.id,req.user.id,now());}catch(e){}
  res.json({ok:true});
});
app.get('/api/stories/:id/viewers',auth,(req,res)=>{
  const s=db.prepare("SELECT * FROM stories WHERE id=?").get(req.params.id);
  if(!s||s.user_id!==req.user.id) return res.status(403).json({error:'Not allowed'});
  const rows=db.prepare("SELECT u.id,u.username,u.avatar FROM story_views v JOIN users u ON u.id=v.viewer_id WHERE v.story_id=?").all(s.id);
  const reacts=db.prepare("SELECT r.*, u.username FROM story_reactions r JOIN users u ON u.id=r.user_id WHERE r.story_id=?").all(s.id);
  res.json({viewers:rows,reactions:reacts});
});
app.post('/api/stories/:id/react',auth,(req,res)=>{
  const s=db.prepare("SELECT * FROM stories WHERE id=?").get(req.params.id);
  if(!s) return res.status(404).json({error:'Not found'});
  const {emoji,text}=req.body||{};
  db.prepare("INSERT INTO story_reactions(id,story_id,user_id,emoji,text,created_at) VALUES(?,?,?,?,?,?)").run(uid(),s.id,req.user.id,String(emoji||'❤️').slice(0,10),String(text||'').slice(0,300),now());
  notify(s.user_id,req.user.id,'story',`${req.user.username} reacted ${emoji||'❤️'} to your story`,s.id);
  // also deliver as message reply
  db.prepare("INSERT INTO messages(id,sender_id,receiver_id,text,created_at) VALUES(?,?,?,?,?)").run(uid(),req.user.id,s.user_id,`Story reply ${emoji||''} ${String(text||'')}`.slice(0,500),now());
  res.json({ok:true});
});

// ===== FOLLOW =====
app.post('/api/follow/:id',auth,(req,res)=>{
  const target=db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id);
  if(!target||target.id===req.user.id) return res.status(400).json({error:'Invalid user'});
  if(db.prepare("SELECT id FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").get(req.user.id,target.id,target.id,req.user.id)) return res.status(403).json({error:'Not allowed'});
  const ex=db.prepare("SELECT * FROM follows WHERE follower_id=? AND following_id=?").get(req.user.id,target.id);
  if(ex){ db.prepare("DELETE FROM follows WHERE id=?").run(ex.id); return res.json({following:false}); }
  const status = target.is_private? 'pending':'accepted';
  db.prepare("INSERT INTO follows(id,follower_id,following_id,status,created_at) VALUES(?,?,?,?,?)").run(uid(),req.user.id,target.id,status,now());
  if(status==='accepted') notify(target.id,req.user.id,'follow',`${req.user.username} started following you`,req.user.id);
  else notify(target.id,req.user.id,'follow',`${req.user.username} requested to follow you`,req.user.id);
  res.json({following:status==='accepted', requested:status==='pending'});
});
app.get('/api/users/:id/followers',optionalAuth,(req,res)=>{
  const rows=db.prepare("SELECT u.* FROM follows f JOIN users u ON u.id=f.follower_id WHERE f.following_id=? AND f.status='accepted'").all(req.params.id);
  res.json({users:rows.map(u=>pubUser(u,req.user?.id))});
});
app.get('/api/users/:id/following',optionalAuth,(req,res)=>{
  const rows=db.prepare("SELECT u.* FROM follows f JOIN users u ON u.id=f.following_id WHERE f.follower_id=? AND f.status='accepted'").all(req.params.id);
  res.json({users:rows.map(u=>pubUser(u,req.user?.id))});
});
app.get('/api/follow-requests',auth,(req,res)=>{
  const rows=db.prepare("SELECT u.* FROM follows f JOIN users u ON u.id=f.follower_id WHERE f.following_id=? AND f.status='pending'").all(req.user.id);
  res.json({users:rows.map(u=>pubUser(u,req.user.id))});
});
app.post('/api/follow-requests/:id/:action',auth,(req,res)=>{
  const f=db.prepare("SELECT * FROM follows WHERE follower_id=? AND following_id=? AND status='pending'").get(req.params.id,req.user.id);
  if(!f) return res.status(404).json({error:'Not found'});
  if(req.params.action==='accept'){ db.prepare("UPDATE follows SET status='accepted' WHERE id=?").run(f.id); }
  else db.prepare("DELETE FROM follows WHERE id=?").run(f.id);
  res.json({ok:true});
});

// ===== SEARCH / EXPLORE =====
app.get('/api/search',optionalAuth,(req,res)=>{
  const q=String(req.query.q||'').trim().toLowerCase();
  if(!q) return res.json({users:[],posts:[],reels:[],hashtags:[]});
  const users=db.prepare("SELECT * FROM users WHERE (username LIKE ? OR full_name LIKE ?) AND is_banned=0 LIMIT 20").all(`%${q}%`,`%${q}%`);
  const posts=db.prepare("SELECT * FROM posts WHERE caption LIKE ? ORDER BY likes_count DESC LIMIT 30").all(`%${q}%`);
  const reels=db.prepare("SELECT * FROM reels WHERE caption LIKE ? LIMIT 20").all(`%${q}%`);
  const tagRows=db.prepare("SELECT hashtags FROM posts").all();
  const tagCount={};
  tagRows.forEach(r=>{try{JSON.parse(r.hashtags||'[]').forEach(t=>{ if(t.includes(q)) tagCount[t]=(tagCount[t]||0)+1; });}catch(e){}});
  const hashtags=Object.entries(tagCount).sort((a,b)=>b[1]-a[1]).slice(0,15).map(([tag,count])=>({tag,count}));
  res.json({users:users.map(u=>pubUser(u,req.user?.id)), posts:posts.map(p=>enrichPost(p,req.user?.id)), reels:reels.map(r=>enrichReel(r,req.user?.id)), hashtags});
});
app.get('/api/explore',optionalAuth,(req,res)=>{
  const posts=db.prepare("SELECT * FROM posts ORDER BY likes_count DESC, created_at DESC LIMIT 40").all();
  const reels=db.prepare("SELECT * FROM reels ORDER BY views DESC LIMIT 20").all();
  let users=db.prepare("SELECT * FROM users WHERE is_banned=0 ORDER BY created_at DESC LIMIT 50").all();
  if(req.user) users=users.filter(u=>u.id!==req.user.id && !db.prepare("SELECT id FROM follows WHERE follower_id=? AND following_id=?").get(req.user.id,u.id));
  users=users.slice(0,10);
  res.json({posts:posts.map(p=>enrichPost(p,req.user?.id)), reels:reels.map(r=>enrichReel(r,req.user?.id)), suggested:users.map(u=>pubUser(u,req.user?.id))});
});
app.get('/api/users/:id',optionalAuth,(req,res)=>{
  const u=db.prepare("SELECT * FROM users WHERE id=? OR username=?").get(req.params.id,req.params.id);
  if(!u) return res.status(404).json({error:'User not found'});
  const meId=req.user?.id;
  const profile=pubUser(u,meId);
  let posts=[], reels=[];
  const canSee = !u.is_private || (meId&&(meId===u.id || db.prepare("SELECT id FROM follows WHERE follower_id=? AND following_id=? AND status='accepted'").get(meId,u.id) || req.user?.is_admin));
  if(canSee){
    posts=db.prepare("SELECT * FROM posts WHERE user_id=? ORDER BY created_at DESC").all(u.id).map(p=>enrichPost(p,meId));
    reels=db.prepare("SELECT * FROM reels WHERE user_id=? ORDER BY created_at DESC").all(u.id).map(r=>enrichReel(r,meId));
  }
  res.json({user:profile, posts, reels, locked:!canSee});
});

// ===== MESSAGES =====
app.get('/api/conversations',auth,(req,res)=>{
  // distinct chat partners with last message + unread count
  const partners=db.prepare("SELECT DISTINCT CASE WHEN sender_id=? THEN receiver_id ELSE sender_id END as pid FROM messages WHERE sender_id=? OR receiver_id=?").all(req.user.id,req.user.id,req.user.id);
  const list=partners.map(p=>{
    const u=db.prepare("SELECT * FROM users WHERE id=?").get(p.pid); if(!u) return null;
    const last=db.prepare("SELECT * FROM messages WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?) ORDER BY created_at DESC LIMIT 1").get(req.user.id,p.pid,p.pid,req.user.id);
    const unread=db.prepare("SELECT COUNT(*) c FROM messages WHERE sender_id=? AND receiver_id=? AND seen=0").get(p.pid,req.user.id).c;
    return {user:pubUser(u,req.user.id), last, unread};
  }).filter(Boolean);
  res.json({conversations:list});
});
app.get('/api/messages/:id',auth,(req,res)=>{
  const rows=db.prepare("SELECT * FROM messages WHERE (sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?) ORDER BY created_at ASC LIMIT 200").all(req.user.id,req.params.id,req.params.id,req.user.id);
  db.prepare("UPDATE messages SET seen=1 WHERE sender_id=? AND receiver_id=?").run(req.params.id,req.user.id);
  res.json({messages:rows});
});
app.post('/api/messages/:id',auth,upload.single('file'),(req,res)=>{
  let media_url=String(req.body.media_url||''); let media_type='';
  if(req.file){ media_url='/uploads/'+req.file.filename; media_type=(req.file.mimetype||'').startsWith('video')?'video':'image'; }
  const text=String(req.body.text||'').slice(0,2000);
  if(!text && !media_url) return res.status(400).json({error:'Empty message'});
  const id=uid();
  db.prepare("INSERT INTO messages(id,sender_id,receiver_id,text,media_url,media_type,seen,created_at) VALUES(?,?,?,?,?,?,?,?)").run(id,req.user.id,req.params.id,text,media_url,media_type,0,now());
  const msg=db.prepare("SELECT * FROM messages WHERE id=?").get(id);
  notify(req.params.id,req.user.id,'message',`${req.user.username} sent you a message`,req.user.id);
  io.to('user_'+req.params.id).emit('message',msg);
  res.json({message:msg});
});
app.delete('/api/messages/:id',auth,(req,res)=>{
  const m=db.prepare("SELECT * FROM messages WHERE id=?").get(req.params.id);
  if(!m) return res.status(404).json({error:'Not found'});
  if(m.sender_id!==req.user.id && !req.user.is_admin) return res.status(403).json({error:'Not allowed'});
  db.prepare("DELETE FROM messages WHERE id=?").run(m.id); res.json({ok:true});
});

// ===== NOTIFICATIONS =====
app.get('/api/notifications',auth,(req,res)=>{
  const rows=db.prepare("SELECT n.*, u.username as actor_name, u.avatar as actor_avatar FROM notifications n LEFT JOIN users u ON u.id=n.actor_id WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 50").all(req.user.id);
  const unread=db.prepare("SELECT COUNT(*) c FROM notifications WHERE user_id=? AND read=0").get(req.user.id).c;
  res.json({notifications:rows, unread});
});
app.post('/api/notifications/read',auth,(req,res)=>{
  db.prepare("UPDATE notifications SET read=1 WHERE user_id=?").run(req.user.id); res.json({ok:true});
});

// ===== BLOCK / REPORT / SETTINGS =====
app.post('/api/block/:id',auth,(req,res)=>{
  const ex=db.prepare("SELECT id FROM blocks WHERE blocker_id=? AND blocked_id=?").get(req.user.id,req.params.id);
  if(ex){ db.prepare("DELETE FROM blocks WHERE id=?").run(ex.id); return res.json({blocked:false}); }
  db.prepare("INSERT INTO blocks(id,blocker_id,blocked_id,created_at) VALUES(?,?,?,?)").run(uid(),req.user.id,req.params.id,now());
  db.prepare("DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)").run(req.user.id,req.params.id,req.params.id,req.user.id);
  res.json({blocked:true});
});
app.post('/api/report',auth,(req,res)=>{
  const {target_type,target_id,reason}=req.body||{};
  db.prepare("INSERT INTO reports(id,reporter_id,target_type,target_id,reason,created_at) VALUES(?,?,?,?,?,?)").run(uid(),req.user.id,String(target_type),String(target_id),String(reason||'').slice(0,500),now());
  res.json({ok:true,message:'Report submitted. Our team will review.'});
});
app.put('/api/me/notif-prefs',auth,(req,res)=>{
  db.prepare("UPDATE users SET notif_prefs=? WHERE id=?").run(JSON.stringify(req.body||{}),req.user.id);
  res.json({ok:true});
});

// ===== ADMIN =====
function adminOnly(req,res,next){ if(!req.user?.is_admin) return res.status(403).json({error:'Admin only'}); next(); }
app.get('/api/admin/stats',auth,adminOnly,(req,res)=>{
  const q=(s)=>db.prepare(s).get().c;
  res.json({users:q("SELECT COUNT(*) c FROM users"), posts:q("SELECT COUNT(*) c FROM posts"), reels:q("SELECT COUNT(*) c FROM reels"),
    stories:q("SELECT COUNT(*) c FROM stories"), messages:q("SELECT COUNT(*) c FROM messages"), reports:q("SELECT COUNT(*) c FROM reports WHERE status='pending'"),
    likes:q("SELECT COUNT(*) c FROM likes"), comments:q("SELECT COUNT(*) c FROM comments")});
});
app.get('/api/admin/users',auth,adminOnly,(req,res)=>{
  const rows=db.prepare("SELECT * FROM users ORDER BY created_at DESC LIMIT 200").all();
  res.json({users:rows.map(u=>({...pubUser(u,req.user.id), email:u.email, is_banned:!!u.is_banned, created_at:u.created_at}))});
});
app.post('/api/admin/users/:id/:action',auth,adminOnly,(req,res)=>{
  const u=db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id); if(!u) return res.status(404).json({error:'Not found'});
  const a=req.params.action;
  if(a==='ban') db.prepare("UPDATE users SET is_banned=1 WHERE id=?").run(u.id);
  if(a==='unban') db.prepare("UPDATE users SET is_banned=0 WHERE id=?").run(u.id);
  if(a==='verify') db.prepare("UPDATE users SET is_verified=1 WHERE id=?").run(u.id);
  if(a==='unverify') db.prepare("UPDATE users SET is_verified=0 WHERE id=?").run(u.id);
  if(a==='admin') db.prepare("UPDATE users SET is_admin=1 WHERE id=?").run(u.id);
  if(a==='remove-admin') db.prepare("UPDATE users SET is_admin=0 WHERE id=?").run(u.id);
  if(a==='delete'){ db.prepare("DELETE FROM users WHERE id=?").run(u.id); }
  res.json({ok:true});
});
app.get('/api/admin/reports',auth,adminOnly,(req,res)=>{
  const rows=db.prepare("SELECT r.*, u.username as reporter FROM reports r LEFT JOIN users u ON u.id=r.reporter_id ORDER BY r.created_at DESC LIMIT 100").all();
  res.json({reports:rows});
});
app.post('/api/admin/reports/:id/:action',auth,adminOnly,(req,res)=>{
  const r=db.prepare("SELECT * FROM reports WHERE id=?").get(req.params.id); if(!r) return res.status(404).json({error:'Not found'});
  if(req.params.action==='dismiss') db.prepare("UPDATE reports SET status='dismissed' WHERE id=?").run(r.id);
  if(req.params.action==='resolve'){
    if(r.target_type==='post') db.prepare("DELETE FROM posts WHERE id=?").run(r.target_id);
    if(r.target_type==='reel') db.prepare("DELETE FROM reels WHERE id=?").run(r.target_id);
    if(r.target_type==='user') db.prepare("UPDATE users SET is_banned=1 WHERE id=?").run(r.target_id);
    db.prepare("UPDATE reports SET status='resolved' WHERE id=?").run(r.id);
  }
  res.json({ok:true});
});

// socket.io presence
io.on('connection',(socket)=>{
  socket.on('join',(userId)=>{ socket.join('user_'+userId); });
  socket.on('heartbeat',(userId)=>{ try{db.prepare("UPDATE users SET online_at=? WHERE id=?").run(now(),userId);}catch(e){} });
});

app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
server.listen(PORT,()=>console.log(`✅ PicShare running on http://localhost:${PORT}`));
