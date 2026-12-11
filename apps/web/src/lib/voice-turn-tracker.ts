/**
 * Strict Voice Turn Sequencing, Clean Realtime Commands & Acoustic Echo Guard.
 * Adapted from verified AI-VOICE `turn-tracker.ts` and `realtime-commands.ts`.
 *
 * Prevents:
 * 1. Out-of-order / racing assistant replies when multiple utterances arrive quickly.
 * 2. Duplicate processing of redelivered `conversation.item.input_audio_transcription.completed` events.
 * 3. Stale audio playing over a newer user question after barge-in.
 * 4. Assistant speaker audio echoing back into the microphone and displaying as user speech
 *    (e.g. assistant says "Wa Alaikum Assalam" -> mic captures "Walaikum Assalam").
 * 5. Biasing `transcription.prompt` or forced single-language lock corrupting English/Urdu speech.
 */

export type VoiceTurnPhase =
  | 'USER_SPEAKING'
  | 'AWAITING_TRANSCRIPT'
  | 'THINKING'
  | 'SPEECH_REQUESTED'
  | 'SPEAKING'
  | 'COMPLETE'
  | 'ABANDONED'
  | 'FAILED';

export interface TrackedVoiceTurn {
  readonly id: string;
  readonly startedAt: number;
  phase: VoiceTurnPhase;
  transcriptItemId: string | null;
  speechRequested: boolean;
}

export class VoiceTurnTracker {
  private turns = new Map<string, TrackedVoiceTurn>();
  private seenItemIds = new Set<string>();
  private currentId: string | null = null;

  public get current(): TrackedVoiceTurn | null {
    return this.currentId === null ? null : (this.turns.get(this.currentId) ?? null);
  }

  public beginTurn(id: string, now = Date.now()): TrackedVoiceTurn {
    const prev = this.current;
    if (prev && prev.phase !== 'COMPLETE' && prev.phase !== 'ABANDONED' && prev.phase !== 'FAILED') {
      prev.phase = 'ABANDONED';
    }
    const turn: TrackedVoiceTurn = {
      id,
      startedAt: now,
      phase: 'USER_SPEAKING',
      transcriptItemId: null,
      speechRequested: false,
    };
    this.turns.set(id, turn);
    this.currentId = id;
    this.prune();
    return turn;
  }

  public acceptTranscript(itemId: string | null, fallbackTurnId: string): string | null {
    if (itemId && this.seenItemIds.has(itemId)) {
      return null;
    }
    if (itemId) {
      this.seenItemIds.add(itemId);
    }

    let turn = this.current;
    if (!turn || turn.phase === 'COMPLETE' || turn.phase === 'ABANDONED' || turn.phase === 'FAILED' || turn.phase === 'THINKING' || turn.phase === 'SPEECH_REQUESTED' || turn.phase === 'SPEAKING') {
      turn = this.beginTurn(fallbackTurnId);
    }
    turn.transcriptItemId = itemId;
    turn.phase = 'THINKING';
    return turn.id;
  }

  public isCurrentTurn(turnId: string): boolean {
    const turn = this.turns.get(turnId);
    return Boolean(turn && turn.id === this.currentId && turn.phase !== 'ABANDONED' && turn.phase !== 'FAILED');
  }

  public canSpeak(turnId: string): boolean {
    const turn = this.turns.get(turnId);
    if (!turn) return false;
    if (turn.id !== this.currentId) return false;
    if (turn.phase !== 'THINKING') return false;
    return !turn.speechRequested;
  }

  public markSpeechRequested(turnId: string): void {
    const turn = this.turns.get(turnId);
    if (!turn) return;
    turn.speechRequested = true;
    turn.phase = 'SPEECH_REQUESTED';
  }

  public markSpeaking(turnId?: string | null): void {
    const target = turnId ? this.turns.get(turnId) : this.current;
    if (target && target.id === this.currentId) {
      target.phase = 'SPEAKING';
    }
  }

  public markComplete(turnId?: string | null): void {
    const target = turnId ? this.turns.get(turnId) : this.current;
    if (target && target.phase !== 'ABANDONED' && target.phase !== 'FAILED') {
      target.phase = 'COMPLETE';
    }
  }

  public markFailed(turnId?: string | null): void {
    const target = turnId ? this.turns.get(turnId) : this.current;
    if (target && target.phase !== 'COMPLETE' && target.phase !== 'ABANDONED') {
      target.phase = 'FAILED';
    }
  }

  public reset(): void {
    this.turns.clear();
    this.seenItemIds.clear();
    this.currentId = null;
  }

