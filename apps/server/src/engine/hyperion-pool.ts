import { existsSync } from 'node:fs';
import { toCanonicalFen, toFullFen } from '@overture/core';
import {
  HttpError,
  type EngineAnalysisResult,
  type HyperionEngine,
  type HyperionPoolStatus,
} from '../context';
import { collectBestLines } from './uci-parser';

export class EngineBusyError extends HttpError {
  constructor(message = 'Hyperion analysis queue is full. Please retry shortly.') {
    super(503, message, 'ENGINE_BUSY');
  }
}

export interface HyperionPoolConfig {
  binPath: string;
  maxWorkers: number;
  threads: number;
  hashMb: number;
  maxQueue: number;
  timeoutMs: number;
  syzygyPath?: string;
}

interface AnalyzeJob {
  canonicalFen: string;
  depth: number;
  multipv: number;
  movetimeMs: number;
  onProgress?: (partial: EngineAnalysisResult) => void;
  signal?: AbortSignal;
  resolve: (result: EngineAnalysisResult) => void;
  reject: (err: unknown) => void;
}

function defaultMovetimeMsForDepth(depth: number): number {
  if (depth <= 16) return 4500;
  if (depth <= 20) return 5500;
  if (depth <= 22) return 8500;
  if (depth <= 26) return 13000;
  if (depth <= 30) return 18000;
  if (depth <= 35) return 26000;
  if (depth <= 40) return 36000;
  return 52000;
}

class UciWorker {
  readonly id: number;
  private proc: ReturnType<typeof Bun.spawn>;
  private lines: string[] = [];
  private lineWaiters: Array<(line: string | null) => void> = [];
  private closed = false;
  private lastMultiPv = 1;
  busy = false;
  engineVersion = 'Hyperion 1.4';

  constructor(id: number, private readonly config: HyperionPoolConfig) {
    this.id = id;
    this.proc = Bun.spawn([config.binPath], {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
    });

    void this.pumpStdout();
    void this.drainStderr();
    void this.proc.exited.then(() => {
      this.closed = true;
      this.flushWaitersWithNull();
    });
  }

  get isAlive(): boolean {
    return !this.closed;
  }

