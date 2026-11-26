// Saves a game session + every answer to Supabase. Events are sent in batches so nothing is lost.
// The server checks every answer and caps the final score at what the saved answers could earn.
import { startGameSession, endGameSession, insertGameEvents } from '../api.js';
import { toast } from '../ui.js';

const BATCH = 8;        // send after this many answers…
const MAX_BATCH = 50;   // …and never more than the server accepts at once

export class GameSession {
  constructor(game, system, level) {
    Object.assign(this, { game, system, level, id: null, buffer: [], timer: null, startedAt: Date.now() });
    this._onHide = () => { if (document.visibilityState === 'hidden') this.flush(); };
    document.addEventListener('visibilitychange', this._onHide);
  }

  async start() {
    try {
      this.id = await startGameSession(this.game, this.system, this.level);
    } catch (e) {
      console.error(e);
      toast(/limit/i.test(e?.message || '') ? e.message : 'Playing offline: this game will not be saved.', 'error');
    }
    this.timer = setInterval(() => this.flush(), 8000);
    return this.id;
  }

  log({ slug, promptType = 'name', correct, responseMs = null }) {
    if (!this.id) return;
    this.buffer.push({ slug, prompt_type: promptType, correct: !!correct,
      response_ms: responseMs == null ? null : Math.max(0, Math.round(responseMs)) });
    if (this.buffer.length >= BATCH) this.flush();
  }

  async flush() {
    if (!this.id || !this.buffer.length || this.flushing) return;
    this.flushing = true;
    try {
      while (this.buffer.length) {
        const rows = this.buffer.splice(0, MAX_BATCH);
        try { await insertGameEvents(this.id, rows); } catch (e) { console.error(e); this.buffer.unshift(...rows); break; }
      }
    } finally { this.flushing = false; }
  }

  async end(fields) {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this._onHide);
    if (!this.id) return;
    while (this.flushing) await new Promise((r) => setTimeout(r, 50));
    await this.flush();
    try {
      await endGameSession(this.id, { duration_ms: Date.now() - this.startedAt, ...fields });
    } catch (e) { console.error(e); toast('Could not save your score.', 'error'); }
  }
}
