import { describe, it, expect } from 'vitest';
import {
  DEFAULT_MM_ACCOUNT_NAME,
  DEFAULT_MM_WEBHOOK_URL,
  DEFAULT_UPMASTER_WORKFLOW,
  UPMASTER_OPTIONS,
  activeMusicManagerAccountName,
  buildUpmasterPayload,
  getMusicManagerHook,
  getMusicManagerHookRecord,
  liveMusicManagerHookOf,
  mergeMusicManagerHook,
  newMusicManagerHookId,
  normalizeMusicManagerHookRecord,
  saveMusicManagerHookRecord,
  sendUpmasterWebhook,
  upmasterReasonWords,
} from '../../src/upmaster/hook.js';
import { renderUpmasterStep1Body, renderUpmasterStep2Body } from '../../src/upmaster/ui.js';
import { trackRowHtml } from '../../src/ui/trackList.js';
import { trackMenuItems } from '../../src/ui/trackMenu.js';
import { mergeLogs, toRemote } from '../../src/buglog/store.js';

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

const SUNO_ID = '11111111-2222-4333-8444-555555555555';
const SAMPLE_TRACK = {
  fileId: 'drive-file-123',
  title: 'Sod Purim',
  lyrics: '[Verse 1]\nLight up the night\n[Chorus]\nSing it loud',
  style: 'Chassidic orchestral pop, warm male choir, tight drums',
  songId: SUNO_ID,
  model: 'suno-v4.5',
  archive: 'Purim',
  instrumental: false,
  duration: 214,
  durationText: '3:34',
};

describe('MusicManager webhook settings (multi-account, one live)', () => {
  const rec = {
    hooks: [
      { id: 'mm1', name: 'MusicManager Main', url: DEFAULT_MM_WEBHOOK_URL, key: 'KEY_MAIN' },
      { id: 'mm2', name: 'MusicManager Backup', url: 'https://api2.cursor.sh/automations/webhook/backup', key: 'KEY_BACKUP' },
    ],
    liveId: 'mm2',
  };

  it('uses the default MusicManager webhook URL with no hardcoded secret key', () => {
    expect(DEFAULT_MM_WEBHOOK_URL).toBe('https://api2.cursor.sh/automations/webhook/0e9a9b92-a933-5729-b38d-6e2e5a100bd2');
    const st = mem();
    expect(getMusicManagerHook(st)).toBeNull();
    expect(activeMusicManagerAccountName(getMusicManagerHookRecord(st))).toBe(DEFAULT_MM_ACCOUNT_NAME);
  });

  it('preserves older saved accounts and returns only the Live account', () => {
    const st = mem();
    saveMusicManagerHookRecord(rec, st, 100);
    expect(getMusicManagerHook(st)).toEqual({
      id: 'mm2',
      name: 'MusicManager Backup',
      url: 'https://api2.cursor.sh/automations/webhook/backup',
      key: 'KEY_BACKUP',
    });
    expect(activeMusicManagerAccountName(getMusicManagerHookRecord(st))).toBe('MusicManager Backup');

    saveMusicManagerHookRecord({ ...rec, liveId: 'mm1' }, st, 200);
    expect(getMusicManagerHookRecord(st).hooks).toHaveLength(2);
    expect(getMusicManagerHook(st).name).toBe('MusicManager Main');
  });

  it('returns null from liveMusicManagerHookOf when the live entry has no key yet', () => {
    const norm = normalizeMusicManagerHookRecord({
      hooks: [{ id: 'mm1', name: 'MusicManager Live', url: DEFAULT_MM_WEBHOOK_URL, key: '' }],
      liveId: 'mm1',
    });
    expect(liveMusicManagerHookOf(norm)).toBeNull();
    expect(activeMusicManagerAccountName(norm)).toBe('MusicManager Live');
  });

  it('merges newest MusicManager webhook record cleanly and syncs through bug-log.json', () => {
    const older = normalizeMusicManagerHookRecord({ ...rec, updatedAtMs: 100 });
    const newer = normalizeMusicManagerHookRecord({ ...rec, liveId: 'mm1', updatedAtMs: 250 });
    expect(mergeMusicManagerHook(older, newer)).toEqual(newer);
    expect(mergeMusicManagerHook(newer, older)).toEqual(newer);

    const merged = mergeLogs({ bugs: [], deleted: {}, musicManagerHook: older }, { bugs: [], deleted: {}, musicManagerHook: newer });
    expect(merged.musicManagerHook).toEqual(newer);
    expect(toRemote(merged).musicManagerHook).toEqual(newer);
  });

  it('generates non-colliding ids', () => {
    expect(newMusicManagerHookId([{ id: 'mm1' }, { id: 'mm2' }])).toBe('mm3');
    expect(newMusicManagerHookId([{ id: 'mm2' }])).toBe('mm3');
  });
});

