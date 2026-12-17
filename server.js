import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { Storage } from 'megajs';

const E = process.env;
for (const k of ['MONGO_URI','MEGA_EMAIL','MEGA_PASSWORD','JWT_SECRET','ADMIN_USER','ADMIN_PASS'])
  if (!E[k]) throw new Error(`.env mein ${k} bharo`);

const User = mongoose.model('User', new mongoose.Schema({
  username: { type: String, unique: true, required: true },
  hash: String, phone: String, role: { type: String, default: 'user' }
}));
const Post = mongoose.model('Post', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  type: { type: String, enum: ['post','story','reel'] },
  text: String, nodeId: String, mime: String, size: Number, filename: String,
  likes: [{ type: mongoose.Schema.Types.ObjectId }],
  comments: [{ name: String, text: String }]
}, { timestamps: true }));

await mongoose.connect(E.MONGO_URI);
const mega = await new Storage({ email: E.MEGA_EMAIL, password: E.MEGA_PASSWORD }).ready;
if (!await User.exists({ username: E.ADMIN_USER.toLowerCase() }))
  await User.create({ username: E.ADMIN_USER.toLowerCase(), phone: E.ADMIN_PHONE,
    hash: await bcrypt.hash(E.ADMIN_PASS, 12), role: 'admin' });

const app = express();
app.use(express.json(), cookieParser());
app.use((q, s, next) => { s.set('X-Content-Type-Options', 'nosniff'); next(); });
const wrap = fn => (q, s, next) => fn(q, s, next).catch(next);
const fail = (s, code, error) => s.status(code).json({ error });

function login(s, u) {
  s.cookie('t', jwt.sign({ id: u.id }, E.JWT_SECRET, { expiresIn: '7d' }),
    { httpOnly: true, sameSite: 'strict', secure: E.NODE_ENV === 'production', maxAge: 6048e5 });
  s.json({ ok: true });
}
async function current(q) {
  try { return await User.findById(jwt.verify(q.cookies.t, E.JWT_SECRET).id); }
  catch { return null; }
}
const limit = rateLimit({ windowMs: 15 * 60000, max: 20, message: { error: 'Bahut try ho gaye, 15 min baad aao' } });

// App (PWA/APK) ki files login se pehle khuli honi chahiye
for (const f of ['manifest.json','sw.js','icon-192.png','icon-512.png'])
  app.get('/' + f, (q, s) => s.sendFile(f, { root: 'public' }));
app.get('/.well-known/assetlinks.json', (q, s) => s.sendFile('assetlinks.json', { root: 'public' }));
app.get('/login', (q, s) => s.sendFile('login.html', { root: 'public' }));
app.get('/style.css', (q, s) => s.sendFile('style.css', { root: 'public' }));
app.post('/auth/:mode', limit, wrap(async (q, s) => {
  const username = String(q.body.username || '').trim().toLowerCase();
  const password = String(q.body.password || '');
  if (q.params.mode === 'signup') {
    if (E.ALLOW_SIGNUP !== 'true') return fail(s, 403, 'Signup band hai');
    if (!/^[a-z0-9_]{3,20}$/.test(username) || password.length < 8)
      return fail(s, 400, 'Username 3-20 (a-z, 0-9, _), password 8+ characters');
    if (await User.exists({ username })) return fail(s, 409, 'Username le liya gaya hai');
    return login(s, await User.create({ username, hash: await bcrypt.hash(password, 12) }));
  }
  const u = await User.findOne({ username });
  if (!u || !await bcrypt.compare(password, u.hash)) return fail(s, 401, 'Galat username ya password');
  login(s, u);
}));

// Iske neeche sab kuch sirf login walo ke liye
app.use(wrap(async (q, s, next) => {
  q.user = await current(q);
  if (q.user) return next();
  if (q.path.startsWith('/api')) return fail(s, 401, 'Login karo');
  s.redirect('/login');
}));

