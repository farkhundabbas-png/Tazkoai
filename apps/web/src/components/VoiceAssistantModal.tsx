'use client';

import { API_URL, apiFetch } from '@/lib/api';
import { useUiStore, type WorkspaceSummary } from '@/lib/store';
import {
  VoiceTurnTracker,
  buildCleanSessionUpdate,
  buildVerbatimSpeakCommand,
  isLikelySpeakerEcho,
  readResponseTurnId,
} from '@/lib/voice-turn-tracker';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLanguageByCode } from '@tazko/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

type VoiceState =
  | 'Ready'
  | 'Connecting'
  | 'Listening'
  | 'Thinking'
  | 'Speaking'
  | 'Interrupted'
  | 'Reconnecting'
  | 'Connection failed'
  | 'Budget exceeded'
  | 'AI disabled';

interface ProposedActionItem {
  id: string;
  toolName: string;
  title: string;
  summary: string;
  targetChannel: string | null;
  targetRecipient: string | null;
  status: string;
  executionResultJson?: Record<string, unknown> | null;
}

interface VisualSourceCard {
  kind: string;
  id: string;
  title: string;
  channel: string;
  accountLabel?: string;
  sender?: string;
  priority?: string;
  priorityReason?: string;
  bodyPreview?: string;
}

interface CommDraftActionItem {
  id: string;
  channel: string;
  recipientName: string;
  recipientAddress: string;
  subject?: string | null;
  bodyPlain: string;
  status: string;
  version?: number;
  expiresAt?: string | null;
  deliveryStatus?: string | null;
  errorMessage?: string | null;
  missingInfoWarningsJson?: string[];
}

interface NextActionSuggestion {
  label: string;
  prompt: string;
  actionType: string;
}

interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  provider?: string;
  model?: string;
  tools?: string[];
  visualCards?: VisualSourceCard[];
  at: string;
}

interface UserVoicePrefs {
  spokenLanguage: string;
  transcriptLanguage: string;
  transcriptScript: 'ROMAN_URDU' | 'URDU_SCRIPT' | 'ENGLISH' | 'HINDI_SCRIPT' | 'ORIGINAL';
  aiResponseLanguage: string;
  aiSpokenLanguage: string;
  outboundLanguage: string;
  autoDetect: boolean;
  codeSwitchingEnabled: boolean;
  preferredVoice: string;
  assistantStyle: 'NATURAL_FRIENDLY' | 'PROFESSIONAL' | 'EXECUTIVE';
  responseVerbosity: 'CONCISE' | 'BALANCED' | 'DETAILED';
  speakingSpeed: number;
  approvalMode: 'VISUAL_ONLY' | 'VOICE_SCOPED' | 'BOTH';
  voiceProviderPreference: 'AUTO' | 'AZURE_OPENAI' | 'GEMINI';
}

interface ActiveVoiceChallenge {
  id: string;
  actionId: string;
  recipientName: string;
  channel: string;
  draftVersion: number;
  expiresAt: string;
  confirmationHint: string;
}

interface VoiceDiagnosticRow {
  id: string;
  turnId: string;
  rawScript: string;
  normalizedTranscript: string;
  detectedIntent: string;
  selectedToolsJson: string[];
  draftId: string | null;
  normalizationMs: number;
  totalLatencyMs: number;
  createdAt: string;
}

interface VoiceCapabilitiesResponse {
  aiEnabled: boolean;
  budgetExceeded: boolean;
  workspaceMode: string;
  realtimeAvailable: boolean;
  realtimeProvider: string | null;
  realtimeModel: string | null;
  ttsAvailable: boolean;
  ttsProvider: string;
  ttsModel: string;
  sttAvailable: boolean;
  sttProvider: string;
  llmAvailable: boolean;
  llmProvider: string;
  llmModel: string;
  supportedVoices: string[];
  availableTools: Array<{ name: string; kind: string; description: string }>;
  pendingActions: ProposedActionItem[];
  pendingDrafts?: CommDraftActionItem[];
  activeChallenge?: ActiveVoiceChallenge | null;
  preferences?: UserVoicePrefs;
}