describe('Upmaster icon in song row and song menu', () => {
  it('renders the Upmaster this song AI button directly next to the heart button', () => {
    const ctx = {
      store: {
        stats: () => ({ rating: 5, liked: true, plays: 4 }),
        offline: new Set(),
        downloading: new Set(),
        extraTracks: [],
        driveInfo: new Map(),
      },
      engine: { currentId: null, isPlaying: false },
    };
    const html = trackRowHtml(SAMPLE_TRACK, ctx);
    const heartIdx = html.indexOf('data-testid="row-heart"');
    const upmasterIdx = html.indexOf('data-testid="row-upmaster"');
    expect(heartIdx).toBeGreaterThan(-1);
    expect(upmasterIdx).toBeGreaterThan(heartIdx);
    expect(html).toContain('data-act="upmaster"');
    expect(html).toContain('aria-label="Upmaster this song AI"');
    expect(html).toContain('title="Upmaster this song AI"');
  });

  it('includes Upmaster this song AI in the song three-dot menu', () => {
    const items = trackMenuItems({ track: SAMPLE_TRACK });
    expect(items.find((it) => it.id === 'upmaster')).toMatchObject({
      label: 'Upmaster this song AI',
      icon: 'upmaster',
      testid: 'menu-upmaster',
    });
  });
});

describe('Upmaster two-step popup markup', () => {
  it('Step 1 names the current live MusicManager bot account and warns when key is missing', () => {
    const htmlConfigured = renderUpmasterStep1Body({
      track: SAMPLE_TRACK,
      accountName: 'MusicManager (Zack Main)',
      hasLiveHook: true,
    });
    expect(htmlConfigured).toContain('Do you want to send this song to <b>MusicManager (MusicManager (Zack Main))</b> to improve the lyrics and sound?');
    expect(htmlConfigured).not.toContain('upmaster-missing-hook');

    const htmlMissing = renderUpmasterStep1Body({
      track: SAMPLE_TRACK,
      accountName: 'MusicManager',
      hasLiveHook: false,
    });
    expect(htmlMissing).toContain('data-testid="upmaster-missing-hook"');
    expect(htmlMissing).toContain('data-testid="upmaster-open-settings"');
  });

  it('Step 2 selects General Upmaster by default and includes all 5 options plus custom text field', () => {
    const html = renderUpmasterStep2Body({ track: SAMPLE_TRACK });
    expect(html).toContain('What would you like to do?');
    expect(html).toContain('value="general_upmaster" checked');
    for (const opt of UPMASTER_OPTIONS) {
      expect(html).toContain('data-testid="upmaster-opt-' + opt.id + '"');
      expect(html).toContain(opt.label);
      if (opt.id !== 'general_upmaster') {
        expect(html).not.toContain('value="' + opt.id + '" checked');
      }
    }
    expect(html).toContain('data-testid="upmaster-custom"');
    expect(html).toContain('Or type anything...');
  });
});

