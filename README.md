# 📸 PicShare — Instagram-inspired Social Media App

Complete, full-stack, real-backend social app. No demo data — SQLite + file storage + JWT + Socket.io.

## ✨ Features (all working)
- **Auth:** signup, login/logout, forgot/reset password, email verification link, avatar upload, bcrypt + JWT, banned-account guard
- **Feed:** all users' posts, photo/video, like/unlike, double-tap ❤️, comments + replies, share/copy-link, save/bookmark, edit/delete own, latest first
- **Reels:** fullscreen vertical, upload, autoplay via IntersectionObserver, scroll-snap next/prev, like/comment/share, follow creator, views count, mute toggle, captions
- **Stories:** photo/video upload, auto-expire 24h (DB cleanup), view others, emoji react + reply (also delivered as DM), viewers list + reactions, delete own
- **Explore & Search:** users/posts/reels/hashtags, trending, suggested accounts, discover creators
- **Follow:** follow/unfollow, followers/following lists, follow requests (private accounts), public/private toggle, suggested users
- **DMs:** private chat, text + photo/video, polling (3s) + Socket.io live push, online/offline dots, seen/delivered ticks, delete, history, notifications
- **Profile:** avatar, username, full name, bio, counts, posts grid, reels tab, edit, follow/message/block/report, private lock view, share profile
- **Notifications:** follows, likes, comments, messages, story reactions, follow requests — polling + realtime socket push, mark-read
- **Settings:** change password, edit info, private toggle, theme, block users, report users/posts, notification prefs, logout, delete account
- **Admin** (login `admin@picshare.app / admin123`): stats cards, all users, ban/unban, verify, make-admin, delete user, reported queue with resolve (deletes content/bans) / dismiss
- **Extras:** hashtags auto-extract + clickable, saved page, copy links, suggested posts, verification ✔ badge, activity status, light/dark mode
- **UI:** Instagram-style, responsive, sidebar (desktop) + topbar/bottom-nav (mobile), animations, spinners, toasts, error handling

## 🚀 Run locally
```bash
npm install
npm start
# open http://localhost:3000
```
Admin: `admin@picshare.app / admin123`

## 🌐 Deploy
- **Render/Railway/Fly:** `npm install && npm start`, persistent disk for `uploads/` + `picshare.db`
- **VPS:** `node server.js` behind nginx + pm2
- Env: `PORT`, `JWT_SECRET` (set a strong secret in production)

## 🗄️ Database (SQLite, file `picshare.db`)
users, posts, likes, saves, comments, follows, stories, story_views, story_reactions, reels, reel_likes, reel_comments, reel_views, messages, notifications, reports, blocks. Uploads in `uploads/` served at `/uploads/*`. Auth via `Authorization: Bearer <JWT>`.