  private async pumpStdout(): Promise<void> {
    const stdout = this.proc.stdout;
    if (!stdout || typeof stdout === 'number') return;

    const reader = stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx = buffer.indexOf('\n');
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx).replace(/\r$/, '');
          buffer = buffer.slice(nlIdx + 1);
          this.pushLine(line);
          nlIdx = buffer.indexOf('\n');
        }
      }
      if (buffer.trim()) {
        this.pushLine(buffer.trim());
      }
    } catch {
      // process terminated or stream closed
    } finally {
      this.closed = true;
      this.flushWaitersWithNull();
    }
  }

  private async drainStderr(): Promise<void> {
    const stderr = this.proc.stderr;
    if (!stderr || typeof stderr === 'number') return;
    const reader = stderr.getReader();
    try {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {
      // ignore
    }
  }

  private pushLine(line: string): void {
    const waiter = this.lineWaiters.shift();
    if (waiter) {
      waiter(line);
    } else {
      this.lines.push(line);
    }
  }

  private flushWaitersWithNull(): void {
    while (this.lineWaiters.length > 0) {
      const waiter = this.lineWaiters.shift();
      waiter?.(null);
    }
  }

  private nextLine(timeoutMs: number): Promise<string | null> {
    const buffered = this.lines.shift();
    if (buffered !== undefined) {
      return Promise.resolve(buffered);
    }
    if (this.closed) {
      return Promise.resolve(null);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.lineWaiters.indexOf(onLine);
        if (idx >= 0) this.lineWaiters.splice(idx, 1);
        reject(new Error(`Hyperion worker #${this.id} timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      const onLine = (line: string | null) => {
        clearTimeout(timer);
        resolve(line);
      };

      this.lineWaiters.push(onLine);
    });
  }

  private send(command: string): void {
    if (this.closed) {
      throw new Error(`Hyperion worker #${this.id} is closed.`);
    }
    const stdin = this.proc.stdin;
    if (!stdin || typeof stdin === 'number') {
      throw new Error(`Hyperion worker #${this.id} stdin is unavailable.`);
    }
    stdin.write(`${command}\n`);
    stdin.flush();
  }

  private async readUntil(prefix: string, timeoutMs: number): Promise<string[]> {
    const collected: string[] = [];
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const remaining = Math.max(100, deadline - Date.now());
      const line = await this.nextLine(remaining);
      if (line === null) {
        throw new Error(`Hyperion worker #${this.id} exited unexpectedly.`);
      }
      collected.push(line);
      if (line === prefix || line.startsWith(`${prefix} `)) {
        return collected;
      }
    }
  }

  async init(): Promise<void> {
    this.send('uci');
    const uciLines = await this.readUntil('uciok', 8000);
    for (const line of uciLines) {
      if (line.startsWith('id name ')) {
        this.engineVersion = line.slice('id name '.length).trim() || this.engineVersion;
      }
    }

    this.send(`setoption name Threads value ${this.config.threads}`);
    this.send(`setoption name Hash value ${this.config.hashMb}`);
    this.send('setoption name UCI_ShowWDL value true');
    if (this.config.syzygyPath && existsSync(this.config.syzygyPath)) {
      this.send(`setoption name SyzygyPath value ${this.config.syzygyPath}`);
    }
    this.send('isready');
    await this.readUntil('readyok', 8000);
  }

  async runAnalysis(job: {
    canonicalFen: string;
    depth: number;
    multipv: number;
    movetimeMs: number;
    timeoutMs: number;
    onProgress?: (partial: EngineAnalysisResult) => void;
    signal?: AbortSignal;
  }): Promise<EngineAnalysisResult> {
    if (this.closed) {
      throw new Error(`Hyperion worker #${this.id} is closed.`);
    }
    if (job.signal?.aborted) {
      throw new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED');
    }

    this.lines.length = 0;

    if (this.lastMultiPv !== job.multipv) {
      this.send(`setoption name MultiPV value ${job.multipv}`);
      this.lastMultiPv = job.multipv;
    }

    this.send('ucinewgame');
    this.send('isready');
    await this.readUntil('readyok', 5000);

    if (job.signal?.aborted) {
      throw new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED');
    }

    const fullFen = toFullFen(job.canonicalFen);
    this.send(`position fen ${fullFen}`);
    this.send(`go depth ${job.depth} movetime ${job.movetimeMs}`);

    const infoLines: string[] = [];
    const deadline = Date.now() + job.timeoutMs;
    let stopSent = false;
    let aborted = false;
    let lastReportedDepth = 0;
    let lastReportAt = 0;

    const triggerStop = () => {
      if (stopSent) return;
      stopSent = true;
      try {
        this.send('stop');
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      aborted = true;
      triggerStop();
    };

    job.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      while (true) {
        const remaining = deadline - Date.now();
        if (remaining <= 0 || aborted) {
          triggerStop();
          const graceDeadline = Date.now() + 2000;
          while (Date.now() < graceDeadline) {
            const line = await this.nextLine(Math.max(100, graceDeadline - Date.now()));
            if (line === null) break;
            if (line.startsWith('info ')) infoLines.push(line);
            if (line.startsWith('bestmove ')) {
              if (aborted) {
                throw new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED');
              }
              return collectBestLines({
                infoLines,
                bestmoveLine: line,
                canonicalFen: job.canonicalFen,
                engineVersion: this.engineVersion,
                requestedDepth: job.depth,
                requestedMultiPv: job.multipv,
              });
            }
          }
          if (aborted) {
            throw new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED');
          }
          throw new Error(`Hyperion worker #${this.id} analysis timed out.`);
        }

        const line = await this.nextLine(remaining);
        if (line === null) {
          throw new Error(`Hyperion worker #${this.id} exited mid-search.`);
        }
        if (line.startsWith('info ')) {
          infoLines.push(line);
          if (job.onProgress && !line.includes('bound') && !line.includes(' string ')) {
            const depthMatch = line.match(/\bdepth\s+(\d+)/);
            const pvMatch = line.match(/\bmultipv\s+(\d+)/);
            const d = depthMatch?.[1] ? Number.parseInt(depthMatch[1], 10) : 0;
            const pvIdx = pvMatch?.[1] ? Number.parseInt(pvMatch[1], 10) : 1;
            const now = Date.now();
            const isCompleteDepth = pvIdx >= job.multipv;
            if (
              d > lastReportedDepth &&
              (isCompleteDepth || now - lastReportAt >= 320) &&
              now - lastReportAt >= 180
            ) {
              const partial = collectBestLines({
                infoLines,
                bestmoveLine: '',
                canonicalFen: job.canonicalFen,
                engineVersion: this.engineVersion,
                requestedDepth: job.depth,
                requestedMultiPv: job.multipv,
              });
              if (partial.lines.length > 0 && partial.depth > lastReportedDepth) {
                lastReportedDepth = partial.depth;
                lastReportAt = now;
                job.onProgress(partial);
              }
            }
          }
        } else if (line.startsWith('bestmove ')) {
          if (aborted) {
            throw new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED');
          }
          return collectBestLines({
            infoLines,
            bestmoveLine: line,
            canonicalFen: job.canonicalFen,
            engineVersion: this.engineVersion,
            requestedDepth: job.depth,
            requestedMultiPv: job.multipv,
          });
        }
      }
    } finally {
      job.signal?.removeEventListener('abort', onAbort);
    }
  }

  async shutdown(): Promise<void> {
    if (this.closed) return;
    try {
      this.send('quit');
      const exited = await Promise.race([
        this.proc.exited.then(() => true),
        Bun.sleep(1500).then(() => false),
      ]);
      if (!exited) {
        this.proc.kill('SIGKILL');
      }
    } catch {
      try {
        this.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.closed = true;
  }

  killImmediate(): void {
    this.closed = true;
    try {
      this.proc.kill('SIGKILL');
    } catch {
      // ignore
    }
    this.flushWaitersWithNull();
  }
}

export class HyperionPool implements HyperionEngine {
  private readonly workers: UciWorker[] = [];
  private readonly queue: AnalyzeJob[] = [];
  private readonly inflight = new Map<string, Promise<EngineAnalysisResult>>();
  private nextWorkerId = 1;
  private spawningCount = 0;
  private available = false;
  private version = 'unavailable';
  private shuttingDown = false;

  constructor(private readonly config: HyperionPoolConfig) {}

  async probe(): Promise<HyperionPoolStatus> {
    if (!this.config.binPath || !existsSync(this.config.binPath)) {
      this.available = false;
      this.version = 'missing';
      return this.getStatus();
    }

    try {
      const proc = Bun.spawn([this.config.binPath], {
        stdin: 'pipe',
        stdout: 'pipe',
        stderr: 'pipe',
      });
      if (proc.stdin && typeof proc.stdin !== 'number') {
        proc.stdin.write('uci\nisready\nquit\n');
        proc.stdin.flush();
        proc.stdin.end();
      }
      const stdoutText = await Promise.race([
        new Response(proc.stdout as ReadableStream<Uint8Array>).text(),
        Bun.sleep(4000).then(() => {
          proc.kill('SIGKILL');
          throw new Error('Hyperion probe timed out');
        }),
      ]);
      await proc.exited;

      let detectedVersion = 'Hyperion';
      let sawReady = false;
      for (const rawLine of stdoutText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line.startsWith('id name ')) {
          detectedVersion = line.slice('id name '.length).trim() || detectedVersion;
        } else if (line === 'readyok') {
          sawReady = true;
        }
      }
      this.available = sawReady;
      this.version = sawReady ? detectedVersion : 'unresponsive';
    } catch {
      this.available = false;
      this.version = 'error';
    }

    return this.getStatus();
  }

  getStatus(): HyperionPoolStatus {
    const activeWorkers = this.workers.filter(w => w.isAlive).length;
    const busyWorkers = this.workers.filter(w => w.isAlive && w.busy).length;
    return {
      available: this.available,
      version: this.version,
      maxWorkers: this.config.maxWorkers,
      activeWorkers,
      busyWorkers,
      queuedJobs: this.queue.length,
    };
  }

  analyze(params: {
    canonicalFen: string;
    depth: number;
    multipv: number;
    movetimeMs?: number;
    onProgress?: (partial: EngineAnalysisResult) => void;
    signal?: AbortSignal;
  }): Promise<EngineAnalysisResult> {
    if (this.shuttingDown) {
      return Promise.reject(new EngineBusyError('Hyperion pool is shutting down.'));
    }
    if (!this.config.binPath || !existsSync(this.config.binPath)) {
      return Promise.reject(
        new HttpError(503, 'Hyperion engine binary is not available on this server.', 'ENGINE_UNAVAILABLE')
      );
    }
    if (params.signal?.aborted) {
      return Promise.reject(new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED'));
    }

    const canonicalFen = toCanonicalFen(params.canonicalFen);
    const depth = Math.max(1, Math.min(48, Math.round(params.depth)));
    const multipv = Math.max(1, Math.min(5, Math.round(params.multipv)));
    const defaultMovetime = defaultMovetimeMsForDepth(depth);
    const movetimeMs = Math.max(
      200,
      Math.min(this.config.timeoutMs - 2000, params.movetimeMs ?? defaultMovetime)
    );

    const canDedupe = !params.onProgress && !params.signal;
    const dedupeKey = `${canonicalFen}|${depth}|${multipv}`;
    if (canDedupe) {
      const existing = this.inflight.get(dedupeKey);
      if (existing) {
        return existing;
      }
    }

    if (this.queue.length >= this.config.maxQueue) {
      return Promise.reject(new EngineBusyError());
    }

    const promise = new Promise<EngineAnalysisResult>((resolve, reject) => {
      const job: AnalyzeJob = {
        canonicalFen,
        depth,
        multipv,
        movetimeMs,
        onProgress: params.onProgress,
        signal: params.signal,
        resolve,
        reject,
      };

      if (params.signal) {
        const onQueuedAbort = () => {
          const idx = this.queue.indexOf(job);
          if (idx >= 0) {
            this.queue.splice(idx, 1);
            reject(new HttpError(499, 'Analysis aborted.', 'ANALYSIS_ABORTED'));
          }
        };
        params.signal.addEventListener('abort', onQueuedAbort, { once: true });
      }

      this.queue.push(job);
      this.schedule();
    }).finally(() => {
      if (canDedupe) {
        this.inflight.delete(dedupeKey);
      }
    });

    if (canDedupe) {
      this.inflight.set(dedupeKey, promise);
    }
    return promise;
  }

  private schedule(): void {
    if (this.shuttingDown || this.queue.length === 0) return;

    // Clean up dead workers first
    for (let i = this.workers.length - 1; i >= 0; i--) {
      const worker = this.workers[i];
      if (!worker || !worker.isAlive) {
        this.workers.splice(i, 1);
      }
    }

    const idleWorker = this.workers.find(w => w.isAlive && !w.busy);
    if (idleWorker) {
      const job = this.queue.shift();
      if (job) {
        void this.executeOnWorker(idleWorker, job);
      }
      return;
    }

    if (this.workers.length + this.spawningCount < this.config.maxWorkers) {
      void this.spawnAndServe();
    }
  }

  private async spawnAndServe(): Promise<void> {
    this.spawningCount++;
    const worker = new UciWorker(this.nextWorkerId++, this.config);

    try {
      await worker.init();
      this.available = true;
      this.version = worker.engineVersion;
      if (this.shuttingDown) {
        await worker.shutdown();
        return;
      }
      this.workers.push(worker);
    } catch (err) {
      worker.killImmediate();
      const pendingJob = this.queue.shift();
      pendingJob?.reject(
        err instanceof Error
          ? new HttpError(503, err.message, 'ENGINE_UNAVAILABLE')
          : new HttpError(503, 'Failed to start Hyperion worker.', 'ENGINE_UNAVAILABLE')
      );
      return;
    } finally {
      this.spawningCount--;
    }

    this.schedule();
  }

  private async executeOnWorker(worker: UciWorker, job: AnalyzeJob): Promise<void> {
    worker.busy = true;
    try {
      const result = await worker.runAnalysis({
        canonicalFen: job.canonicalFen,
        depth: job.depth,
        multipv: job.multipv,
        movetimeMs: job.movetimeMs,
        timeoutMs: this.config.timeoutMs,
        onProgress: job.onProgress,
        signal: job.signal,
      });
      this.available = true;
      this.version = worker.engineVersion;
      job.resolve(result);
    } catch (err) {
      worker.killImmediate();
      const idx = this.workers.indexOf(worker);
      if (idx >= 0) this.workers.splice(idx, 1);
      job.reject(err);
    } finally {
      worker.busy = false;
      this.schedule();
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      job?.reject(new EngineBusyError('Server is shutting down.'));
    }
    await Promise.all(this.workers.map(w => w.shutdown()));
    this.workers.length = 0;
  }
}
