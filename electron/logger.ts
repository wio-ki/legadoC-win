import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface LogEntry {
  time: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

class AppLogger {
  private entries: LogEntry[] = [];
  private maxEntries = 500;
  private logFilePath: string | null = null;

  private ensureFile(): string | null {
    if (this.logFilePath) return this.logFilePath;
    try {
      if (app && app.isReady()) {
        const dir = path.join(app.getPath('userData'), 'logs');
        fs.mkdirSync(dir, { recursive: true });
        this.logFilePath = path.join(dir, 'app.log');
      }
    } catch {
      return null;
    }
    return this.logFilePath;
  }

  private write(level: 'info' | 'warn' | 'error', args: unknown[]) {
    const message = args
      .map((a) => {
        if (typeof a === 'string') return a;
        if (a instanceof Error) return a.stack || a.message;
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      })
      .join(' ');
    const entry: LogEntry = { time: Date.now(), level, message };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    const line = `[${new Date(entry.time).toISOString()}] [${level.toUpperCase()}] ${message}\n`;
    if (level === 'error') console.error(line.trimEnd());
    else if (level === 'warn') console.warn(line.trimEnd());
    else console.log(line.trimEnd());

    const file = this.ensureFile();
    if (file) {
      try {
        fs.appendFileSync(file, line, 'utf8');
      } catch {
        // ignore disk append error
      }
    }
  }

  info(...args: unknown[]) {
    this.write('info', args);
  }

  warn(...args: unknown[]) {
    this.write('warn', args);
  }

  error(...args: unknown[]) {
    this.write('error', args);
  }

  getLogs(): LogEntry[] {
    return [...this.entries];
  }

  clear() {
    this.entries = [];
  }
}

export default new AppLogger();
