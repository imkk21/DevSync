import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import workspaceRoutes from './routes/workspaces.js';
import compilerRoutes from './routes/compiler.js';
import miscRoutes from './routes/misc.js';
import { initCollab, saveAll } from './collab.js';
import { initApps } from './controllers/appController.js';
import './services/testWatch.js'; // reruns tests on save in workspaces that watch them
import './services/reminders.js'; // event and app reminders, checked every minute
import { startAlerts } from './services/alerts.js';
import { startPush } from './services/push.js';

import { createServer } from 'http';
import { Server } from 'socket.io';

dotenv.config();

// Error reporting, only when a DSN is configured
const Sentry = process.env.SENTRY_DSN ? await import('@sentry/node') : null;
Sentry?.init({ dsn: process.env.SENTRY_DSN, environment: process.env.NODE_ENV || 'development' });

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

const PORT = process.env.PORT || 3001;

// Middleware
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  next();
});
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:5173',
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'DevSync API',
    timestamp: new Date().toISOString(),
  });
});

initCollab(io);
initApps(io); // group apps: live shared data
startAlerts(); // Slack/Discord: finished tasks and new events
startPush(); // phone and desktop notifications for new notifications

// Routes
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/compiler', compilerRoutes);
app.use('/api', miscRoutes);

if (Sentry) Sentry.setupExpressErrorHandler(app);

// Error handler
app.use((err, req, res, next) => {
  // The request itself was wrong (broken JSON, too large), not the server
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ message: err.status === 413 ? 'That is too large to send' : 'That request could not be read' });
  }
  console.error('Server error:', err);
  res.status(500).json({
    message: 'Internal server error',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

// A mistake in one request must not take everyone's session down with it
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
  Sentry?.captureException(err);
});

// Render sends SIGTERM before each restart: save open files first. Editors reconnect by themselves.
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await Promise.race([saveAll().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
    process.exit(0);
  });
}

httpServer.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════╗
  ║     🚀 DevSync API Server + Socket    ║
  ║     Running on port ${PORT}            ║
  ║     http://localhost:${PORT}           ║
  ╚══════════════════════════════════════╝
  `);
});
