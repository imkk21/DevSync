// Everything outside /api/workspaces and /api/compiler: invite links, public links, file history, account
import { Router } from 'express';
import authMiddleware from '../middleware/auth.js';
import { previewInvite, acceptInvite, claimInvites, getPublicWorkspace } from '../controllers/workspaceController.js';
import { restoreVersion, deleteAccount } from '../controllers/fileController.js';
import { acceptSuggestion, rejectSuggestion } from '../controllers/reviewController.js';
import { getPublicReplay, runPublic } from '../controllers/classroomController.js';
import { getPortfolio } from '../controllers/peopleController.js';
import { calendarIcs, getCalendarFeed, resetCalendarFeed, deleteCalendarFeed, savePushDevice, deletePushDevice } from '../controllers/integrationsController.js';
import { pushKey } from '../services/push.js';
import { search, getUpdates } from '../controllers/searchController.js';
import { githubStatus, githubConnect, githubCallback, githubFinish, githubDisconnect, githubRepos, githubImport } from '../controllers/githubController.js';
import { getApp, joinApp, leaveApp, muteApp, reportApp, copyApp, myApps, listRecords, addRecord, updateRecord, removeRecord } from '../controllers/appController.js';

const router = Router();

router.get('/public/:token', getPublicWorkspace); // no sign-in
router.get('/public/:token/replay/:fileId', getPublicReplay); // no sign-in
router.post('/public/:token/run', runPublic); // no sign-in, rate limited per visitor
router.get('/u/:username', getPortfolio); // no sign-in
router.get('/calendar/:token.ics', calendarIcs); // no sign-in: the token is the key
router.get('/me/calendar', authMiddleware, getCalendarFeed);
router.post('/me/calendar', authMiddleware, resetCalendarFeed);
router.delete('/me/calendar', authMiddleware, deleteCalendarFeed);
router.get('/search', authMiddleware, search);
router.get('/me/updates', authMiddleware, getUpdates);
router.get('/me/apps', authMiddleware, myApps);
router.get('/push/key', (req, res) => res.json({ key: pushKey })); // public: browsers need it to subscribe
router.post('/me/push', authMiddleware, savePushDevice);
router.delete('/me/push', authMiddleware, deletePushDevice);
router.get('/github/callback', githubCallback); // no sign-in: GitHub sends the browser here
router.get('/github', authMiddleware, githubStatus);
router.post('/github/connect', authMiddleware, githubConnect);
router.post('/github/finish', authMiddleware, githubFinish);
router.delete('/github', authMiddleware, githubDisconnect);
router.get('/github/repos', authMiddleware, githubRepos);
router.post('/github/import', authMiddleware, githubImport);
router.get('/apps/:token', authMiddleware, getApp);
router.post('/apps/:token/join', authMiddleware, joinApp);
router.delete('/apps/:token/me', authMiddleware, leaveApp);
router.patch('/apps/:token/me', authMiddleware, muteApp);
router.post('/apps/:token/report', authMiddleware, reportApp);
router.post('/apps/:token/copy', authMiddleware, copyApp);
router.get('/apps/:token/records', authMiddleware, listRecords);
router.post('/apps/:token/records', authMiddleware, addRecord);
router.patch('/apps/:token/records/:id', authMiddleware, updateRecord);
router.delete('/apps/:token/records/:id', authMiddleware, removeRecord);
router.post('/invites/claim', authMiddleware, claimInvites);
router.get('/invites/:token', authMiddleware, previewInvite);
router.post('/invites/:token/accept', authMiddleware, acceptInvite);
router.post('/files/:id/restore', authMiddleware, restoreVersion);
router.post('/suggestions/:id/accept', authMiddleware, acceptSuggestion);
router.post('/suggestions/:id/reject', authMiddleware, rejectSuggestion);
router.delete('/me', authMiddleware, deleteAccount);

export default router;
