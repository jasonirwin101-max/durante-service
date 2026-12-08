// Load .env in development; Railway injects env vars directly in production
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env'), override: false });

const express = require('express');
const cors = require('cors');
const path = require('path');
const rateLimit = require('express-rate-limit');

const submitRoutes = require('./routes/submit');
const serviceRequestRoutes = require('./routes/serviceRequests');
const trackRoutes = require('./routes/track');
const authRoutes = require('./routes/auth');
const notifyRoutes = require('./routes/notifications');
const techRoutes = require('./routes/techs');
const uploadRoutes = require('./routes/upload');
const rateRoutes = require('./routes/rate');
const statsRoutes = require('./routes/stats');
const porRoutes = require('./routes/por');
const srRoutes = require('./routes/sr');
const submitterRoutes = require('./routes/submitters');
const adminRoutes = require('./routes/admin');
const { startEscalationCron } = require('./cron/escalation');
const { startEscalation15MinCron } = require('./cron/escalation15min');
const { startDigestCron } = require('./cron/digest');

const app = express();

// Railway terminates TLS at its edge proxy and forwards through one hop.
// Without this, express-rate-limit logs ValidationError on every request that
// carries X-Forwarded-For and treats every client as the proxy IP. Must run
// before any middleware that reads req.ip (rateLimit below).
app.set('trust proxy', 1);

// Middleware
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Serve uploaded photos as static files. nosniff stops a browser from
// re-interpreting a file as something other than its declared type, so a
// stored image can never be treated as an executable HTML page.
app.use(
  '/uploads',
  (req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); },
  express.static(path.resolve(__dirname, '..', 'uploads'))
);

// Rate limiting for public endpoints (60 req/min per IP)
const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again in a minute.' },
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});


// Routes
app.use('/api/submit', publicLimiter, submitRoutes);
app.use('/api/requests', serviceRequestRoutes);
app.use('/api/track', publicLimiter, trackRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/notify', notifyRoutes);
app.use('/api/techs', techRoutes);
app.use('/api/upload', publicLimiter, uploadRoutes);
app.use('/api/rate', publicLimiter, rateRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/por', porRoutes);
app.use('/api/sr', srRoutes);
app.use('/api/submitters', publicLimiter, submitterRoutes);
app.use('/api/admin', adminRoutes);
// Field tech day for the Repair Tracker's morning tech summary (12/8/2026).
app.get('/api/reports/tech-day', require('./services/techDay').handler);
app.use('/api/safety-event', publicLimiter, require('./routes/safety'));

// Error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Durante Service API running on port ${PORT}`);

  // Auto-extend header rows of ServiceRequests / CompletedRequests if SR_COLS
  // has grown since the sheet was created (e.g. new approval / clock columns).
  // Sheets API has no schema — cells exist when written — but the header row
  // needs the labels in row 1 so humans reading the tab can interpret columns.
  require('./services/sheets').ensureSheetHeaders().catch(err =>
    console.error('[startup] ensureSheetHeaders failed:', err.message)
  );

  // Same idea for the Techs sheet — adds new columns like Show_In_Submit
  // and runs any one-time data seed tied to that column.
  require('./services/sheets').ensureTechHeaders().catch(err =>
    console.error('[startup] ensureTechHeaders failed:', err.message)
  ).then(() =>
    // People page: who is on the Techs tab, their role and flags, and the email lists.
    require('./services/people').start()
  ).catch(err => console.error('[people] start failed:', err.message));

  // Start cron jobs
  startEscalationCron();
  startEscalation15MinCron();
  startDigestCron();

  // POR service calls -> service requests (12/4/2026). Preview mode unless
  // SERVICE_CALLS_SYNC=on. See services/porServiceCalls.js.
  require('./services/porServiceCalls').start();
  // Customer equipment on rent for the new request form (12/4/2026).
  require('./services/onRent').start();
  // One-time read-only look at service calls (SERVICE_CALL_DUMP), 12/8/2026.
  try { require('./services/porDump').start(); } catch (e) { console.error('[sc-dump] could not start:', e.message); }
});