  private prune(keep = 30): void {
    if (this.turns.size <= keep) return;
    const ordered = [...this.turns.values()].sort((a, b) => a.startedAt - b.startedAt);
    for (const t of ordered.slice(0, this.turns.size - keep)) {
      if (t.id !== this.currentId) this.turns.delete(t.id);
    }
  }
}

/**
 * Clean Azure Realtime `session.update` matching verified AI-VOICE `realtime-commands.ts`:
 * - NO `model` field (rejected on live update).
 * - NO biasing `transcription.prompt` and NO forced single-language lock so both Urdu and English
 *   are transcribed verbatim without substituting greetings or corrupting English!
 * - `create_response: false` enforces the Single-Brain architecture.
 */
export function buildCleanSessionUpdate(params: {
  transcriptionModel: string;
  voice: string;
}): Record<string, unknown> {
  return {
    type: 'session.update',
    session: {
      type: 'realtime',
      audio: {
        input: {
          transcription: { model: params.transcriptionModel || 'gpt-live-transcribe' },
          turn_detection: {
            type: 'server_vad',
            create_response: false,
            interrupt_response: false,
          },
        },
        output: { voice: params.voice || 'alloy' },
      },
    },
  };
}

/**
 * Natural Verbatim Out-of-Band Speaker Command (`conversation: 'none'`), correlated by `metadata.turn_id`.
 * Guides natural human prosody and smooth Urdu+English code-switching while strictly forbidding
 * the realtime speaker from adding, translating, or rewriting any grounded facts or draft content!
 */
export function buildVerbatimSpeakCommand(
  answer: string,
  turnId: string,
  style: 'NATURAL_FRIENDLY' | 'PROFESSIONAL' | 'EXECUTIVE' = 'NATURAL_FRIENDLY',
): Record<string, unknown> {
  const text = answer.trim();
  const toneCue =
    style === 'EXECUTIVE'
      ? 'Speak in a calm, crisp, executive tone at a natural steady pace.'
      : style === 'PROFESSIONAL'
        ? 'Speak in a polite, warm, professional tone with clear pronunciation.'
        : 'Speak in a warm, natural, conversational human tone — like a helpful personal assistant on a call, never robotic.';

  return {
    type: 'response.create',
    response: {
      conversation: 'none',
      metadata: { turn_id: turnId },
      output_modalities: ['audio'],
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text }],
        },
      ],
      instructions:
        `${toneCue} Pronounce Urdu words and common English words (like WhatsApp, email, draft, message) smoothly and naturally. ` +
        'Read ONLY the supplied message aloud verbatim — do not add, remove, summarise, translate, answer, or comment on it.',
    },
  };
}

export function readResponseTurnId(message: Record<string, unknown>): string | null {
  const response = message['response'];
  if (typeof response !== 'object' || response === null) return null;
  const metadata = (response as Record<string, unknown>)['metadata'];
  if (typeof metadata !== 'object' || metadata === null) return null;
  const turnId = (metadata as Record<string, unknown>)['turn_id'];
  return typeof turnId === 'string' && turnId.length > 0 ? turnId : null;
}

/**
 * Acoustic speaker-to-mic echo filter.
 * Only active while assistant audio is playing or within a short acoustic tail window (~650ms).
 * Returns true if the captured transcript is overwhelmingly a phonetic/lexical echo of what the
 * assistant just spoke (e.g. assistant spoke "Wa Alaikum Assalam! ..." and mic captured "Walaikum Assalam").
 */
export function isLikelySpeakerEcho(
  capturedTranscript: string,
  lastAssistantSpoken: string,
  assistantSpeakingOrRecent: boolean,
): boolean {
  if (!assistantSpeakingOrRecent) return false;
  const capNorm = capturedTranscript
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const astNorm = lastAssistantSpoken
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!capNorm || !astNorm) return false;

  // Direct phonetic/compact substring match (normalizes repeated vowels so "Walaikum Assalam" matches "Wa Alaikum Assalam")
  const phoneticCompact = (s: string) =>
    s
      .replace(/\s+/g, '')
      .replace(/([aeiou])\1+/g, '$1')
      .replace(/y/g, 'i');
  const capCompact = phoneticCompact(capNorm);
  const astCompact = phoneticCompact(astNorm);
  if (capCompact.length >= 6 && astCompact.includes(capCompact)) {
    return true;
  }

  // Token overlap ratio >= 0.75 for multi-word captures during active assistant playback
  const capTokens = capNorm.split(' ').filter((w) => w.length >= 2);
  if (capTokens.length === 0) return false;
  const astSet = new Set(astNorm.split(' '));
  let hits = 0;
  for (const t of capTokens) {
    if (astSet.has(t) || astCompact.includes(t)) hits += 1;
  }
  return hits / capTokens.length >= 0.75;
}
