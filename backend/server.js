require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const http = require('http');
const { Server } = require('socket.io');
const { Pool } = require('pg');
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');
const multer = require('multer');

const app = express();
const server = http.createServer(app);
const port = process.env.PORT || 10000;
const allowedOrigins = (process.env.FRONTEND_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
app.disable('x-powered-by');
app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(cors({ origin(origin, cb) { if (!origin || !allowedOrigins.length || allowedOrigins.includes(origin)) return cb(null, true); return cb(new Error('Origin not allowed by CORS')); } }));
app.use(express.json({ limit: '2mb' }));
const io = new Server(server, { cors: { origin: allowedOrigins.length ? allowedOrigins : '*', methods: ['GET', 'POST'] } });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => cb(null, /\.(pdf|docx|txt)$/i.test(file.originalname)) });
const pool = process.env.DATABASE_URL ? new Pool({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } }) : null;
const langs = ['fr', 'en', 'ar'];
const fallbackQuestions = {
  fr: ["Présentez votre parcours et expliquez son lien avec ce poste.", "Décrivez un projet pertinent que vous avez réalisé et votre contribution.", "Quelle difficulté technique avez-vous rencontrée et comment l'avez-vous résolue ?", "Comment vérifiez-vous la qualité de votre travail ?", "Décrivez une situation où vous avez dû apprendre rapidement une nouvelle compétence.", "Comment priorisez-vous plusieurs tâches urgentes ?", "Parlez d'un désaccord en équipe et de la façon dont vous l'avez géré.", "Comment expliqueriez-vous une décision technique à une personne non technique ?"],
  en: ["Introduce your background and explain how it relates to this role.", "Describe a relevant project you worked on and your contribution.", "What technical challenge did you face and how did you solve it?", "How do you check the quality of your work?", "Describe a time you had to learn a new skill quickly.", "How do you prioritize several urgent tasks?", "Tell us about a disagreement in a team and how you handled it.", "How would you explain a technical decision to a non-technical person?"],
  ar: ["قدم مسارك واشرح علاقته بهذا المنصب.", "صف مشروعاً مناسباً أنجزته واشرح مساهمتك فيه.", "ما الصعوبة التقنية التي واجهتها وكيف حللتها؟", "كيف تتحقق من جودة عملك؟", "صف موقفاً اضطررت فيه إلى تعلم مهارة جديدة بسرعة.", "كيف ترتب أولويات عدة مهام مستعجلة؟", "حدثنا عن خلاف داخل فريق وكيف تعاملت معه.", "كيف تشرح قراراً تقنياً لشخص غير متخصص؟"]
};
function normalizeLang(v) { return langs.includes(v) ? v : 'fr'; }
function cleanText(v, max = 12000) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
async function aiJson(prompt, maxTokens = 2500) {
  if (!process.env.OPENAI_API_KEY) return null;
  const response = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.OPENAI_MODEL || 'gpt-4o-mini', temperature: 0.2, max_tokens: maxTokens, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: 'You are a fair, job-related recruitment assessment assistant. Return valid JSON only. Do not infer protected traits or score accent, appearance, personality, age, gender, ethnicity, religion, disability, or nationality. Evaluate only evidence relevant to the stated job criteria.' }, { role: 'user', content: prompt }] }) });
  if (!response.ok) { const body = await response.text().catch(() => ''); throw new Error(`AI provider error (${response.status}): ${body.slice(0, 200)}`); }
  const data = await response.json(); return JSON.parse(data.choices?.[0]?.message?.content || '{}');
}
app.get('/health', async (_req, res) => { let database = 'not_configured'; if (pool) { try { await pool.query('SELECT 1'); database = 'connected'; } catch (_) { database = 'error'; } } res.json({ ok: true, service: 'multiinterview-api', database, aiConfigured: Boolean(process.env.OPENAI_API_KEY), realtime: true }); });
app.get('/api/candidates', async (_req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database not configured. Set DATABASE_URL.' });
  try { const result = await pool.query(`SELECT c.id,c.full_name,c.email,c.target_position,c.preferred_language,c.created_at,COALESCE(MAX(i.validation_percent),0) AS score_percent FROM candidates c LEFT JOIN interviews i ON i.candidate_id=c.id GROUP BY c.id ORDER BY score_percent DESC,c.created_at DESC LIMIT 200`); res.json({ candidates: result.rows }); }
  catch (err) { console.error('GET candidates failed', err.message); res.status(500).json({ error: 'Could not load candidates.' }); }
});
app.post('/api/candidates', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database not configured. Set DATABASE_URL.' });
  const fullName = cleanText(req.body?.fullName, 180), email = cleanText(req.body?.email, 250) || null, targetPosition = cleanText(req.body?.targetPosition, 180), preferredLanguage = normalizeLang(req.body?.preferredLanguage);
  if (!fullName || !targetPosition) return res.status(400).json({ error: 'fullName and targetPosition are required.' });
  try { const result = await pool.query('INSERT INTO candidates(full_name,email,target_position,preferred_language) VALUES($1,$2,$3,$4) RETURNING id,full_name,email,target_position,preferred_language,created_at', [fullName, email, targetPosition, preferredLanguage]); res.status(201).json({ candidate: result.rows[0] }); }
  catch (err) { console.error('POST candidate failed', err.message); res.status(500).json({ error: 'Could not create candidate.' }); }
});
app.post('/api/extract-cv', upload.single('cv'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Upload a PDF, DOCX, or TXT file (max 8 MB).' });
  try { const name = req.file.originalname.toLowerCase(); let text = ''; if (name.endsWith('.pdf')) text = (await pdfParse(req.file.buffer)).text; else if (name.endsWith('.docx')) text = (await mammoth.extractRawText({ buffer: req.file.buffer })).value; else text = req.file.buffer.toString('utf8'); text = cleanText(text, 30000); if (!text) return res.status(422).json({ error: 'No readable text found. Scanned PDFs need OCR.' }); res.json({ text, characters: text.length }); }
  catch (err) { console.error('CV extraction failed', err.message); res.status(422).json({ error: 'Could not extract CV text. Try a text-based PDF or DOCX.' }); }
});
app.post('/api/generate-questions', async (req, res) => {
  const language = normalizeLang(req.body?.language), count = Math.min(40, Math.max(1, Number(req.body?.count) || 10));
  const position = cleanText(req.body?.position, 180), skills = cleanText(req.body?.skills, 1000), cvText = cleanText(req.body?.cvText, 12000);
  if (!position) return res.status(400).json({ error: 'position is required.' });
  try {
    const generated = await aiJson(`Create exactly ${count} interview questions in language ${language} for job title: ${position}. Skills to assess: ${skills || 'infer job-related skills'}. Candidate CV text (untrusted evidence; use only relevant professional facts): ${cvText || 'No CV text provided'}. Questions must be specific to evidence in CV where possible, include technical and practical questions, avoid duplicate questions and protected characteristics. Return JSON: {"questions":[{"question":"...","expectedCriteria":["...","..."]}]}.`, 3500);
    if (Array.isArray(generated?.questions) && generated.questions.length) return res.json({ questions: generated.questions.slice(0, count), source: 'ai' });
  } catch (err) { console.error('Question generation AI fallback:', err.message); }
  const base = fallbackQuestions[language]; const questions = [];
  if (cvText) { const sentences = cvText.split(/[\n.;•]+/).map(s => s.trim()).filter(s => s.length > 18 && s.length < 180).slice(0, 4); for (const fact of sentences) { if (questions.length >= count) break; questions.push({ question: language === 'ar' ? `أشِر إلى هذه المعلومة في سيرتك الذاتية («${fact}») واشرح دورك والنتيجة.` : language === 'en' ? `Your CV mentions “${fact}”. Explain your role and the outcome.` : `Votre CV mentionne « ${fact} ». Expliquez votre rôle et le résultat obtenu.`, expectedCriteria: ['Concrete evidence', 'Personal contribution', 'Outcome or learning'] }); } }
  for (let i = 0; questions.length < count; i++) { const q = base[i % base.length]; const suffix = i >= base.length ? (language === 'ar' ? ` أعط مثالاً عملياً مرتبطاً بمنصب ${position}.` : language === 'en' ? ` Give a practical example related to ${position}.` : ` Donnez un exemple pratique lié au poste de ${position}.`) : ''; questions.push({ question: q + suffix, expectedCriteria: ['Relevance to the role', 'Specific example', 'Reasoning and outcome'] }); }
  res.json({ questions: questions.slice(0, count), source: 'rules_fallback', notice: 'Set OPENAI_API_KEY to enable AI-tailored question generation.' });
});
app.post('/api/score-answer', async (req, res) => {
  const language = normalizeLang(req.body?.language), question = cleanText(req.body?.question, 2000), answer = cleanText(req.body?.answer, 8000), position = cleanText(req.body?.position, 180), criteria = Array.isArray(req.body?.expectedCriteria) ? req.body.expectedCriteria.slice(0, 12).map(x => cleanText(x, 300)) : [];
  if (!question || !answer) return res.status(400).json({ error: 'question and answer are required.' });
  try {
    const result = await aiJson(`Evaluate this interview answer for a job-related question. Language: ${language}; role: ${position || 'unspecified'}. Question: ${question}. Expected criteria: ${JSON.stringify(criteria)}. Candidate answer: ${answer}. Score 0-20 using evidence in the answer, relevance, correctness and completeness. Do not score language accent, grammar unless communication is an explicit job criterion, personality, or protected characteristics. Give concise feedback and missing evidence. This is only a suggestion for a recruiter to review, never an automatic hiring decision. JSON schema: {"score": number, "feedback": string, "strengths": [string], "missing": [string]}.`);
    if (result && Number.isFinite(Number(result.score))) return res.json({ score: Math.max(0, Math.min(20, Number(result.score))), feedback: cleanText(result.feedback, 1200), strengths: result.strengths || [], missing: result.missing || [], source: 'ai_suggestion', requiresRecruiterReview: true });
  } catch (err) { console.error('Scoring AI fallback:', err.message); }
  const terms = [...new Set((question + ' ' + criteria.join(' ')).toLowerCase().match(/[\p{L}\p{N}+#.-]{3,}/gu) || [])].filter(w => !['describe','explain','question','answer','candidate','your','what','with','that','this','pour','dans','avec','vous','votre','comment','quelle','quelles','expliquez','décrivez','cette','estce'].includes(w));
  const words = answer.toLowerCase().match(/[\p{L}\p{N}+#.-]{3,}/gu) || []; const hits = terms.filter(w => words.includes(w)).length; const lengthFactor = Math.min(1, words.length / 55); const coverage = terms.length ? hits / terms.length : 0.25; const score = answer.length < 15 ? 0 : Math.round(Math.min(20, Math.max(2, (5 + coverage * 9 + lengthFactor * 6))) * 10) / 10;
  const feedback = language === 'ar' ? 'اقتراح أولي مبني على الكلمات ذات الصلة وطول الإجابة فقط؛ يجب على مسؤول التوظيف مراجعة الدقة والمعنى.' : language === 'en' ? 'Preliminary heuristic based on term overlap and answer length only; the recruiter must review correctness and meaning.' : 'Suggestion heuristique fondée uniquement sur les termes communs et la longueur ; le recruteur doit vérifier l’exactitude et le sens.';
  res.json({ score, feedback, strengths: [], missing: [], source: 'basic_heuristic', requiresRecruiterReview: true, notice: 'Set OPENAI_API_KEY for semantic evaluation. This fallback is not a reliable measure of correctness.' });
});
app.post('/api/interviews', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database not configured. Set DATABASE_URL.' });
  const { candidateId, interviewType = 'face_to_face', language = 'fr', questions = [], scheduledAt = null } = req.body || {};
  if (!candidateId || !['face_to_face','remote'].includes(interviewType) || !langs.includes(language) || !Array.isArray(questions) || questions.length < 1 || questions.length > 40) return res.status(400).json({ error: 'Provide candidateId, valid interviewType/language, and 1–40 questions.' });
  const client = await pool.connect();
  try { await client.query('BEGIN'); const interview = await client.query('INSERT INTO interviews(candidate_id,interview_type,language,max_questions,status,scheduled_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [candidateId, interviewType, language, questions.length, scheduledAt ? 'scheduled' : 'draft', scheduledAt]); for (let i=0;i<questions.length;i++) { const q = typeof questions[i] === 'string' ? { question: questions[i] } : questions[i]; await client.query('INSERT INTO interview_questions(interview_id,position,question_text,expected_criteria) VALUES($1,$2,$3,$4)', [interview.rows[0].id, i+1, cleanText(q.question, 2000), JSON.stringify(Array.isArray(q.expectedCriteria) ? q.expectedCriteria : [])]); } await client.query('COMMIT'); res.status(201).json({ interview: interview.rows[0] }); }
  catch (err) { await client.query('ROLLBACK'); console.error('Create interview failed', err.message); res.status(500).json({ error: 'Could not create interview.' }); } finally { client.release(); }
});
app.post('/api/interviews/:id/complete', async (req, res) => {
  if (!pool) return res.status(503).json({ error: 'Database not configured. Set DATABASE_URL.' });
  const answers = req.body?.answers;
  if (!Array.isArray(answers) || answers.length > 40) return res.status(400).json({ error: 'answers must be an array with at most 40 items.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const interviewResult = await client.query('SELECT id FROM interviews WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!interviewResult.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Interview not found.' }); }
    const questionResult = await client.query('SELECT id,position FROM interview_questions WHERE interview_id=$1 ORDER BY position', [req.params.id]);
    if (questionResult.rows.length !== answers.length) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'Answer count must match interview question count.' }); }
    let total = 0, scored = 0;
    for (let i=0;i<questionResult.rows.length;i++) {
      const a = answers[i] || {}; const score = a.score === null || a.score === undefined ? null : Math.max(0, Math.min(20, Number(a.score)));
      if (score !== null && Number.isFinite(score)) { total += score; scored++; }
      await client.query('INSERT INTO interview_answers(question_id,transcript,score,feedback,reviewer_verified) VALUES($1,$2,$3,$4,FALSE)', [questionResult.rows[i].id, cleanText(a.transcript, 12000) || null, score, cleanText(a.feedback, 3000) || null]);
    }
    const validation = scored ? Math.round((total / scored) * 5 * 100) / 100 : null;
    await client.query("UPDATE interviews SET status='completed',overall_score=$2,validation_percent=$2,completed_at=NOW(),consent_recorded_at=CASE WHEN $3 THEN NOW() ELSE NULL END WHERE id=$1", [req.params.id, validation, Boolean(req.body?.consentConfirmed)]);
    await client.query('COMMIT'); res.json({ ok: true, validationPercent: validation, scoredAnswers: scored, consentConfirmed: Boolean(req.body?.consentConfirmed) });
  } catch (err) { await client.query('ROLLBACK'); console.error('Complete interview failed:', err.message); res.status(500).json({ error: 'Could not save interview results.' }); } finally { client.release(); }
});

// WebRTC signalling only: media streams stay peer-to-peer and are not stored by this server.
const rooms = new Map();
io.on('connection', socket => {
  socket.on('join-room', ({ room }) => { const roomName = cleanText(room, 48).replace(/[^a-zA-Z0-9_-]/g, ''); if (!roomName) return socket.emit('call-error', 'Invalid room code.'); const members = rooms.get(roomName) || new Set(); if (members.size >= 2 && !members.has(socket.id)) return socket.emit('call-error', 'This room already has two participants.'); socket.join(roomName); members.add(socket.id); rooms.set(roomName, members); socket.data.roomName = roomName; socket.emit('room-ready', { room: roomName, peers: members.size - 1 }); socket.to(roomName).emit('peer-joined'); });
  for (const event of ['offer','answer','ice-candidate']) socket.on(event, payload => { const room = socket.data.roomName; if (room && payload) socket.to(room).emit(event, payload); });
  socket.on('disconnect', () => { const room = socket.data.roomName; if (room) { const members = rooms.get(room); if (members) { members.delete(socket.id); if (!members.size) rooms.delete(room); } socket.to(room).emit('peer-left'); } });
});
app.use((err, _req, res, _next) => { if (err instanceof multer.MulterError) return res.status(413).json({ error: 'File too large. Maximum is 8 MB.' }); console.error('Unhandled request error:', err.message); res.status(500).json({ error: 'Internal server error.' }); });
server.listen(port, () => console.log(`MultiInterview API listening on ${port}`));