describe('Upmaster webhook payload & delivery', () => {
  it('builds default payload with General Upmaster, full lyrics/style, and standing rules', () => {
    const payload = buildUpmasterPayload({
      track: SAMPLE_TRACK,
      stats: { rating: 5, liked: true, plays: 12, notes: 'Great bridge' },
      botAccount: 'MusicManager Main',
      selectedOptionIds: ['general_upmaster'],
      customInstructions: '  Keep the brass punchy  ',
      sentAt: '2026-12-23T06:00:00.000Z',
    });

    expect(payload).toEqual({
      action: 'upmaster_song',
      source: 'my-music',
      app: 'MusicMan',
      botAccount: 'MusicManager Main',
      song: {
        title: 'Sod Purim',
        lyrics: SAMPLE_TRACK.lyrics,
        style: SAMPLE_TRACK.style,
        sunoId: SUNO_ID,
        sunoUrl: 'https://suno.com/song/' + SUNO_ID,
        driveFileId: 'drive-file-123',
        model: 'suno-v4.5',
        archive: 'Purim',
        instrumental: false,
        rating: 5,
        liked: true,
        plays: 12,
        duration: 214,
        durationText: '3:34',
        notes: 'Great bridge',
      },
      options: [{ id: 'general_upmaster', label: 'General Upmaster' }],
      aggressiveReverbPass: false,
      defaultWorkflow: DEFAULT_UPMASTER_WORKFLOW,
      customInstructions: 'Keep the brass punchy',
      rules: {
        keepGenreAndRhythmUnlessSpecified: true,
        neverFemaleVocals: true,
      },
      sentAt: '2026-12-23T06:00:00.000Z',
    });
  });

  it('sets aggressiveReverbPass=true when Clean reverb is selected', () => {
    const payload = buildUpmasterPayload({
      track: SAMPLE_TRACK,
      selectedOptionIds: ['general_upmaster', 'clean_reverb', 'perfect_meter'],
      customInstructions: '',
      sentAt: '2026-12-23T06:05:00.000Z',
    });
    expect(payload.aggressiveReverbPass).toBe(true);
    expect(payload.options.map((o) => o.id)).toEqual(['general_upmaster', 'clean_reverb', 'perfect_meter']);
  });

  it('POSTs JSON with Bearer auth header and handles ok, missing hook, bad key, and CORS opaque reply', async () => {
    const payload = buildUpmasterPayload({ track: SAMPLE_TRACK, sentAt: '2026-12-23T06:10:00.000Z' });

    const missing = await sendUpmasterWebhook(payload, { hook: null, online: () => true });
    expect(missing).toEqual({ ok: false, reason: 'not_configured' });
    expect(upmasterReasonWords(missing.reason)).toContain('MusicManager webhook settings');

    let captured = null;
    const okRes = await sendUpmasterWebhook(payload, {
      hook: { url: DEFAULT_MM_WEBHOOK_URL, key: 'SECRET_TEST_KEY' },
      online: () => true,
      fetchImpl: async (url, init) => {
        captured = { url, init };
        return { status: 200 };
      },
    });
    expect(okRes).toEqual({ ok: true, status: 200 });
    expect(captured.url).toBe(DEFAULT_MM_WEBHOOK_URL);
    expect(captured.init.method).toBe('POST');
    expect(captured.init.headers['Content-Type']).toBe('application/json');
    expect(captured.init.headers.Authorization).toBe('Bearer SECRET_TEST_KEY');
    expect(JSON.parse(captured.init.body)).toEqual(payload);

    const badKey = await sendUpmasterWebhook(payload, {
      hook: { url: DEFAULT_MM_WEBHOOK_URL, key: 'WRONG' },
      online: () => true,
      fetchImpl: async () => ({ status: 401 }),
    });
    expect(badKey).toEqual({ ok: false, status: 401, reason: 'bad_key' });

    const corsOpaque = await sendUpmasterWebhook(payload, {
      hook: { url: DEFAULT_MM_WEBHOOK_URL, key: 'SECRET_TEST_KEY' },
      online: () => true,
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
    });
    expect(corsOpaque).toEqual({ ok: true, status: 0, unconfirmed: true });
  });
});

import {
  MM_JOBS_KEY,
  getUpmasterJobs,
  mergeUpmasterJobs,
  upmasterVisualState,
  hasWorkingUpmasterJobs,
  markUpmasterWorking,
  markUpmasterReady,
  markUpmasterPlayed,
  findUploadedUpmasterTrack,
  markUpmasterPlayedIfMatchesTrack,
} from '../../src/upmaster/status.js';
import { mergeLogs } from '../../src/buglog/store.js';

const makeMemStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
};

