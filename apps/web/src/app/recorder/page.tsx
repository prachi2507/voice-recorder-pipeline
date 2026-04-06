"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Mic, Pause, Play, Square, Trash2 } from "lucide-react";
import { Button } from "@my-better-t-app/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@my-better-t-app/ui/components/card";
import { LiveWaveform } from "@/components/ui/live-waveform";
import { useRecorder, type WavChunk } from "@/hooks/use-recorder";
import {
  saveChunkToOPFS,
  uploadChunkFromOPFS,
  reconcile,
} from "@/hooks/use-opfs-uploader";

const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:3000";

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${ms}`;
}

function formatDuration(seconds: number) {
  return `${seconds.toFixed(1)}s`;
}

type ChunkStatus = "pending" | "uploading" | "done" | "error";

interface ChunkMeta {
  status: ChunkStatus;
  transcript: string | null;
  transcribing: boolean;
  speaker: string;
}

function ChunkRow({
  chunk,
  index,
  meta,
}: {
  chunk: WavChunk;
  index: number;
  meta: ChunkMeta;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      el.currentTime = 0;
      setPlaying(false);
    } else {
      el.play();
      setPlaying(true);
    }
  };

  const download = () => {
    const a = document.createElement("a");
    a.href = chunk.url;
    a.download = `chunk-${index + 1}.wav`;
    a.click();
  };

  const statusColor: Record<ChunkStatus, string> = {
    pending: "text-yellow-500",
    uploading: "text-blue-500",
    done: "text-green-500",
    error: "text-red-500",
  };

  const statusLabel: Record<ChunkStatus, string> = {
    pending: "queued",
    uploading: "uploading…",
    done: "uploaded ✓",
    error: "failed ✗",
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/50 bg-muted/30 px-3 py-3">
      <div className="flex items-center gap-3">
        <audio
          ref={audioRef}
          src={chunk.url}
          onEnded={() => setPlaying(false)}
          preload="none"
        />
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          #{index + 1}
        </span>
        <span className="text-xs tabular-nums">{formatDuration(chunk.duration)}</span>
        <span className={`text-xs ${statusColor[meta.status]}`}>
          {statusLabel[meta.status]}
        </span>
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" size="icon-xs" onClick={toggle}>
            {playing ? <Square className="size-3" /> : <Play className="size-3" />}
          </Button>
          <Button variant="ghost" size="icon-xs" onClick={download}>
            <Download className="size-3" />
          </Button>
        </div>
      </div>
      <div className="rounded-sm bg-background/60 px-3 py-2 text-xs border border-border/30 min-h-[36px]">
        {meta.transcribing ? (
          <span className="text-muted-foreground animate-pulse">Transcribing…</span>
        ) : meta.transcript ? (
          <div className="flex flex-col gap-1">
            <span className="text-blue-500 font-medium text-[10px] uppercase tracking-wide">
              {meta.speaker}
            </span>
            <span className="text-foreground leading-relaxed">{meta.transcript}</span>
          </div>
        ) : (
          <span className="text-muted-foreground">
            {meta.status === "done" ? "No speech detected" : "Waiting…"}
          </span>
        )}
      </div>
    </div>
  );
}

export default function RecorderPage() {
  const [deviceId] = useState<string | undefined>();
  const sessionId = useRef(crypto.randomUUID());
  const [chunkMeta, setChunkMeta] = useState<Record<string, ChunkMeta>>({});
  const processedChunks = useRef<Set<string>>(new Set());

  const { status, start, stop, pause, resume, chunks, elapsed, stream, clearChunks } =
    useRecorder({ chunkDuration: 5, deviceId });

  const isRecording = status === "recording";
  const isPaused = status === "paused";
  const isActive = isRecording || isPaused;

  const transcribeChunk = useCallback(async (chunkId: string, sId: string, index: number) => {
    setChunkMeta((prev) => ({
      ...prev,
      [chunkId]: { ...prev[chunkId], transcribing: true },
    }));
    try {
      const res = await fetch(`${SERVER_URL}/api/chunks/transcript-single`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chunkId, sessionId: sId }),
      });
      const data = await res.json() as { transcript: string; speaker: string };
      setChunkMeta((prev) => ({
        ...prev,
        [chunkId]: {
          ...prev[chunkId],
          transcribing: false,
          transcript: data.transcript,
          speaker: data.speaker ?? (index % 2 === 0 ? "Speaker A" : "Speaker B"),
        },
      }));
    } catch {
      setChunkMeta((prev) => ({
        ...prev,
        [chunkId]: {
          ...prev[chunkId],
          transcribing: false,
          transcript: "Transcription failed",
          speaker: index % 2 === 0 ? "Speaker A" : "Speaker B",
        },
      }));
    }
  }, []);

  useEffect(() => {
    const latestChunk = chunks[chunks.length - 1];
    if (!latestChunk) return;
    if (processedChunks.current.has(latestChunk.id)) return;
    processedChunks.current.add(latestChunk.id);
    const index = chunks.length - 1;

    setChunkMeta((prev) => ({
      ...prev,
      [latestChunk.id]: {
        status: "pending",
        transcript: null,
        transcribing: false,
        speaker: index % 2 === 0 ? "Speaker A" : "Speaker B",
      },
    }));

    const upload = async () => {
      await saveChunkToOPFS(latestChunk.id, latestChunk.blob);
      setChunkMeta((prev) => ({
        ...prev,
        [latestChunk.id]: { ...prev[latestChunk.id], status: "uploading" },
      }));
      const ok = await uploadChunkFromOPFS(latestChunk.id, sessionId.current);
      setChunkMeta((prev) => ({
        ...prev,
        [latestChunk.id]: { ...prev[latestChunk.id], status: ok ? "done" : "error" },
      }));
      if (ok) {
        await transcribeChunk(latestChunk.id, sessionId.current, index);
      }
    };

    upload();
  }, [chunks.length, transcribeChunk]);

  const handleStop = useCallback(async () => {
    stop();
    await reconcile(sessionId.current);
  }, [stop]);

  const handlePrimary = useCallback(() => {
    if (isActive) {
      handleStop();
    } else {
      sessionId.current = crypto.randomUUID();
      processedChunks.current.clear();
      setChunkMeta({});
      start();
    }
  }, [isActive, handleStop, start]);

  return (
    <div className="container mx-auto flex max-w-lg flex-col items-center gap-6 px-4 py-8">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Voice Recorder</CardTitle>
          <CardDescription>
            16 kHz WAV — 5s chunks — OPFS buffered — live transcription
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div className="overflow-hidden rounded-sm border border-border/50 bg-muted/20 text-foreground">
            <LiveWaveform
              active={isRecording}
              processing={isPaused}
              stream={stream}
              height={80}
              barWidth={3}
              barGap={1}
              barRadius={2}
              sensitivity={1.8}
              smoothingTimeConstant={0.85}
              fadeEdges
              fadeWidth={32}
              mode="static"
            />
          </div>
          <div className="text-center font-mono text-3xl tabular-nums tracking-tight">
            {formatTime(elapsed)}
          </div>
          <div className="flex items-center justify-center gap-3">
            <Button
              size="lg"
              variant={isActive ? "destructive" : "default"}
              className="gap-2 px-5"
              onClick={handlePrimary}
              disabled={status === "requesting"}
            >
              {isActive ? (
                <><Square className="size-4" />Stop</>
              ) : (
                <><Mic className="size-4" />{status === "requesting" ? "Requesting..." : "Record"}</>
              )}
            </Button>
            {isActive && (
              <Button size="lg" variant="outline" className="gap-2" onClick={isPaused ? resume : pause}>
                {isPaused ? (
                  <><Play className="size-4" />Resume</>
                ) : (
                  <><Pause className="size-4" />Pause</>
                )}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {chunks.length > 0 && (
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Chunks + Live Transcript</CardTitle>
            <CardDescription>
              {chunks.length} recorded — each chunk auto-transcribed via Whisper
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {chunks.map((chunk, i) => (
              <ChunkRow
                key={chunk.id}
                chunk={chunk}
                index={i}
                meta={
                  chunkMeta[chunk.id] ?? {
                    status: "pending",
                    transcript: null,
                    transcribing: false,
                    speaker: "Speaker A",
                  }
                }
              />
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 gap-1.5 self-end text-destructive"
              onClick={clearChunks}
            >
              <Trash2 className="size-3" />
              Clear all
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
