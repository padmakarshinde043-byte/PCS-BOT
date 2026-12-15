import { useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import { toEnglishDigits } from '../utils/botHelpers';

interface VoiceCommandButtonProps {
  onTranscript: (text: string) => void;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function VoiceCommandButton({ onTranscript }: VoiceCommandButtonProps) {
  const [listening, setListening] = useState(false);
  const [unsupportedMsg, setUnsupportedMsg] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  function handleToggle() {
    setUnsupportedMsg(null);
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setUnsupportedMsg('Voice input not supported in this browser.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const text = toEnglishDigits(event.results?.[0]?.[0]?.transcript?.trim() || '');
      if (text) {
        onTranscript(text);
      }
      setListening(false);
    };

    recognition.onerror = () => {
      setListening(false);
    };

    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleToggle}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
          listening
            ? 'bg-rose-950/60 border-rose-500/60 text-rose-300'
            : 'bg-slate-900 border-slate-700 text-sky-300 hover:bg-slate-800'
        }`}
      >
        {listening ? (
          <>
            <MicOff className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
            <span>Stop</span>
          </>
        ) : (
          <>
            <Mic className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>Voice</span>
          </>
        )}
      </button>
      {unsupportedMsg && (
        <span className="text-[11px] text-rose-400">{unsupportedMsg}</span>
      )}
    </div>
  );
}
