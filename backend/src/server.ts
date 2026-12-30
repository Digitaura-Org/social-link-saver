import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { errorHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.routes.js';
import linkRoutes from './routes/link.routes.js';
import categoryRoutes from './routes/category.routes.js';
import userRoutes from './routes/user.routes.js';
import metadataRoutes, { handleFacebookResolveUrl } from './routes/metadata.routes.js';
import publicRoutes from './routes/public.routes.js';
import tagRoutes from './routes/tag.routes.js';
import contactRoutes from './routes/contact.routes.js';
import {
  ensureAuthSchema,
  ensureLinkMetadataSchema,
  ensureLinksFavoritesColumn,
  ensureTagsAndRemindersSchema,
} from './lib/ensureSchema.js';
import { startMetadataWorker } from './lib/metadataWorker.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;
// Browsers send Origin without a trailing slash; a trailing slash here never matches.
const FRONTEND_URL = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');

app.disable('x-powered-by');
// Behind nginx: trust the first proxy so req.ip is the real client (used by rate limits).
app.set('trust proxy', 1);

// Security headers for every API response (the SPA's own headers are set in nginx).
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
});

// CORS configuration
const corsOptions = {
  origin: process.env.NODE_ENV === 'production' 
    ? FRONTEND_URL 
    : [
        'http://localhost:5173',
        'http://localhost:8080',
        'http://localhost:3000',
        'http://127.0.0.1:5173',
        'http://127.0.0.1:8080',
        'http://127.0.0.1:3000',
        FRONTEND_URL
      ],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 200
};

app.use(cors(corsOptions));

// Handle preflight requests
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/links', linkRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/tags', tagRoutes);
app.use('/api/users', userRoutes);
app.use('/api/metadata', metadataRoutes);
/** When nginx uses `proxy_pass http://127.0.0.1:PORT/;` under `location /api/`, the `/api` prefix is stripped — these paths still hit Node. */
app.use('/metadata', metadataRoutes);
/** Short aliases (same handler) if a host blocks or mishandles longer `/api/metadata/...` paths. */
app.get('/api/fb-share-resolve', handleFacebookResolveUrl);
app.get('/fb-share-resolve', handleFacebookResolveUrl);
app.use('/api/public', publicRoutes);
app.use('/api/contact', contactRoutes);

// Error handling
app.use(errorHandler);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.listen(PORT, async () => {
  await ensureLinksFavoritesColumn();
  await ensureTagsAndRemindersSchema();
  await ensureAuthSchema();
  await ensureLinkMetadataSchema();
  startMetadataWorker();
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📡 Frontend URL: ${FRONTEND_URL}`);
});