app.post('/api/logout', (q, s) => s.clearCookie('t').json({ ok: true }));
app.get('/api/me', (q, s) => s.json({ id: q.user.id, username: q.user.username, role: q.user.role }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
app.post('/api/posts', upload.single('file'), wrap(async (q, s) => {
  const { type, text = '' } = q.body, f = q.file;
  if (!['post','story','reel'].includes(type)) return fail(s, 400, 'Galat type');
  if (type === 'reel' && !/^video\/(mp4|webm)$/.test(f?.mimetype)) return fail(s, 400, 'Reel ke liye video chahiye');
  if (type === 'story' && !/^(image|video)\//.test(f?.mimetype)) return fail(s, 400, 'Story ke liye photo/video chahiye');
  if (!f && !text.trim()) return fail(s, 400, 'Kuch likho ya file lagao');
  const data = { user: q.user._id, type, text: text.slice(0, 1000) };
  if (f) {
    const file = await mega.upload({ name: `${Date.now()}-${q.user.username}`, size: f.size }, f.buffer).complete;
    Object.assign(data, { nodeId: file.nodeId, mime: f.mimetype, size: f.size, filename: Buffer.from(f.originalname, 'latin1').toString('utf8') });
  }
  await Post.create(data);
  s.json({ ok: true });
}));

app.get('/api/posts', wrap(async (q, s) => {
  const { type = 'post', user } = q.query;
  const find = { type: String(type) };
  if (type === 'story') find.createdAt = { $gt: new Date(Date.now() - 864e5) };
  if (user) find.user = (await User.findOne({ username: String(user) }))?._id || null;
  s.json(await Post.find(find).sort('-createdAt').limit(50).populate('user', 'username').lean());
}));

app.get('/media/:id', wrap(async (q, s) => {
  const p = await Post.findById(q.params.id);
  const file = p && mega.files[p.nodeId];
  if (!file) return s.sendStatus(404);
  let start = 0, end = p.size - 1;
  const r = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range || '');
  if (r) {
    start = +r[1]; if (r[2]) end = Math.min(+r[2], end);
    if (start > end) return s.sendStatus(416);
    if (end === 0 && p.size > 1) end = 1;
    s.status(206).set('Content-Range', `bytes ${start}-${end}/${p.size}`);
  }
  // Sirf safe photo/video browser mein khulte hain, baaki sab download hota hai
  const safe = /^(image\/(jpeg|png|gif|webp)|video\/(mp4|webm))$/.test(p.mime);
  if (!safe || q.query.dl) s.attachment(p.filename || `isho-${p.id}.${p.mime.split('/')[1]}`);
  s.set({ 'Content-Type': safe ? p.mime : 'application/octet-stream', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' });
  const stream = file.download({ start, end });
  stream.on('error', () => s.destroy());
  s.on('close', () => stream.destroy());
  stream.pipe(s);
}));

app.post('/api/posts/:id/like', wrap(async (q, s) => {
  const p = await Post.findById(q.params.id);
  if (!p) return fail(s, 404, 'Nahi mila');
  const op = p.likes.some(x => x.equals(q.user._id)) ? '$pull' : '$addToSet';
  await Post.updateOne({ _id: p._id }, { [op]: { likes: q.user._id } });
  s.json({ ok: true });
}));
app.post('/api/posts/:id/comment', wrap(async (q, s) => {
  const text = String(q.body.text || '').trim().slice(0, 300);
  if (!text) return fail(s, 400, 'Comment likho');
  await Post.updateOne({ _id: q.params.id }, { $push: { comments: { name: q.user.username, text } } });
  s.json({ ok: true });
}));

app.delete('/api/posts/:id', wrap(async (q, s) => {
  const p = await Post.findById(q.params.id);
  if (!p) return fail(s, 404, 'Nahi mila');
  if (!p.user.equals(q.user._id) && q.user.role !== 'admin') return fail(s, 403, 'Allowed nahi');
  if (mega.files[p.nodeId]) await mega.files[p.nodeId].delete(true);
  await p.deleteOne();
  s.json({ ok: true });
}));

app.use(express.static('public'));
app.use((err, q, s, next) => { console.error(err); fail(s, 500, err.code === 'LIMIT_FILE_SIZE' ? 'File 50MB se badi hai' : 'Server error'); });
app.listen(E.PORT || 3000, () => console.log(`http://localhost:${E.PORT || 3000}`));
