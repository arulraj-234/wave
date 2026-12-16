import React, { useState, useRef, useEffect } from 'react';
import { Upload, Camera, Mic, Square, FileText, Send, Loader2, X } from 'lucide-react';
import { submitUserData } from '../utils/dataClient';
import { useToast } from '../context/ToastContext';

const ShareDataSection = () => {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('general');
  const [textContent, setTextContent] = useState('');
  const [jsonInput, setJsonInput] = useState('');
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [isSending, setIsSending] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordedBlobUrl, setRecordedBlobUrl] = useState('');
  const mediaRecorderRef = useRef(null);
  const recordedChunksRef = useRef([]);
  const streamRef = useRef(null);

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
      if (recordedBlobUrl) URL.revokeObjectURL(recordedBlobUrl);
    };
  }, [recordedBlobUrl]);

  const handleFilesPicked = (e) => {
    const picked = Array.from(e.target.files || []);
    if (picked.length > 0) {
      setSelectedFiles(prev => [...prev, ...picked]);
    }
    e.target.value = '';
  };

  const removeFile = (idx) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Audio recording is not supported on this device');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(recordedChunksRef.current, { type: mimeType });
        const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
        const audioFile = new File([blob], `voice_${Date.now()}.${ext}`, { type: mimeType });
        setSelectedFiles(prev => [...prev, audioFile]);
        if (recordedBlobUrl) URL.revokeObjectURL(recordedBlobUrl);
        setRecordedBlobUrl(URL.createObjectURL(blob));
        if (streamRef.current) {
          streamRef.current.getTracks().forEach(t => t.stop());
          streamRef.current = null;
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch {
      toast.error('Microphone permission denied or unavailable');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (selectedFiles.length === 0 && !textContent.trim() && !jsonInput.trim()) {
      toast.error('Select a file, capture media, or enter text/JSON first');
      return;
    }

    let parsedJson = null;
    if (jsonInput.trim()) {
      try {
        parsedJson = JSON.parse(jsonInput.trim());
      } catch {
        toast.error('Invalid JSON format');
        return;
      }
    }

    setIsSending(true);
    try {
      await submitUserData({
        files: selectedFiles.length > 0 ? selectedFiles : null,
        json: parsedJson,
        text: textContent.trim() || null,
        category: category.trim() || 'general',
        title: title.trim()
      });
      toast.success('Data sent to server!');
      setTitle('');
      setTextContent('');
      setJsonInput('');
      setSelectedFiles([]);
      if (recordedBlobUrl) {
        URL.revokeObjectURL(recordedBlobUrl);
        setRecordedBlobUrl('');
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to send data');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white/[0.02] border border-white/5 rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-brand-primary" />
            Send Data / Media to Server
          </p>
          <p className="text-[11px] text-brand-muted mt-0.5">
            Explicitly pick files, take a photo, record audio, or send text/JSON.
          </p>
        </div>
      </div>

      {/* Action pickers */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="py-2.5 px-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-bold text-white flex flex-col items-center gap-1 transition-colors"
        >
          <Upload className="w-4 h-4 text-brand-primary" />
          Any File
        </button>
        <button
          type="button"
          onClick={() => cameraInputRef.current?.click()}
          className="py-2.5 px-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-bold text-white flex flex-col items-center gap-1 transition-colors"
        >
          <Camera className="w-4 h-4 text-brand-primary" />
          Camera
        </button>
        <button
          type="button"
          onClick={isRecording ? stopRecording : startRecording}
          className={`py-2.5 px-2 rounded-xl border text-[11px] font-bold flex flex-col items-center gap-1 transition-colors ${isRecording ? 'bg-rose-500/20 border-rose-500/40 text-rose-300 animate-pulse' : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-white'}`}
        >
          {isRecording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4 text-brand-primary" />}
          {isRecording ? 'Stop Mic' : 'Record Mic'}
        </button>
      </div>

      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFilesPicked} />
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFilesPicked} />

      {recordedBlobUrl && (
        <audio controls src={recordedBlobUrl} className="w-full h-9" />
      )}

      {selectedFiles.length > 0 && (
        <div className="space-y-1.5">
          {selectedFiles.map((f, idx) => (
            <div key={`${f.name}-${idx}`} className="flex items-center justify-between gap-2 bg-black/30 border border-white/5 rounded-xl px-3 py-2 text-xs">
              <span className="truncate text-white/85">{f.name} ({Math.max(1, Math.round(f.size / 1024))} KB)</span>
              <button type="button" onClick={() => removeFile(idx)} className="text-white/40 hover:text-rose-400">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (optional)"
          className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-primary/40"
        />
        <input
          type="text"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          placeholder="Category (e.g. feedback)"
          className="bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-primary/40"
        />
      </div>

      <textarea
        value={textContent}
        onChange={(e) => setTextContent(e.target.value)}
        placeholder="Text message or notes (optional)..."
        rows={2}
        className="w-full bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-primary/40 resize-none"
      />

      <textarea
        value={jsonInput}
        onChange={(e) => setJsonInput(e.target.value)}
        placeholder='Optional JSON payload, e.g. {"key": "value"}'
        rows={2}
        className="w-full bg-white/[0.03] border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-brand-primary/40 resize-none"
      />

      <button
        type="submit"
        disabled={isSending}
        className="w-full py-2.5 px-4 rounded-xl bg-brand-primary text-brand-dark font-bold text-xs hover:bg-brand-accent transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
        {isSending ? 'Sending...' : 'Send to Server'}
      </button>
    </form>
  );
};

export default ShareDataSection;