describe('Upmaster job status states & sync', () => {
  it('transitions idle -> working -> ready -> ready-played', () => {
    const store = makeMemStorage();
    const track = { fileId: 'f1', title: 'Zachreinu', sunoId: 'abc-123' };

    expect(upmasterVisualState(track, getUpmasterJobs(store))).toBe('idle');
    expect(hasWorkingUpmasterJobs(getUpmasterJobs(store))).toBe(false);

    markUpmasterWorking(track, { storage: store, now: 1000 });
    expect(upmasterVisualState(track, getUpmasterJobs(store))).toBe('working');
    expect(hasWorkingUpmasterJobs(getUpmasterJobs(store))).toBe(true);

    markUpmasterReady(track, {
      newTitle: 'Zachreinu (Upmastered)',
      newFileId: 'f2',
      newSunoId: 'def-456',
      newSunoUrl: 'https://suno.com/song/def-456',
    }, { storage: store, now: 2000 });
    expect(upmasterVisualState(track, getUpmasterJobs(store))).toBe('ready');
    expect(hasWorkingUpmasterJobs(getUpmasterJobs(store))).toBe(false);

    expect(markUpmasterPlayed('f1', { storage: store, now: 3000 })).toBe(true);
    expect(upmasterVisualState(track, getUpmasterJobs(store))).toBe('ready-played');
  });

  it('auto-clears the unplayed green dot when the new upmastered track is played', () => {
    const store = makeMemStorage();
    const orig = { fileId: 'f1', title: 'Hamelech' };
    const next = { fileId: 'f2', title: 'Hamelech (Upmastered)' };

    markUpmasterReady(orig, { newTitle: 'Hamelech (Upmastered)', newFileId: 'f2' }, { storage: store, now: 1000 });
    expect(upmasterVisualState(orig, getUpmasterJobs(store))).toBe('ready');

    // Playing the original song does not clear the green dot for the new song.
    expect(markUpmasterPlayedIfMatchesTrack(orig, { storage: store, now: 1500 })).toBe(false);
    expect(upmasterVisualState(orig, getUpmasterJobs(store))).toBe('ready');

    // Playing the new upmastered song clears the green dot.
    expect(markUpmasterPlayedIfMatchesTrack(next, { storage: store, now: 2000 })).toBe(true);
    expect(upmasterVisualState(orig, getUpmasterJobs(store))).toBe('ready-played');
  });

  it('finds uploaded upmastered track by fileId, sunoId, or title and returns null if not uploaded yet', () => {
    const tracks = [
      { fileId: 'f1', title: 'Zachreinu', songId: '11111111-1111-1111-1111-111111111111' },
      { fileId: 'f2', title: 'Zachreinu (Upmastered)', songId: '22222222-2222-2222-2222-222222222222' },
    ];
    const byId = new Map(tracks.map((t) => [t.fileId, t]));

    expect(findUploadedUpmasterTrack({ sourceFileId: 'f1', newFileId: 'f2' }, tracks, byId)?.fileId).toBe('f2');
    expect(findUploadedUpmasterTrack({ sourceFileId: 'f1', newSunoId: '22222222-2222-2222-2222-222222222222' }, tracks, byId)?.fileId).toBe('f2');
    expect(findUploadedUpmasterTrack({ sourceFileId: 'f1', newTitle: 'zachreinu (upmastered)' }, tracks, byId)?.fileId).toBe('f2');
    expect(findUploadedUpmasterTrack({ sourceFileId: 'f1', newTitle: 'Not Uploaded Yet' }, tracks, byId)).toBeNull();
  });

  it('merges upmasterJobs cleanly across devices and inside bug-log.json mergeLogs', () => {
    const local = {
      f1: { status: 'working', sourceFileId: 'f1', sourceTitle: 'Zachreinu', sentAtMs: 1000, updatedAtMs: 1000 },
    };
    const remote = {
      f1: { status: 'ready', sourceFileId: 'f1', sourceTitle: 'Zachreinu', sentAtMs: 1000, completedAtMs: 2000, updatedAtMs: 2000, newTitle: 'Zachreinu (Upmastered)', newSunoUrl: 'https://suno.com/song/xyz' },
    };
    const merged = mergeUpmasterJobs(local, remote);
    expect(merged.f1.status).toBe('ready');
    expect(merged.f1.newSunoUrl).toBe('https://suno.com/song/xyz');

    const logMerged = mergeLogs({ bugs: [], upmasterJobs: local }, { bugs: [], upmasterJobs: remote });
    expect(logMerged.upmasterJobs.f1.status).toBe('ready');
    expect(MM_JOBS_KEY).toBe('dmp:upmasterJobs');
  });
});