export function VoiceAssistantModal({
  workspace,
  open,
  onClose,
}: {
  workspace: WorkspaceSummary;
  open: boolean;
  onClose: () => void;
}) {
  const { language, setLanguage, showToast } = useUiStore();
  const qc = useQueryClient();
  const isDukan = workspace.mode === 'DUKAN';
  const langMeta = getLanguageByCode(language);

  const [voiceState, setVoiceState] = useState<VoiceState>('Ready');
  const [selectedVoice, setSelectedVoice] = useState('coral');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [engineMode, setEngineMode] = useState<'IDLE' | 'REALTIME_WEBRTC' | 'FALLBACK_PIPELINE'>('IDLE');
  const [activeProviderLabel, setActiveProviderLabel] = useState<string>('');
  const [muted, setMuted] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [textInput, setTextInput] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [proposedActions, setProposedActions] = useState<ProposedActionItem[]>([]);
  const [commActionItems, setCommActionItems] = useState<CommDraftActionItem[]>([]);
  const [activeChallenge, setActiveChallenge] = useState<ActiveVoiceChallenge | null>(null);
  const [nextSuggestions, setNextSuggestions] = useState<NextActionSuggestion[]>([]);
  const [assistantMode, setAssistantMode] = useState<'SIMPLE' | 'ADVANCED'>(isDukan ? 'SIMPLE' : 'ADVANCED');
  const [resolvingActionId, setResolvingActionId] = useState<string | null>(null);
  const [langPanelOpen, setLangPanelOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<VoiceDiagnosticRow[]>([]);
  const [voicePrefs, setVoicePrefs] = useState<UserVoicePrefs>({
    spokenLanguage: 'ur',
    transcriptLanguage: 'ur-Latn',
    transcriptScript: 'ROMAN_URDU',
    aiResponseLanguage: 'ur-Latn',
    aiSpokenLanguage: 'ur',
    outboundLanguage: 'MATCH_RECIPIENT',
    autoDetect: false,
    codeSwitchingEnabled: true,
    preferredVoice: 'coral',
    assistantStyle: 'NATURAL_FRIENDLY',
    responseVerbosity: 'CONCISE',
    speakingSpeed: 1.0,
    approvalMode: 'VISUAL_ONLY',
    voiceProviderPreference: 'AZURE_OPENAI',
  });
  const turnTrackerRef = useRef<VoiceTurnTracker>(new VoiceTurnTracker());
  const activeFetchAbortRef = useRef<AbortController | null>(null);
  const assistantSpeakingRef = useRef<boolean>(false);
  const lastAssistantSpokenTextRef = useRef<string>('');
  const lastAssistantStoppedAtRef = useRef<number>(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const analyserIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const { data: caps } = useQuery({
    queryKey: ['voice-caps', workspace.id],
    enabled: open,
    queryFn: () =>
      apiFetch<VoiceCapabilitiesResponse>(`/api/v1/workspaces/${workspace.id}/voice/capabilities`, {
        workspaceId: workspace.id,
      }),
  });

  useEffect(() => {
    if (!caps) return;
    if (!caps.aiEnabled) setVoiceState('AI disabled');
    else if (caps.budgetExceeded) setVoiceState('Budget exceeded');
    else if (voiceState === 'AI disabled' || voiceState === 'Budget exceeded') setVoiceState('Ready');
    if (caps.preferences) {
      setVoicePrefs(caps.preferences);
      setSelectedVoice(caps.preferences.preferredVoice || 'coral');
    }
    setActiveChallenge(caps.activeChallenge ?? null);
    if (caps.pendingDrafts) {
      setCommActionItems(caps.pendingDrafts);
    }
    setProposedActions(caps.pendingActions ?? []);
  }, [caps, voiceState]);

  useEffect(() => {
    if (open) {
      void qc.invalidateQueries({ queryKey: ['voice-caps', workspace.id] });
    }
  }, [open, qc, workspace.id]);

  // Session timer
  useEffect(() => {
    if (engineMode === 'IDLE') return;
    const id = window.setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [engineMode]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [transcript, proposedActions]);

  const stopSpeaking = useCallback((markInterrupted = true) => {
    assistantSpeakingRef.current = false;
    lastAssistantStoppedAtRef.current = Date.now();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.currentTime = 0;
    }
    if (dcRef.current && dcRef.current.readyState === 'open') {
      dcRef.current.send(JSON.stringify({ type: 'response.cancel' }));
    }
    if (markInterrupted) {
      setVoiceState('Interrupted');
    }
  }, []);

  const cleanupMedia = useCallback(() => {
    stopSpeaking(false);
    if (activeFetchAbortRef.current) {
      activeFetchAbortRef.current.abort();
      activeFetchAbortRef.current = null;
    }
    turnTrackerRef.current.reset();
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
    if (dcRef.current) {
      dcRef.current.close();
      dcRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (analyserIntervalRef.current) {
      window.clearInterval(analyserIntervalRef.current);
      analyserIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, [stopSpeaking]);

  useEffect(() => {
    if (!open) {
      cleanupMedia();
      setEngineMode('IDLE');
    }
    return () => cleanupMedia();
  }, [open, cleanupMedia]);

  function startAudioLevelMeter(stream: MediaStream) {
    try {
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const arr = new Uint8Array(analyser.frequencyBinCount);
      analyserIntervalRef.current = window.setInterval(() => {
        analyser.getByteFrequencyData(arr);
        const avg = arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length);
        setAudioLevel(Math.min(100, Math.round(avg * 1.4)));
      }, 100);
    } catch {
      // AudioContext unavailable in headless/restricted environment
    }
  }

  async function speakReply(text: string, turnId?: string) {
    lastAssistantSpokenTextRef.current = text;
    assistantSpeakingRef.current = true;
    setVoiceState('Speaking');
    try {
      const tts = await apiFetch<{ mode: string; mimeType?: string; audioBase64?: string }>(
        `/api/v1/workspaces/${workspace.id}/voice/tts`,
        { method: 'POST', workspaceId: workspace.id, body: { text, voice: selectedVoice } },
      );
      if (turnId && !turnTrackerRef.current.isCurrentTurn(turnId)) {
        assistantSpeakingRef.current = false;
        return;
      }
      if (tts.mode === 'live' && tts.audioBase64) {
        const audio = new Audio(`data:${tts.mimeType ?? 'audio/mpeg'};base64,${tts.audioBase64}`);
        ttsAudioRef.current = audio;
        audio.onended = () => {
          assistantSpeakingRef.current = false;
          lastAssistantStoppedAtRef.current = Date.now();
          turnTrackerRef.current.markComplete(turnId);
          setVoiceState('Ready');
        };
        audio.onerror = () => {
          assistantSpeakingRef.current = false;
          lastAssistantStoppedAtRef.current = Date.now();
          turnTrackerRef.current.markFailed(turnId);
          setVoiceState('Ready');
        };
        await audio.play();
        return;
      }
    } catch {
      // Fall through cleanly to browser SpeechSynthesis
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = language === 'urdu_script' || language === 'ur' ? 'ur-PK' : language === 'ar' ? 'ar-SA' : 'en-US';
      utter.rate = voicePrefs.speakingSpeed || 1.0;
      utter.onend = () => {
        assistantSpeakingRef.current = false;
        lastAssistantStoppedAtRef.current = Date.now();
        turnTrackerRef.current.markComplete(turnId);
        setVoiceState('Ready');
      };
      utter.onerror = () => {
        assistantSpeakingRef.current = false;
        lastAssistantStoppedAtRef.current = Date.now();
        turnTrackerRef.current.markFailed(turnId);
        setVoiceState('Ready');
      };
      window.speechSynthesis.speak(utter);
    } else {
      assistantSpeakingRef.current = false;
      turnTrackerRef.current.markComplete(turnId);
      setVoiceState('Ready');
    }
  }

  async function saveVoicePrefs(patch: Partial<UserVoicePrefs>) {
    try {
      const res = await apiFetch<{ preferences: UserVoicePrefs }>(
        `/api/v1/workspaces/${workspace.id}/voice/preferences`,
        { method: 'PATCH', workspaceId: workspace.id, body: patch },
      );
      setVoicePrefs(res.preferences);
      setSelectedVoice(res.preferences.preferredVoice || 'alloy');
      void qc.invalidateQueries({ queryKey: ['voice-caps', workspace.id] });
      showToast(`Voice preference saved: Transcript=${res.preferences.transcriptScript}, AI=${res.preferences.aiResponseLanguage}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save voice preferences');
    }
  }

  async function resetVoicePrefs() {
    const res = await apiFetch<{ preferences: UserVoicePrefs }>(
      `/api/v1/workspaces/${workspace.id}/voice/preferences/reset`,
      { method: 'POST', workspaceId: workspace.id },
    );
    setVoicePrefs(res.preferences);
    showToast('Voice language preferences reset to Roman Urdu defaults.');
  }

  async function loadDiagnostics() {
    try {
      const res = await apiFetch<{ diagnostics: VoiceDiagnosticRow[] }>(
        `/api/v1/workspaces/${workspace.id}/voice/diagnostics`,
        { workspaceId: workspace.id },
      );
      setDiagnostics(res.diagnostics ?? []);
    } catch {
      // ignore
    }
  }

  async function submitUtterance(
    rawText: string,
    activeSessionId?: string | null,
    explicitTurnId?: string,
    transcriptConfidence?: number | null,
  ) {
    const clean = rawText.trim();
    if (!clean) return;

    // Cancel any superseded in-flight turn or stale playback before starting this turn
    stopSpeaking(false);
    if (activeFetchAbortRef.current) {
      activeFetchAbortRef.current.abort();
    }
    const controller = new AbortController();
    activeFetchAbortRef.current = controller;

    const generatedTurnId = explicitTurnId || `turn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const turnId = explicitTurnId
      ? (turnTrackerRef.current.isCurrentTurn(explicitTurnId) ? explicitTurnId : turnTrackerRef.current.beginTurn(explicitTurnId).id)
      : turnTrackerRef.current.acceptTranscript(null, generatedTurnId) ?? turnTrackerRef.current.beginTurn(generatedTurnId).id;
    if (turnTrackerRef.current.current && turnTrackerRef.current.current.id === turnId) {
      turnTrackerRef.current.current.phase = 'THINKING';
    }

    setErrorBanner(null);
    setVoiceState('Thinking');

    const userMsgId = `u_${turnId}`;
    const hasIndicOrUrdu = /[\u0900-\u097F\u0600-\u06FF]/.test(clean);
    const provisionalText =
      voicePrefs.transcriptScript === 'ROMAN_URDU' && hasIndicOrUrdu
        ? 'Normalizing transcript to Roman Urdu…'
        : clean;

    setTranscript((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text: provisionalText, at: new Date().toISOString() },
    ]);

    try {
      const res = await apiFetch<{
        sessionId?: string | null;
        turnId?: string;
        normalizedTranscript?: string;
        detectedIntent?: string;
        preferences?: UserVoicePrefs;
        duplicateIgnored?: boolean;
        spokenResponse?: string;
        displayResponse?: string;
        replyText: string;
        provider: string;
        model: string;
        mode: string;
        toolsExecuted: Array<{ toolName: string; kind: string; ok: boolean; error?: string }>;
        proposedActions: ProposedActionItem[];
        actionItems?: CommDraftActionItem[];
        visualCards?: VisualSourceCard[];
        nextActionSuggestions?: NextActionSuggestion[];
        activeChallenge?: ActiveVoiceChallenge | null;
        warning?: string;
      }>(`/api/v1/workspaces/${workspace.id}/voice/turn`, {
        method: 'POST',
        workspaceId: workspace.id,
        signal: controller.signal,
        body: {
          utterance: clean,
          sessionId: activeSessionId ?? sessionId ?? undefined,
          turnId,
          transcriptConfidence: transcriptConfidence ?? null,
          language,
          assistantMode,
        },
      });

      // STALE RESPONSE GUARD: If the user interrupted or began a newer turn while this request was in flight,
      // discard the stale assistant response completely so responses NEVER display or play out of order!
      if (!turnTrackerRef.current.isCurrentTurn(turnId)) {
        return;
      }

      if (res.duplicateIgnored) {
        setTranscript((prev) => prev.filter((m) => m.id !== userMsgId));
        setVoiceState(engineMode === 'REALTIME_WEBRTC' ? 'Listening' : 'Ready');
        return;
      }

      if (res.normalizedTranscript) {
        setTranscript((prev) =>
          prev.map((m) => (m.id === userMsgId ? { ...m, text: res.normalizedTranscript! } : m)),
        );
      }
      if (res.preferences) {
        setVoicePrefs(res.preferences);
      }
      if (res.sessionId && !sessionId) setSessionId(res.sessionId);
      const displayText = res.displayResponse || res.replyText;
      const spokenText = (res.spokenResponse || res.replyText || '').trim();
      setActiveChallenge(res.activeChallenge ?? null);
      setActiveProviderLabel(`${res.provider} / ${res.model}`);
      setTranscript((prev) => [
        ...prev,
        {
          id: `a_${turnId}`,
          role: 'assistant',
          text: displayText,
          provider: res.provider,
          model: res.model,
          tools: res.toolsExecuted.map((t) => t.toolName),
          visualCards: res.visualCards,
          at: new Date().toISOString(),
        },
      ]);
      if (res.proposedActions?.length) {
        setProposedActions((prev) => [...res.proposedActions, ...prev]);
      }
      if (res.actionItems?.length) {
        setCommActionItems((prev) => {
          const map = new Map(prev.map((a) => [a.id, a]));
          for (const item of res.actionItems!) map.set(item.id, item);
          return Array.from(map.values());
        });
      }
      setNextSuggestions(res.nextActionSuggestions ?? []);
      void qc.invalidateQueries({ queryKey: ['ai-usage', workspace.id] });
      void qc.invalidateQueries({ queryKey: ['comm-actions', workspace.id] });
      if (
        res.toolsExecuted.some(
          (t) =>
            t.toolName === 'execute_scoped_voice_approval' ||
            t.toolName.startsWith('draft_') ||
            t.toolName.includes('cancel') ||
            t.toolName.includes('edit'),
        )
      ) {
        void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
        void qc.invalidateQueries({ queryKey: ['conversation', workspace.id] });
        void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
        void qc.invalidateQueries({ queryKey: ['today', workspace.id] });
        void qc.invalidateQueries({ queryKey: ['voice-caps', workspace.id] });
      }
      if (diagOpen) void loadDiagnostics();

      if (!turnTrackerRef.current.canSpeak(turnId)) {
        return;
      }
      if (dcRef.current && dcRef.current.readyState === 'open' && spokenText) {
        lastAssistantSpokenTextRef.current = spokenText;
        assistantSpeakingRef.current = true;
        turnTrackerRef.current.markSpeechRequested(turnId);
        dcRef.current.send(
          JSON.stringify(buildVerbatimSpeakCommand(spokenText, turnId, voicePrefs.assistantStyle)),
        );
        setVoiceState('Speaking');
      } else if (spokenText) {
        turnTrackerRef.current.markSpeechRequested(turnId);
        await speakReply(spokenText, turnId);
      } else {
        turnTrackerRef.current.markComplete(turnId);
        setVoiceState(engineMode === 'REALTIME_WEBRTC' ? 'Listening' : 'Ready');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (!turnTrackerRef.current.isCurrentTurn(turnId)) {
        return;
      }
      turnTrackerRef.current.markFailed(turnId);
      const msg = err instanceof Error ? err.message : 'Voice turn failed';
      setErrorBanner(msg);
      setVoiceState(msg.toLowerCase().includes('budget') ? 'Budget exceeded' : msg.toLowerCase().includes('firewall') ? 'AI disabled' : 'Connection failed');
    }
  }

  async function startVoiceConversation() {
    if (!caps?.aiEnabled) {
      setVoiceState('AI disabled');
      return;
    }
    if (caps.budgetExceeded) {
      setVoiceState('Budget exceeded');
      return;
    }
    setErrorBanner(null);
    setVoiceState('Connecting');
    setDurationSec(0);

    try {
      // Engine 1: Zero-Secret Server-Side SDP Proxy (reused from verified AI-VOICE azure-realtime.provider.ts)
      // Browser NEVER receives an ephemeral secret — posts SDP offer and receives SDP answer!
      if (caps?.realtimeAvailable) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            },
            video: false,
          });
          localStreamRef.current = stream;
          startAudioLevelMeter(stream);

          const pc = new RTCPeerConnection();
          pcRef.current = pc;
          stream.getTracks().forEach((track) => pc.addTrack(track, stream));

          pc.ontrack = (ev) => {
            if (remoteAudioRef.current) {
              remoteAudioRef.current.srcObject = ev.streams[0] ?? null;
              void remoteAudioRef.current.play().catch(() => {});
            }
          };

          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'disconnected') setVoiceState('Reconnecting');
            if (pc.connectionState === 'failed') {
              setVoiceState('Connection failed');
              setErrorBanner('WebRTC Realtime connection dropped. You can reconnect or use text/mic fallback.');
            }
          };

          const dc = pc.createDataChannel('oai-events');
          dcRef.current = dc;

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);

          const negotiated = await apiFetch<{
            sessionId: string;
            mode: 'REALTIME_WEBRTC';
            provider: string;
            model: string;
            voice: string;
            transcriptionModel: string;
            sdpAnswer: string;
          }>(`/api/v1/workspaces/${workspace.id}/voice/realtime-negotiate`, {
            method: 'POST',
            workspaceId: workspace.id,
            body: { sdpOffer: offer.sdp, language, voice: selectedVoice, assistantMode },
          });

          setSessionId(negotiated.sessionId);
          setActiveProviderLabel(`${negotiated.provider} / ${negotiated.model}`);

          // Clean AI-VOICE `buildCleanSessionUpdate`: NO `model`, NO biasing `transcription.prompt`,
          // NO forced single-language lock — preserves verbatim Urdu + English speech recognition!
          dc.onopen = () => {
            dc.send(
              JSON.stringify(
                buildCleanSessionUpdate({
                  transcriptionModel: negotiated.transcriptionModel || 'gpt-live-transcribe',
                  voice: negotiated.voice,
                }),
              ),
            );
          };

          dc.onmessage = async (event) => {
            try {
              const msg = JSON.parse(String(event.data)) as Record<string, unknown> & {
                type?: string;
                item_id?: string;
                transcript?: string;
                confidence?: number;
                logprobs?: Array<{ logprob?: number }>;
              };
              if (msg.type === 'input_audio_buffer.speech_started') {
                const newTurnId = `rt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                turnTrackerRef.current.beginTurn(newTurnId);
                if (activeFetchAbortRef.current) {
                  activeFetchAbortRef.current.abort();
                  activeFetchAbortRef.current = null;
                }
                if (assistantSpeakingRef.current && dcRef.current?.readyState === 'open') {
                  dcRef.current.send(JSON.stringify({ type: 'response.cancel' }));
                  assistantSpeakingRef.current = false;
                  lastAssistantStoppedAtRef.current = Date.now();
                }
                setVoiceState('Listening');
              } else if (msg.type === 'output_audio_buffer.started' || msg.type === 'response.audio.delta') {
                const respTurnId = readResponseTurnId(msg);
                if (respTurnId && !turnTrackerRef.current.isCurrentTurn(respTurnId)) {
                  return;
                }
                assistantSpeakingRef.current = true;
                turnTrackerRef.current.markSpeaking(respTurnId);
                setVoiceState('Speaking');
              } else if (msg.type === 'output_audio_buffer.stopped' || msg.type === 'response.done') {
                const respTurnId = readResponseTurnId(msg);
                if (respTurnId && !turnTrackerRef.current.isCurrentTurn(respTurnId)) {
                  return;
                }
                assistantSpeakingRef.current = false;
                lastAssistantStoppedAtRef.current = Date.now();
                turnTrackerRef.current.markComplete(respTurnId);
                setVoiceState('Listening');
              } else if (msg.type === 'conversation.item.input_audio_transcription.completed' && msg.transcript?.trim()) {
                const rawSpoken = msg.transcript.trim();
                const recentlySpoke =
                  assistantSpeakingRef.current || Date.now() - lastAssistantStoppedAtRef.current < 650;
                if (isLikelySpeakerEcho(rawSpoken, lastAssistantSpokenTextRef.current, recentlySpoke)) {
                  return;
                }

                const itemKey = msg.item_id || `rt_${Date.now()}`;
                const acceptedTurnId = turnTrackerRef.current.acceptTranscript(itemKey, itemKey);
                if (!acceptedTurnId) return;

                let conf: number | null = typeof msg.confidence === 'number' ? msg.confidence : null;
                if (conf === null && Array.isArray(msg.logprobs) && msg.logprobs.length > 0) {
                  const vals = msg.logprobs.map((l) => l.logprob).filter((v): v is number => typeof v === 'number');
                  if (vals.length > 0) conf = Math.min(1, Math.max(0, Math.exp(vals.reduce((a, b) => a + b, 0) / vals.length)));
                }
                void submitUtterance(rawSpoken, negotiated.sessionId, acceptedTurnId, conf);
              }
            } catch {
              // ignore non-JSON events
            }
          };

          await pc.setRemoteDescription({ type: 'answer', sdp: negotiated.sdpAnswer });

          setEngineMode('REALTIME_WEBRTC');
          setVoiceState('Listening');
          setTranscript((prev) => [
            ...prev,
            {
              id: `s_${Date.now()}`,
              role: 'system',
              text: `Connected live via ${negotiated.provider} WebRTC Realtime (${negotiated.model} + ${negotiated.transcriptionModel}, zero-secret server SDP proxy). Speak naturally in English, Urdu, or Roman Urdu!`,
              at: new Date().toISOString(),
            },
          ]);
          return;
        } catch (webrtcErr) {
          cleanupMedia();
          setErrorBanner(
            `WebRTC Realtime unavailable (${webrtcErr instanceof Error ? webrtcErr.message : 'mic permission denied'}). Switched to Live Voice Fallback Pipeline.`,
          );
        }
      }

      const session = await apiFetch<{
        sessionId: string;
        mode: 'REALTIME_WEBRTC' | 'FALLBACK_PIPELINE';
        provider: string;
        model: string;
        voice: string;
        realtimeFallbackReason?: string;
      }>(`/api/v1/workspaces/${workspace.id}/voice/realtime-session`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { language, voice: selectedVoice, preferRealtime: false },
      });
      setSessionId(session.sessionId);
      setActiveProviderLabel(`${session.provider} / ${session.model}`);

      // Engine 2: Universal Live Voice Fallback Pipeline (STT + Business-Aware LLM + TTS / SpeechSynthesis)
      setEngineMode('FALLBACK_PIPELINE');
      setVoiceState('Ready');
      setTranscript((prev) => [
        ...prev,
        {
          id: `s_${Date.now()}`,
          role: 'system',
          text: isDukan
            ? `AI Voice Ready (${session.provider}/${session.model}). Mic dabaa kar bolein ya neeche likhein.`
            : `Connected via Live Voice Pipeline (${session.provider}/${session.model}). ${session.realtimeFallbackReason ?? ''}`,
          at: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start voice session';
      setErrorBanner(msg);
      setVoiceState('Connection failed');
    }
  }

  async function toggleFallbackMicCapture() {
    if (voiceState === 'Speaking') {
      stopSpeaking(true);
    }

    // Stop active recording if currently listening
    if (voiceState === 'Listening') {
      if (speechRecRef.current) {
        speechRecRef.current.stop();
        speechRecRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setVoiceState('Thinking');
      return;
    }

    // Prefer native browser SpeechRecognition for instant low-latency VAD if available, else MediaRecorder -> server STT!
    const SpeechRecCtor =
      typeof window !== 'undefined'
        ? ((window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
            (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition)
        : undefined;

    if (SpeechRecCtor) {
      try {
        const rec = new SpeechRecCtor() as {
          lang: string;
          interimResults: boolean;
          continuous: boolean;
          onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
          onerror: (e: { error: string }) => void;
          onend: () => void;
          start: () => void;
          stop: () => void;
        };
        rec.lang = language === 'urdu_script' || language === 'ur' ? 'ur-PK' : language === 'ar' ? 'ar-SA' : 'en-US';
        rec.interimResults = false;
        rec.continuous = false;
        rec.onresult = (e) => {
          const text = e.results[0]?.[0]?.transcript;
          if (text) void submitUtterance(text);
          else setVoiceState('Ready');
        };
        rec.onerror = (e) => {
          setErrorBanner(`Microphone/Speech note: ${e.error}. You can also type below.`);
          setVoiceState('Ready');
        };
        rec.onend = () => {
          speechRecRef.current = null;
        };
        speechRecRef.current = rec;
        setVoiceState('Listening');
        rec.start();
        return;
      } catch {
        // fall through to MediaRecorder
      }
    }

    // MediaRecorder -> Server-side Gemini/Azure Whisper STT
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        video: false,
      });
      localStreamRef.current = stream;
      startAudioLevelMeter(stream);
      audioChunksRef.current = [];
      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      mr.onstop = async () => {
        const blob = new Blob(audioChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        stream.getTracks().forEach((t) => t.stop());
        if (blob.size < 200) {
          setVoiceState('Ready');
          return;
        }
        setVoiceState('Thinking');
        try {
          const form = new FormData();
          form.append('file', blob, 'voice-input.webm');
          const token = window.localStorage.getItem('tazko_token');
          const resp = await fetch(`${API_URL}/api/v1/workspaces/${workspace.id}/voice/transcribe`, {
            method: 'POST',
            headers: { 'x-workspace-id': workspace.id, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            credentials: 'include',
            body: form,
          });
          const json = (await resp.json()) as { transcript?: string; warning?: string };
          if (json.transcript?.trim()) {
            await submitUtterance(json.transcript);
          } else {
            setErrorBanner(json.warning ?? 'Could not hear speech clearly — please try again or type below.');
            setVoiceState('Ready');
          }
        } catch (err) {
          setErrorBanner(err instanceof Error ? err.message : 'Transcription failed');
          setVoiceState('Connection failed');
        }
      };
      setVoiceState('Listening');
      mr.start();
    } catch {
      setErrorBanner('Microphone permission denied or unavailable. Use the text input below to talk with TAZKO.');
      setVoiceState('Ready');
    }
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
  }

  async function endConversation() {
    cleanupMedia();
    if (sessionId) {
      await apiFetch(`/api/v1/workspaces/${workspace.id}/voice/sessions/${sessionId}/end`, {
        method: 'POST',
        workspaceId: workspace.id,
        body: { durationSec },
      }).catch(() => {});
    }
    setEngineMode('IDLE');
    setSessionId(null);
    setDurationSec(0);
    setVoiceState('Ready');
  }

  async function resolveProposedAction(actionId: string, decision: 'confirm' | 'cancel') {
    setResolvingActionId(actionId);
    try {
      if (decision === 'confirm') {
        const res = await apiFetch<{ ok: boolean; action: ProposedActionItem; result: { detail?: string; error?: string } }>(
          `/api/v1/workspaces/${workspace.id}/voice/actions/${actionId}/confirm`,
          { method: 'POST', workspaceId: workspace.id },
        );
        setProposedActions((prev) => prev.map((a) => (a.id === actionId ? res.action : a)));
        const report = res.result?.detail ?? res.result?.error ?? (res.ok ? 'Action executed!' : 'Action failed');
        setTranscript((prev) => [
          ...prev,
          { id: `act_${Date.now()}`, role: 'assistant', text: `${res.ok ? '✅' : '⚠️'} ${report}`, at: new Date().toISOString() },
        ]);
        showToast(report);
        void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
        void qc.invalidateQueries({ queryKey: ['orders', workspace.id] });
        void qc.invalidateQueries({ queryKey: ['khata', workspace.id] });
      } else {
        await apiFetch(`/api/v1/workspaces/${workspace.id}/voice/actions/${actionId}/cancel`, {
          method: 'POST',
          workspaceId: workspace.id,
        });
        setProposedActions((prev) => prev.map((a) => (a.id === actionId ? { ...a, status: 'CANCELLED' } : a)));
        showToast('Proposed action cancelled — nothing was sent or changed.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action update failed');
    } finally {
      setResolvingActionId(null);
    }
  }

  if (!open) return null;

  const mins = String(Math.floor(durationSec / 60)).padStart(2, '0');
  const secs = String(durationSec % 60).padStart(2, '0');

  const stateBadgeStyle =
    voiceState === 'Listening'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : voiceState === 'Speaking'
        ? 'bg-indigo-100 text-indigo-800 border-indigo-300'
        : voiceState === 'Thinking' || voiceState === 'Connecting' || voiceState === 'Reconnecting'
          ? 'bg-amber-100 text-amber-900 border-amber-300'
          : voiceState === 'Connection failed' || voiceState === 'Budget exceeded' || voiceState === 'AI disabled'
            ? 'bg-rose-100 text-rose-800 border-rose-300'
            : 'bg-slate-100 text-slate-800 border-slate-300';

  const quickPrompts = isDukan
    ? [
        'Aaj ki sales aur galle ka cash kitna hai?',
        'Sabse zyada udhaar kis par hai?',
        'Low stock items kaunse hain?',
        'Suppliers ko kitna dena hai?',
      ]
    : [
        'Aaj ki important messages batao',
        'Kaun se channels connected hain?',
        'Meri follow-ups aur commitments batao',
        'Business pulse sunao',
      ];

  return (
    <div
      data-testid="voice-assistant-modal"
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        dir={langMeta.rtl ? 'rtl' : 'ltr'}
        className="w-full max-w-2xl max-h-[92vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <audio ref={remoteAudioRef} autoPlay className="hidden" />

        {/* Header */}
        <div className="p-4 border-b flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-extrabold text-base" style={{ fontFamily: 'var(--font-display)' }}>
                🎙️ {isDukan ? 'TAZKO Bol Kar Madad (Voice AI)' : 'TAZKO Voice Assistant'}
              </h2>
              <span data-testid="voice-state-badge" className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap ${stateBadgeStyle}`}>
                {voiceState}
              </span>
              {engineMode !== 'IDLE' && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-black/5">
                  ⏱ {mins}:{secs}
                </span>
              )}
            </div>
            <div className="text-[11px] mt-0.5 flex flex-wrap items-center gap-2" style={{ color: 'var(--text-muted)' }}>
              <span data-testid="voice-provider-status-pill">
                {diagOpen ? (
                  <>
                    Provider:{' '}
                    <strong>
                      {activeProviderLabel || (caps?.realtimeAvailable ? `${caps.realtimeProvider} Realtime (${caps.realtimeModel})` : `${caps?.llmProvider ?? 'Checking'} (${caps?.llmModel ?? '...'})`)}
                    </strong>
                  </>
                ) : (
                  <strong>
                    {caps?.realtimeAvailable
                      ? 'Live Voice Connected (Azure AI)'
                      : caps?.llmProvider === 'azure_openai'
                        ? 'Voice Ready · Azure AI'
                        : caps?.llmProvider === 'gemini'
                          ? 'Voice Ready · Gemini AI'
                          : 'Voice Ready'}
                  </strong>
                )}
              </span>
              <span>•</span>
              <span
                data-testid="voice-active-language-badge"
                className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold text-[10px]"
              >
                🔤 {voicePrefs.transcriptScript === 'ROMAN_URDU' ? 'Roman Urdu' : voicePrefs.transcriptScript.replace('_', ' ')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              data-testid="toggle-voice-lang-settings"
              onClick={() => setLangPanelOpen((v) => !v)}
              className={`px-2 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap ${langPanelOpen ? 'bg-indigo-600 text-white border-indigo-600' : ''}`}
              style={langPanelOpen ? undefined : { borderColor: 'var(--border-subtle)' }}
            >
              🌐 Language
            </button>
            <button
              type="button"
              data-testid="toggle-voice-diagnostics"
              onClick={() => {
                const next = !diagOpen;
                setDiagOpen(next);
                if (next) void loadDiagnostics();
              }}
              className={`px-2 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap ${diagOpen ? 'bg-slate-800 text-white border-slate-800' : ''}`}
              style={diagOpen ? undefined : { borderColor: 'var(--border-subtle)' }}
            >
              🔍 Trace
            </button>
            <button
              type="button"
              onClick={() => setAssistantMode((m) => (m === 'SIMPLE' ? 'ADVANCED' : 'SIMPLE'))}
              className="px-2 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap"
              style={{ borderColor: 'var(--border-subtle)' }}
              title="Toggle Simple (Dukan) vs Advanced (Executive Chief of Staff) Voice Mode"
            >
              {assistantMode === 'SIMPLE' ? '🏪 Simple' : '🏢 Advanced'}
            </button>
            <select
              aria-label="Voice assistant language"
              className="px-2 py-1 text-xs tazko-input"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="ur">PK Roman Urdu</option>
              <option value="urdu_script">PK اردو</option>
              <option value="en">US English</option>
              <option value="ar">AE العربية</option>
            </select>
            <select
              aria-label="Voice style"
              className="px-2 py-1 text-xs tazko-input"
              value={selectedVoice}
              onChange={(e) => {
                setSelectedVoice(e.target.value);
                void saveVoicePrefs({ preferredVoice: e.target.value });
              }}
            >
              {(caps?.supportedVoices ?? ['coral', 'alloy', 'ash', 'ballad', 'echo', 'sage', 'shimmer', 'verse']).map((v) => (
                <option key={v} value={v}>
                  🔊 {v}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                void speakReply(
                  voicePrefs.aiResponseLanguage === 'en'
                    ? 'Hello! I am TAZKO, your personal assistant. How can I help you today?'
                    : 'Assalam-o-Alaikum! Main TAZKO hoon. Aaj aapki kya madad kar sakta hoon?',
                )
              }
              className="px-2 py-1 rounded-lg border text-[11px] font-bold whitespace-nowrap"
              style={{ borderColor: 'var(--border-subtle)' }}
              title="Preview selected assistant voice"
            >
              ▶ Preview
            </button>
            <button type="button" onClick={onClose} className="px-2 py-1 text-sm font-bold" aria-label="Close voice assistant">
              ✕
            </button>
          </div>
        </div>

        {/* Expandable Voice & Language Preferences Panel (Persisted per Authenticated User) */}
        {langPanelOpen && (
          <div
            data-testid="voice-language-settings"
            className="p-3.5 border-b text-xs space-y-2.5"
            style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between">
              <div className="font-extrabold">🌐 Voice &amp; Transcript Language Preferences (Persisted)</div>
              <button type="button" onClick={resetVoicePrefs} className="text-[11px] text-indigo-600 font-bold hover:underline">
                Reset to Defaults
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">Spoken Language</span>
                <select
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.spokenLanguage}
                  onChange={(e) => void saveVoicePrefs({ spokenLanguage: e.target.value })}
                >
                  <option value="ur">Urdu + English (Code-Switching)</option>
                  <option value="en">English</option>
                  <option value="ar">Arabic</option>
                  <option value="hi">Hindi</option>
                  <option value="pa">Punjabi</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">My Speech Transcript Script</span>
                <select
                  data-testid="select-transcript-script"
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.transcriptScript}
                  onChange={(e) =>
                    void saveVoicePrefs({
                      transcriptScript: e.target.value as UserVoicePrefs['transcriptScript'],
                      transcriptLanguage: e.target.value === 'ENGLISH' ? 'en' : e.target.value === 'URDU_SCRIPT' ? 'urdu_script' : 'ur-Latn',
                    })
                  }
                >
                  <option value="ROMAN_URDU">Roman Urdu (Latin — Transliterates)</option>
                  <option value="URDU_SCRIPT">Urdu Script (اردو)</option>
                  <option value="ENGLISH">English (Translates Urdu speech)</option>
                  <option value="HINDI_SCRIPT">Hindi Script (देवनागरी)</option>
                  <option value="ORIGINAL">Original Raw ASR Transcript</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">AI Response Text</span>
                <select
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.aiResponseLanguage}
                  onChange={(e) => void saveVoicePrefs({ aiResponseLanguage: e.target.value })}
                >
                  <option value="ur-Latn">Roman Urdu</option>
                  <option value="en">English</option>
                  <option value="urdu_script">Urdu Script</option>
                  <option value="ar">Arabic</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">AI Spoken Language</span>
                <select
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.aiSpokenLanguage}
                  onChange={(e) => void saveVoicePrefs({ aiSpokenLanguage: e.target.value })}
                >
                  <option value="ur">Natural Urdu + English Terms</option>
                  <option value="en">English</option>
                  <option value="ar">Arabic</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">Outbound Message Language</span>
                <select
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.outboundLanguage}
                  onChange={(e) => void saveVoicePrefs({ outboundLanguage: e.target.value })}
                >
                  <option value="MATCH_RECIPIENT">Match Recipient / Thread</option>
                  <option value="ur-Latn">Roman Urdu</option>
                  <option value="en">English</option>
                  <option value="urdu_script">Urdu Script</option>
                </select>
              </label>
              <div className="flex items-end gap-3 pb-1">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold">
                  <input
                    type="checkbox"
                    checked={voicePrefs.codeSwitchingEnabled}
                    onChange={(e) => void saveVoicePrefs({ codeSwitchingEnabled: e.target.checked })}
                  />
                  Code-Switching
                </label>
                <label className="flex items-center gap-1.5 text-[11px] font-semibold">
                  <input
                    type="checkbox"
                    checked={voicePrefs.autoDetect}
                    onChange={(e) => void saveVoicePrefs({ autoDetect: e.target.checked })}
                  />
                  Auto Detect
                </label>
              </div>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">Voice Sending Approval Mode</span>
                <select
                  data-testid="select-approval-mode"
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.approvalMode}
                  onChange={(e) =>
                    void saveVoicePrefs({ approvalMode: e.target.value as UserVoicePrefs['approvalMode'] })
                  }
                >
                  <option value="VISUAL_ONLY">Visual Confirm Only (Default)</option>
                  <option value="VOICE_SCOPED">Secure Hands-Free Voice Confirm</option>
                  <option value="BOTH">Both Visual &amp; Scoped Voice</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">Conversational Style</span>
                <select
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.assistantStyle}
                  onChange={(e) =>
                    void saveVoicePrefs({ assistantStyle: e.target.value as UserVoicePrefs['assistantStyle'] })
                  }
                >
                  <option value="NATURAL_FRIENDLY">Natural &amp; Friendly</option>
                  <option value="PROFESSIONAL">Professional</option>
                  <option value="EXECUTIVE">Executive Concise</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold block">Voice Brain Provider</span>
                <select
                  className="w-full px-2 py-1 text-xs tazko-input"
                  value={voicePrefs.voiceProviderPreference}
                  onChange={(e) =>
                    void saveVoicePrefs({
                      voiceProviderPreference: e.target.value as UserVoicePrefs['voiceProviderPreference'],
                    })
                  }
                >
                  <option value="AZURE_OPENAI">Azure OpenAI (Consistent Chat + Drafts)</option>
                  <option value="GEMINI">Google Gemini</option>
                  <option value="AUTO">Auto (Primary Workspace AI)</option>
                </select>
              </label>
            </div>
          </div>
        )}

        {/* Developer Voice Diagnostics Drawer (Redacted Turn Traceability) */}
        {diagOpen && (
          <div
            data-testid="voice-diagnostics-panel"
            className="p-3 border-b text-[11px] max-h-40 overflow-y-auto space-y-1.5"
            style={{ background: 'var(--bg-app)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="font-extrabold flex items-center justify-between">
              <span>🔍 Voice Turn Traceability (Latest {diagnostics.length} turns)</span>
              <button type="button" onClick={() => void loadDiagnostics()} className="text-indigo-600 font-bold">
                ↻ Refresh
              </button>
            </div>
            {diagnostics.length === 0 ? (
              <div style={{ color: 'var(--text-muted)' }}>No turns recorded yet.</div>
            ) : (
              diagnostics.slice(0, 6).map((d) => (
                <div key={d.id} className="p-1.5 rounded border font-mono text-[10px]" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div>
                    <strong>{d.detectedIntent}</strong> · script:{d.rawScript} · tools:[{(d.selectedToolsJson ?? []).join(',') || 'none'}] · {d.totalLatencyMs}ms (norm:{d.normalizationMs}ms)
                  </div>
                  <div className="truncate opacity-80">&ldquo;{d.normalizedTranscript}&rdquo;{d.draftId ? ` · draftId:${d.draftId}` : ''}</div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Animated Listening / Speaking Visualizer + Controls */}
        <div className="p-4 border-b flex flex-col items-center gap-3" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}>
          <div className="relative flex items-center justify-center">
            <div
              className={`w-20 h-20 rounded-full flex items-center justify-center text-white text-2xl shadow-lg transition-transform ${
                voiceState === 'Listening'
                  ? 'bg-emerald-600 ring-8 ring-emerald-300/60 scale-105'
                  : voiceState === 'Speaking'
                    ? 'bg-indigo-600 ring-8 ring-indigo-300/60 scale-105'
                    : voiceState === 'Thinking' || voiceState === 'Connecting'
                      ? 'bg-amber-500 ring-4 ring-amber-200'
                      : isDukan
                        ? 'bg-emerald-600'
                        : 'bg-indigo-600'
              }`}
              style={{ transform: audioLevel > 10 ? `scale(${1 + Math.min(0.18, audioLevel / 450)})` : undefined }}
            >
              {voiceState === 'Listening' ? '🎙️' : voiceState === 'Speaking' ? '🔊' : voiceState === 'Thinking' ? '✨' : '🎤'}
            </div>
          </div>

          {/* Animated Waveform Bars */}
          <div className="flex items-end justify-center gap-1 h-6" aria-hidden="true">
            {[16, 28, 42, 60, 48, 34, 56, 40, 24, 18].map((base, idx) => {
              const active = voiceState === 'Listening' || voiceState === 'Speaking';
              const h = active ? Math.max(20, ((base + audioLevel + idx * 9) % 100)) : 20;
              return (
                <span
                  key={idx}
                  className={`w-1.5 rounded-full transition-all duration-150 ${
                    voiceState === 'Listening' ? 'bg-emerald-500' : voiceState === 'Speaking' ? 'bg-indigo-500' : 'bg-slate-300'
                  }`}
                  style={{ height: `${Math.round((h / 100) * 24)}px` }}
                />
              );
            })}
          </div>

          {/* Primary Voice Action Controls */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {engineMode === 'IDLE' ? (
              <button
                type="button"
                data-testid="start-voice-btn"
                disabled={voiceState === 'AI disabled' || voiceState === 'Budget exceeded' || voiceState === 'Connecting'}
                onClick={startVoiceConversation}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white whitespace-nowrap disabled:opacity-50 ${
                  isDukan ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {voiceState === 'Connecting'
                  ? 'Connecting...'
                  : caps?.realtimeAvailable
                    ? '🎙️ Start Realtime Voice'
                    : isDukan
                      ? '🎙️ Baat Shuru Karein'
                      : '🎙️ Start Voice Session'}
              </button>
            ) : (
              <>
                {engineMode === 'FALLBACK_PIPELINE' && (
                  <button
                    type="button"
                    onClick={toggleFallbackMicCapture}
                    className={`px-4 py-2 rounded-xl text-xs font-bold text-white whitespace-nowrap ${
                      voiceState === 'Listening' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {voiceState === 'Listening' ? '⏹ Stop Listening' : '🎙️ Hold / Tap to Speak'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleMute}
                  className="px-3 py-2 rounded-xl text-xs font-bold border whitespace-nowrap"
                  style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-surface)' }}
                >
                  {muted ? '🔇 Unmute' : '🔊 Mute'}
                </button>
                {voiceState === 'Speaking' && (
                  <button
                    type="button"
                    onClick={() => stopSpeaking(true)}
                    className="px-3 py-2 rounded-xl text-xs font-bold bg-amber-500 text-white whitespace-nowrap"
                  >
                    ✋ Interrupt
                  </button>
                )}
                <button
                  type="button"
                  onClick={endConversation}
                  className="px-3 py-2 rounded-xl text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
                >
                  ⏹ End Conversation
                </button>
              </>
            )}
          </div>

          {errorBanner && (
            <div className="w-full p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center justify-between gap-2">
              <span>⚠️ {errorBanner}</span>
              <button type="button" onClick={startVoiceConversation} className="px-2 py-1 rounded bg-rose-600 text-white font-bold whitespace-nowrap">
                ↻ Reconnect
              </button>
            </div>
          )}
        </div>

        {/* Transcript + Safe Confirmation Action Cards */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[220px]">
          {transcript.length === 0 && (
            <div className="space-y-3 text-center py-4">
              <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {isDukan
                  ? 'Aap sales, udhaar khata, rate list pooch sakte hain ya WhatsApp message tayyar karwa sakte hain (bina aapki ijazat koi message send nahi hoga).'
                  : 'Ask about live orders, sales, Khata balances, unread chats, Knowledge Base policies, or prepare confirmed WhatsApp/Telegram actions.'}
              </div>
              <div className="flex flex-wrap justify-center gap-1.5">
                {quickPrompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void submitUtterance(p)}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold border hover:border-indigo-400 transition"
                    style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
                  >
                    💬 {p}
                  </button>
                ))}
              </div>
            </div>
          )}

          {transcript.map((item) => (
            <div key={item.id} className={`flex flex-col ${item.role === 'user' ? 'items-end' : 'items-start'} space-y-1.5`}>
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm border ${
                  item.role === 'user'
                    ? 'bg-indigo-600 text-white border-transparent'
                    : item.role === 'system'
                      ? 'bg-amber-50 text-amber-950 border-amber-200 text-xs'
                      : ''
                }`}
                style={item.role === 'assistant' ? { background: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' } : undefined}
              >
                <div className="whitespace-pre-wrap leading-relaxed">{item.text}</div>
                {item.role === 'user' && (
                  <div className="mt-1 flex justify-end">
                    <button
                      type="button"
                      data-testid="correct-transcript-btn"
                      onClick={() => {
                        setTextInput(item.text);
                        const input = document.querySelector<HTMLInputElement>('[data-testid="voice-text-input"]');
                        input?.focus();
                      }}
                      className="text-[10px] opacity-85 hover:opacity-100 underline"
                      title="Edit transcript and resend"
                    >
                      ✎ Edit &amp; Resend
                    </button>
                  </div>
                )}
                {diagOpen && (item.model || (item.tools && item.tools.length > 0)) && (
                  <div
                    data-testid="voice-bubble-diagnostics"
                    className="mt-1.5 pt-1 border-t border-black/10 text-[10px] opacity-75 flex flex-wrap gap-1.5 font-mono"
                  >
                    {item.model && <span>{item.provider}/{item.model}</span>}
                    {item.tools?.map((t) => (
                      <span key={t} className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                        🔧 {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Contextual Visual Source Cards (reused AI-VOICE-MOBILE provenance pattern) */}
              {item.visualCards && item.visualCards.length > 0 && (
                <div className="w-full max-w-[92%] grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {item.visualCards.map((card, cIdx) => (
                    <div
                      key={`${card.id}_${cIdx}`}
                      className="p-2.5 rounded-xl border text-[11px] space-y-1"
                      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold text-[10px]">
                          {card.channel}
                          {card.accountLabel && card.accountLabel.toUpperCase() !== card.channel.toUpperCase()
                            ? ` · ${card.accountLabel}`
                            : ''}
                        </span>
                        {card.priority && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[10px]">
                            {card.priority}
                          </span>
                        )}
                      </div>
                      <div className="font-bold truncate">{card.title}</div>
                      {card.bodyPreview && (
                        <div className="line-clamp-2 opacity-80">{card.bodyPreview}</div>
                      )}
                      {card.priorityReason && (
                        <div className="text-[10px] text-indigo-700 dark:text-indigo-300">💡 {card.priorityReason}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* Contextual Next-Action Suggestion Pills */}
          {nextSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {nextSuggestions.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => void submitUtterance(s.prompt)}
                  className="px-3 py-1 rounded-full text-[11px] font-bold border border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                >
                  ✨ {s.label}
                </button>
              ))}
            </div>
          )}

          {/* Active Scoped Hands-Free Voice Confirmation Banner */}
          {activeChallenge && (
            <div
              data-testid="active-voice-challenge-banner"
              className="p-3 rounded-2xl border-2 border-emerald-400 bg-emerald-50/90 text-emerald-950 text-xs flex flex-wrap items-center justify-between gap-2"
            >
              <div>
                <div className="font-extrabold">🎙️ Secure Hands-Free Confirmation Active ({activeChallenge.channel})</div>
                <div className="mt-0.5">
                  To send to <strong>{activeChallenge.recipientName}</strong>, say:{' '}
                  <span className="font-mono font-bold bg-white/80 px-1.5 py-0.5 rounded">
                    &ldquo;{activeChallenge.confirmationHint}&rdquo;
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Prepared Communication Action Queue Cards (Voice-to-Email / Batch Drafts / Voice-Edited Drafts) */}
          {commActionItems.map((act) => (
            <div
              key={act.id}
              data-testid={`voice-comm-action-${act.id}`}
              className="p-3.5 rounded-2xl border-2 border-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30 space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-extrabold">
                  ✉️ [{act.channel}] To: {act.recipientName} ({act.recipientAddress})
                  <span className="ml-1.5 text-[10px] font-mono opacity-75">v{act.version ?? 1} · #{act.id.slice(-6)}</span>
                </div>
                  <span
                    title={`Status: ${act.status}`}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      act.status === 'SENT'
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : act.status === 'SANDBOX_SIMULATED'
                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                          : act.status === 'FAILED'
                            ? 'bg-rose-100 text-rose-900 border-rose-300'
                            : 'bg-white text-slate-800 border-slate-300'
                    }`}
                  >
                    {act.status === 'SANDBOX_SIMULATED'
                      ? 'Test Mode Only (Not Sent Live)'
                      : act.status === 'SENT'
                        ? 'Live Sent'
                        : act.status === 'PENDING_REVIEW'
                          ? 'Awaiting Approval'
                          : act.status === 'APPROVED'
                            ? 'Approved · Ready'
                            : act.status}
                  </span>
              </div>
              {act.subject && <div className="font-bold text-indigo-800 dark:text-indigo-200">Subject: {act.subject}</div>}
              <pre className="whitespace-pre-wrap font-sans p-2 rounded-lg bg-white/80 dark:bg-black/20 text-[11px] leading-relaxed">
                {act.bodyPlain}
              </pre>
              {act.errorMessage && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                  ⚠️ {act.errorMessage}
                </div>
              )}
              {act.status !== 'SENT' && act.status !== 'SANDBOX_SIMULATED' && act.status !== 'CANCELLED' && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    data-testid={`approve-send-action-${act.id}`}
                    onClick={async () => {
                      try {
                        await apiFetch(`/api/v1/workspaces/${workspace.id}/communication/actions/${act.id}/approve`, {
                          method: 'POST',
                          workspaceId: workspace.id,
                          body: { expectedVersion: act.version ?? 1 },
                        });
                        const exec = await apiFetch<{
                          ok: boolean;
                          deliveryMode?: 'LIVE' | 'SANDBOX_SIMULATED' | 'UNCONFIGURED';
                          action: CommDraftActionItem;
                        }>(`/api/v1/workspaces/${workspace.id}/communication/actions/${act.id}/execute`, {
                          method: 'POST',
                          workspaceId: workspace.id,
                          body: { expectedVersion: act.version ?? 1 },
                        });
                        setCommActionItems((prev) => prev.map((x) => (x.id === act.id ? exec.action : x)));
                        setActiveChallenge(null);
                        void qc.invalidateQueries({ queryKey: ['conversations', workspace.id] });
                        void qc.invalidateQueries({ queryKey: ['conversation', workspace.id] });
                        void qc.invalidateQueries({ queryKey: ['briefing', workspace.id] });
                        void qc.invalidateQueries({ queryKey: ['today', workspace.id] });
                        void qc.invalidateQueries({ queryKey: ['comm-actions', workspace.id] });
                        void qc.invalidateQueries({ queryKey: ['voice-caps', workspace.id] });
                        showToast(
                          exec.deliveryMode === 'SANDBOX_SIMULATED'
                            ? 'Simulated in SANDBOX_MODE only — live channel not connected, NO external message sent.'
                            : exec.ok
                              ? 'Sent cleanly via connected provider!'
                              : exec.action.errorMessage ?? 'Channel not connected — draft preserved safely.',
                        );
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Approval/execution blocked');
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl font-bold bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    ✓ Approve &amp; Send (v{act.version ?? 1})
                  </button>
                  <button
                    type="button"
                    onClick={() => void speakReply(`${act.channel} draft for ${act.recipientName}: ${act.bodyPlain}`)}
                    className="px-2.5 py-1.5 rounded-xl font-semibold border bg-white text-slate-800"
                  >
                    🔊 Read Aloud
                  </button>
                  <button
                    type="button"
                    onClick={() => void submitUtterance('Isko short aur formal karo')}
                    className="px-2.5 py-1.5 rounded-xl font-semibold border bg-white text-slate-800"
                  >
                    ✏️ Shorten &amp; Formalize
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await apiFetch<{ action: CommDraftActionItem }>(
                        `/api/v1/workspaces/${workspace.id}/communication/actions/${act.id}/cancel`,
                        { method: 'POST', workspaceId: workspace.id },
                      );
                      setCommActionItems((prev) => prev.map((x) => (x.id === act.id ? res.action : x)));
                    }}
                    className="px-2.5 py-1.5 rounded-xl font-semibold border bg-white text-slate-700"
                  >
                    ✕ Cancel
                  </button>
                </div>
              )}
            </div>
          ))}

          {/* Explicit Human-Approval Confirmation Cards (Outbound & Mutating Actions) */}
          {proposedActions.map((act) => (
            <div
              key={act.id}
              data-testid={`voice-action-${act.id}`}
              className={`p-3.5 rounded-2xl border-2 space-y-2 text-xs ${
                act.status === 'PENDING_CONFIRMATION'
                  ? 'border-amber-400 bg-amber-50/80 text-amber-950'
                  : act.status === 'EXECUTED'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : 'border-slate-300 bg-slate-100 text-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-extrabold text-sm">🛡️ {act.title}</div>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white/80 border">
                  {act.status}
                </span>
              </div>
              <div className="whitespace-pre-wrap leading-snug">{act.summary}</div>
              {act.status === 'PENDING_CONFIRMATION' ? (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="confirm-voice-action-btn"
                    disabled={resolvingActionId === act.id}
                    onClick={() => resolveProposedAction(act.id, 'confirm')}
                    className="px-3.5 py-1.5 rounded-xl font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    {resolvingActionId === act.id ? 'Executing...' : '✓ Confirm & Execute'}
                  </button>
                  <button
                    type="button"
                    disabled={resolvingActionId === act.id}
                    onClick={() => resolveProposedAction(act.id, 'cancel')}
                    className="px-3 py-1.5 rounded-xl font-bold border bg-white text-slate-800 whitespace-nowrap"
                  >
                    ✕ Cancel
                  </button>
                </div>
              ) : (
                act.executionResultJson && (
                  <div className="text-[11px] font-semibold">
                    Result: {String((act.executionResultJson as { detail?: string; error?: string }).detail ?? (act.executionResultJson as { error?: string }).error ?? act.status)}
                  </div>
                )
              )}
            </div>
          ))}
        </div>

        {/* Text Input Fallback Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!textInput.trim()) return;
            const q = textInput;
            setTextInput('');
            void submitUtterance(q);
          }}
          className="p-3 border-t flex gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <input
            data-testid="voice-text-input"
            className="flex-1 px-3 py-2 text-xs sm:text-sm tazko-input"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder={
              isDukan
                ? 'Yahan likhein ya mic use karein (e.g. "Bilal ko WhatsApp pe bolo ke order ready hai")'
                : 'Type fallback or speak (e.g. "Ali ko WhatsApp pe bolo ke order ready hai")'
            }
          />
          <button
            type="submit"
            disabled={!textInput.trim() || voiceState === 'Thinking' || voiceState === 'AI disabled' || voiceState === 'Budget exceeded'}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
